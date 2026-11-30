// Standalone VPS entrypoint: bootstraps the repository from Git if missing,
// installs production dependencies if needed, and launches ./Zyuna/index.js.
// Uses only Node.js built-in modules so it can run before `npm install`.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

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

function ensureOriginRemote(repoUrl, cwd = ROOT_DIR) {
    try {
        runGit(['remote', 'get-url', 'origin'], cwd);
        runGit(['remote', 'set-url', 'origin', repoUrl], cwd);
    } catch {
        runGit(['remote', 'add', 'origin', repoUrl], cwd);
    }
}

function ensureRepository(cwd = ROOT_DIR) {
    const gitDir = path.join(cwd, '.git');
    const entryFile = path.join(cwd, 'Zyuna', 'index.js');

    if (fs.existsSync(gitDir) && fs.existsSync(entryFile)) {
        return false;
    }

    const repoUrl = (process.env.GIT_REPO_URL || DEFAULT_REPO_URL).trim();
    const branch = (process.env.GIT_BRANCH || DEFAULT_BRANCH).trim();

    console.log(`[Bootstrap] Repository not found. Pulling ${repoUrl} (${branch})...`);

    if (!fs.existsSync(gitDir)) {
        runGit(['init'], cwd);
    }

    ensureOriginRemote(repoUrl, cwd);
    runGit(['fetch', 'origin', branch], cwd);
    // Force-checkout overwrites the uploaded standalone index.js with the tracked copy
    // while leaving untracked files such as .env and database/ untouched.
    runGit(['checkout', '-f', '-B', branch, `origin/${branch}`], cwd);

    console.log('[Bootstrap] Repository files pulled successfully.');
    return true;
}

function ensureDependencies(cwd = ROOT_DIR) {
    const pkgFile = path.join(cwd, 'package.json');
    const nodeModulesDir = path.join(cwd, 'node_modules');

    if (!fs.existsSync(pkgFile) || fs.existsSync(nodeModulesDir)) {
        return false;
    }

    console.log('[Bootstrap] Installing production dependencies (npm install --omit=dev)...');
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    execFileSync(npmCmd, ['install', '--omit=dev'], {
        cwd,
        stdio: 'inherit',
        timeout: 300_000,
        shell: process.platform === 'win32',
    });
    console.log('[Bootstrap] Dependencies installed.');
    return true;
}

function bootstrap(cwd = ROOT_DIR, options = {}) {
    ensureRepository(cwd);
    if (!options.skipInstall) {
        ensureDependencies(cwd);
    }
}

if (require.main === module) {
    try {
        bootstrap(ROOT_DIR);
        require(path.join(ROOT_DIR, 'Zyuna', 'index.js'));
    } catch (error) {
        const stderr = error?.stderr ? String(error.stderr).trim() : '';
        console.error('[Bootstrap] Fatal startup error:', error?.message || error);
        if (stderr) {
            console.error('[Bootstrap] Details:', stderr);
        }
        process.exit(1);
    }
}

module.exports = {
    bootstrap,
    ensureRepository,
    ensureDependencies,
};
