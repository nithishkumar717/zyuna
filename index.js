// Standalone VPS entrypoint: upload ONLY this file (`index.js`) to a fresh VPS.
// On every startup it synchronizes the project from GitHub, repairs missing
// production dependencies, and launches ./Zyuna/index.js.
// Uses only Node.js built-in modules so it can run before `npm install`.

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const { execFileSync } = require('child_process');

const ROOT_DIR = __dirname;
const DEFAULT_REPO_URL = 'https://github.com/nithishkumar717/zyuna.git';
const DEFAULT_BRANCH = 'main';

function runGit(args, cwd = ROOT_DIR) {
    return execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        timeout: 120_000,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: '0',
            GIT_PAGER: 'cat',
            GIT_EDITOR: 'true',
        },
    });
}

function hasGit() {
    try {
        execFileSync('git', ['--version'], { stdio: 'ignore', timeout: 10_000 });
        return true;
    } catch {
        return false;
    }
}

function ensureOriginRemote(repoUrl, cwd = ROOT_DIR) {
    try {
        runGit(['remote', 'get-url', 'origin'], cwd);
        runGit(['remote', 'set-url', 'origin', repoUrl], cwd);
    } catch {
        runGit(['remote', 'add', 'origin', repoUrl], cwd);
    }
}

function safeErrorMessage(error, repoUrl) {
    let message = error?.message || String(error);
    if (error?.stderr) message += `: ${String(error.stderr).trim()}`;
    if (error?.stdout) message += `: ${String(error.stdout).trim()}`;
    if (repoUrl) message = message.split(repoUrl).join('[configured Git repository]');
    return message
        .replace(/https?:\/\/[^\s/@]+:[^\s/@]+@/gi, 'https://[redacted]@')
        .replace(/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, '[redacted GitHub token]');
}

function buildTarballUrl(repoUrl, branch) {
    const match = repoUrl.match(/github\.com[/:]([^/]+)\/([^/.]+?)(?:\.git)?$/i);
    if (!match) {
        throw new Error(`Cannot derive tarball URL from non-GitHub repo: ${repoUrl}`);
    }
    const [, owner, repo] = match;
    return `https://codeload.github.com/${owner}/${repo}/tar.gz/refs/heads/${encodeURIComponent(branch)}`;
}

function downloadFile(url, destPath, redirects = 0) {
    return new Promise((resolve, reject) => {
        if (redirects > 5) {
            return reject(new Error('Too many HTTP redirects while downloading repository archive.'));
        }
        https.get(url, { headers: { 'User-Agent': 'Zyuna-Bootstrap/1.0' } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                return resolve(downloadFile(res.headers.location, destPath, redirects + 1));
            }
            if (res.statusCode !== 200) {
                res.resume();
                return reject(new Error(`HTTP ${res.statusCode} downloading ${url}`));
            }
            const fileStream = fs.createWriteStream(destPath);
            res.pipe(fileStream);
            fileStream.on('finish', () => fileStream.close(resolve));
            fileStream.on('error', (err) => {
                fs.rmSync(destPath, { force: true });
                reject(err);
            });
        }).on('error', reject);
    });
}

async function pullViaTarball(repoUrl, branch, cwd) {
    const tarballUrl = buildTarballUrl(repoUrl, branch);
    const tmpArchive = path.join(cwd, `.zyuna-bootstrap-${Date.now()}.tar.gz`);
    console.log(`[Bootstrap] git not found. Downloading archive ${tarballUrl}...`);
    try {
        await downloadFile(tarballUrl, tmpArchive);
        execFileSync('tar', ['-xzf', tmpArchive, '--strip-components=1', '-C', cwd], {
            cwd,
            stdio: 'inherit',
            timeout: 120_000,
        });
    } finally {
        fs.rmSync(tmpArchive, { force: true });
    }
}

async function ensureRepository(cwd = ROOT_DIR) {
    const gitDir = path.join(cwd, '.git');
    const entryFile = path.join(cwd, 'Zyuna', 'index.js');
    const repoUrl = (process.env.GIT_REPO_URL || DEFAULT_REPO_URL).trim();
    const branch = (process.env.GIT_BRANCH || DEFAULT_BRANCH).trim();

    console.log(`[Bootstrap] Synchronizing the latest project from Git (branch: ${branch})...`);

    if (hasGit()) {
        if (!fs.existsSync(gitDir)) {
            runGit(['init'], cwd);
        }
        ensureOriginRemote(repoUrl, cwd);
        runGit(['fetch', '--depth=1', 'origin', branch], cwd);
        // The requested startup behavior is to run the current public main branch.
        // Force-checkout refreshes tracked code while leaving ignored .env and DB files alone.
        runGit(['checkout', '-f', '-B', branch, `origin/${branch}`], cwd);
    } else {
        // A partial upload can also contain Zyuna/index.js, so never treat that file
        // alone as proof that the rest of the project is present.
        await pullViaTarball(repoUrl, branch, cwd);
    }

    if (!fs.existsSync(entryFile)) {
        throw new Error(`Git update completed, but the project entry file is missing: ${path.relative(cwd, entryFile)}`);
    }
    if (!fs.existsSync(path.join(cwd, 'package.json'))) {
        throw new Error('Git update completed, but package.json is missing from the project root.');
    }

    console.log('[Bootstrap] Repository files pulled successfully.');
    return true;
}

function ensureDependencies(cwd = ROOT_DIR) {
    const pkgFile = path.join(cwd, 'package.json');
    if (!fs.existsSync(pkgFile)) {
        return false;
    }

    let packageConfig;
    try {
        packageConfig = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
    } catch (error) {
        throw new Error(`Could not read package.json: ${error.message}`);
    }
    const requiredModules = Object.keys({
        ...(packageConfig.dependencies || {}),
        ...(packageConfig.optionalDependencies || {}),
    });
    if (requiredModules.length === 0) return false;

    const checkScript = `
        for (const name of ${JSON.stringify(requiredModules)}) {
            try {
                require(name);
            } catch (error) {
                console.error(name + ': ' + (error?.message || error));
                process.exitCode = 1;
            }
        }
    `;
    const dependenciesLoad = () => {
        try {
            execFileSync(process.execPath, ['-e', checkScript], {
                cwd,
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'pipe'],
                timeout: 30_000,
            });
            return true;
        } catch (error) {
            const detail = error?.stderr ? String(error.stderr).trim() : '';
            const signal = error?.signal ? ` (signal ${error.signal})` : '';
            console.warn(`[Bootstrap] Runtime dependency check failed${signal}${detail ? `: ${detail.slice(0, 1200)}` : '.'}`);
            return false;
        }
    };

    if (dependenciesLoad()) {
        return false;
    }

    console.log('[Bootstrap] Repairing production dependencies and SQLite native bindings...');
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    execFileSync(npmCmd, ['install', '--omit=dev', '--no-audit', '--no-fund'], {
        cwd,
        stdio: 'inherit',
        timeout: 300_000,
        shell: process.platform === 'win32',
    });
    execFileSync(npmCmd, ['rebuild', 'sqlite3', 'better-sqlite3'], {
        cwd,
        stdio: 'inherit',
        timeout: 300_000,
        shell: process.platform === 'win32',
    });
    if (!dependenciesLoad()) {
        throw new Error(
            'Production dependencies still fail to load after repair. Check that npm install scripts for the pinned SQLite versions are allowed.'
        );
    }
    console.log('[Bootstrap] Dependencies installed.');
    return true;
}

async function bootstrap(cwd = ROOT_DIR, options = {}) {
    if (process.env.RENDER === 'true' && fs.existsSync(path.join(cwd, 'Zyuna', 'index.js')) && fs.existsSync(path.join(cwd, 'package.json'))) {
        console.log('[Bootstrap] Render runtime detected; skipping redundant git/npm sync.');
        return;
    }
    await ensureRepository(cwd);
    if (!options.skipInstall) {
        ensureDependencies(cwd);
    }
}

function startRenderHealthServer() {
    if (!process.env.PORT) return null;

    const port = Number(process.env.PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`Invalid PORT value for Render health server: ${process.env.PORT}`);
    }

    const server = http.createServer((request, response) => {
        const pathname = new URL(request.url || '/', 'http://localhost').pathname;
        if (!['GET', 'HEAD'].includes(request.method) || !['/', '/health', '/healthz'].includes(pathname)) {
            response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
            response.end('Not found\n');
            return;
        }

        if (pathname === '/healthz') {
            const st = global.__zyunaStatus || { stage: 'bootstrapping' };
            const payload = JSON.stringify({
                ok: true,
                uptimeSec: Math.round(process.uptime()),
                ...st,
            });
            response.writeHead(200, {
                'content-type': 'application/json; charset=utf-8',
                'cache-control': 'no-store',
            });
            response.end(request.method === 'HEAD' ? undefined : payload);
            return;
        }

        response.writeHead(200, {
            'content-type': 'text/plain; charset=utf-8',
            'cache-control': 'no-store',
        });
        response.end(request.method === 'HEAD' ? undefined : 'OK\n');
    });

    server.once('error', (error) => {
        console.error(`[Render] Health server failed to bind on port ${port}: ${error.message}`);
        process.exit(1);
    });
    server.listen(port, '0.0.0.0', () => {
        console.log(`[Render] Health endpoint listening on 0.0.0.0:${port}`);
    });

    return server;
}

if (require.main === module) {
    startRenderHealthServer();
    (async () => {
        try {
            await bootstrap(ROOT_DIR);
            require(path.join(ROOT_DIR, 'Zyuna', 'index.js'));
        } catch (error) {
            const stderr = error?.stderr ? safeErrorMessage({ stderr: error.stderr }, process.env.GIT_REPO_URL || DEFAULT_REPO_URL) : '';
            console.error('[Bootstrap] Fatal startup error:', safeErrorMessage(error, process.env.GIT_REPO_URL || DEFAULT_REPO_URL));
            if (stderr) {
                console.error('[Bootstrap] Details:', stderr);
            }
            process.exit(1);
        }
    })();
}

module.exports = {
    bootstrap,
    ensureRepository,
    ensureDependencies,
};
