const axios = require('axios');
const {
    ContainerBuilder,
    TextDisplayBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize,
} = require('discord.js');
const config = require('../config');
const emojis = require('../emojis.json');

const REQUEST_TIMEOUT_MS = 4000;
const MAX_CONTAINER_TEXT_CHARS = 3700;

function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return 'N/A';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatUptime(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return 'N/A';
    const totalSeconds = Math.floor(ms / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (parts.length === 0 || seconds > 0 && days === 0) parts.push(`${seconds}s`);
    return parts.join(' ');
}

function formatPercent(value) {
    if (!Number.isFinite(value)) return 'N/A';
    const pct = value <= 1.5 ? value * 100 : value;
    return `${pct.toFixed(1)}%`;
}

function buildBaseUrl(host, port, secure) {
    const scheme = secure ? 'https' : 'http';
    const numericPort = Number(port);
    const omitPort =
        !numericPort ||
        (secure && numericPort === 443) ||
        (!secure && numericPort === 80);
    return omitPort ? `${scheme}://${host}` : `${scheme}://${host}:${numericPort}`;
}

function parseConfigList(value, fallback = '') {
    if (Array.isArray(value)) return value.map((v) => String(v).trim());
    return String(value ?? fallback)
        .split(',')
        .map((v) => v.trim());
}

function collectConfiguredNodes(client) {
    const hosts = parseConfigList(config.LAVALINK?.HOSTS, '');
    const ports = parseConfigList(config.LAVALINK?.PORTS, '443');
    const passwords = parseConfigList(config.LAVALINK?.PASSWORDS, '');
    const secures = parseConfigList(config.LAVALINK?.SECURES, 'true');

    const poruNodes = client?.poru?.nodes;
    const rawList = [];

    if (poruNodes instanceof Map) {
        rawList.push(...poruNodes.values());
    } else if (Array.isArray(poruNodes)) {
        rawList.push(...poruNodes);
    } else if (poruNodes && typeof poruNodes.values === 'function') {
        rawList.push(...poruNodes.values());
    }

    if (rawList.length > 0) {
        return rawList.map((node, index) => {
            const opts = node.options || {};
            const cfgHost = hosts[index] || hosts[0] || 'localhost';
            const cfgPort = Number(ports[index] ?? ports[0] ?? 443);
            const cfgSecure = (secures[index] ?? secures[0] ?? 'true').toLowerCase() === 'true';
            const cfgPassword = passwords[index] ?? passwords[0] ?? '';

            return {
                name: node.name || opts.name || `Zyuna-Node-${index + 1}`,
                host: node.host || opts.host || cfgHost,
                port: node.port ?? opts.port ?? cfgPort,
                secure: Boolean(node.secure ?? opts.secure ?? cfgSecure),
                password: node.password || opts.password || cfgPassword,
                isConnected: Boolean(node.isConnected),
                sessionId: node.sessionId || null,
                stats: node.stats || null,
            };
        });
    }

    return hosts
        .filter((h) => h.length > 0)
        .map((host, index) => ({
            name: `Zyuna-Node-${index + 1}`,
            host,
            port: Number(ports[index] ?? ports[0] ?? 443),
            secure: (secures[index] ?? secures[0] ?? 'true').toLowerCase() === 'true',
            password: passwords[index] ?? passwords[0] ?? '',
            isConnected: false,
            sessionId: null,
            stats: null,
        }));
}

async function fetchNodeTelemetry(node) {
    const baseUrl = buildBaseUrl(node.host, node.port, node.secure);
    const headers = node.password ? { Authorization: node.password } : {};

    const safeGet = async (path, measureLatency = false) => {
        const started = Date.now();
        try {
            const res = await axios.get(`${baseUrl}${path}`, {
                headers,
                timeout: REQUEST_TIMEOUT_MS,
                validateStatus: (status) => status >= 200 && status < 300,
            });
            return {
                ok: true,
                data: res.data,
                latencyMs: measureLatency ? Date.now() - started : null,
            };
        } catch {
            return { ok: false, data: null, latencyMs: null };
        }
    };

    const [infoRes, restStatsRes, healthRes] = await Promise.all([
        safeGet('/v4/info', true),
        safeGet('/v4/stats', false),
        safeGet('/orchestrator/health', false),
    ]);

    return {
        node,
        restLatencyMs: infoRes.latencyMs,
        info: infoRes.ok && typeof infoRes.data === 'object' ? infoRes.data : null,
        restStats: restStatsRes.ok && typeof restStatsRes.data === 'object' ? restStatsRes.data : null,
        health: healthRes.ok && typeof healthRes.data === 'object' ? healthRes.data : null,
    };
}

function formatNodeSection(entry, guildPlayer) {
    const { node, restLatencyMs, info, restStats, health } = entry;
    const stats = restStats || node.stats || null;
    const isCurrentGuildNode = guildPlayer?.node?.name && guildPlayer.node.name === node.name;
    const isOnline = node.isConnected || Boolean(info || stats || health);

    const statusIcon = isOnline ? emojis.success : emojis.error;
    const statusText = node.isConnected
        ? 'Connected (WS + REST)'
        : isOnline
            ? 'REST Reachable (WS Disconnected)'
            : 'Offline';

    const lines = [
        `### ${statusIcon} ${node.name}${isCurrentGuildNode ? ' *(Guild Active)*' : ''}`,
        `${emojis.dots} **Endpoint:** \`${node.host}:${node.port}\` (${node.secure ? 'HTTPS/WSS' : 'HTTP/WS'})`,
        `${emojis.dots} **Status:** \`${statusText}\`${restLatencyMs !== null ? ` • REST \`${restLatencyMs}ms\`` : ''}`,
    ];

    if (node.sessionId) {
        lines.push(`${emojis.dots} **Session ID:** \`${node.sessionId}\``);
    }

    if (health?.active_node) {
        const shift = health.shift || {};
        const shiftText =
            shift.elapsed_minutes !== undefined && shift.shift_duration_minutes !== undefined
                ? ` • Shift \`${shift.elapsed_minutes}/${shift.shift_duration_minutes}m\` (\`${shift.remaining_minutes ?? 0}m\` left${shift.is_overtime ? ', overtime' : ''})`
                : '';
        lines.push(`${emojis.dots} **Active Backend VM:** \`${health.active_node}\`${shiftText}`);
        if (health.engine) {
            lines.push(`${emojis.dots} **Router Engine:** \`${health.engine}\``);
        }
    }

    if (stats) {
        const mem = stats.memory || {};
        const cpu = stats.cpu || {};
        const players = stats.players ?? 0;
        const playing = stats.playingPlayers ?? 0;
        const uptimeStr = formatUptime(stats.uptime);

        lines.push(
            `${emojis.dots} **Players:** \`${playing}\` playing / \`${players}\` total • **Uptime:** \`${uptimeStr}\``
        );
        lines.push(
            `${emojis.dots} **Memory:** \`${formatBytes(mem.used)}\` used / \`${formatBytes(mem.allocated)}\` alloc / \`${formatBytes(mem.reservable)}\` max (\`${formatBytes(mem.free)}\` free)`
        );
        lines.push(
            `${emojis.dots} **CPU:** \`${cpu.cores ?? 'N/A'}\` cores • System \`${formatPercent(cpu.systemLoad)}\` • Lavalink \`${formatPercent(cpu.lavalinkLoad)}\``
        );

        if (stats.frameStats) {
            const fs = stats.frameStats;
            lines.push(
                `${emojis.dots} **Frames:** \`${fs.sent ?? 0}\` sent • \`${fs.nulled ?? 0}\` nulled • \`${fs.deficit ?? 0}\` deficit`
            );
        }
    } else if (health?.telemetry) {
        const tel = health.telemetry;
        lines.push(
            `${emojis.dots} **VM Telemetry:** \`${tel.playing ?? 0}/${tel.players ?? 0}\` playing • RAM \`${tel.mem_str || 'N/A'}\` • CPU \`${tel.cpu_pct ?? 'N/A'}%\` • Uptime \`${tel.uptime_m ?? 0}m\``
        );
    }

    if (health?.telemetry && stats) {
        const tel = health.telemetry;
        lines.push(
            `${emojis.dots} **Active VM Footprint:** RAM \`${tel.mem_str || 'N/A'}\` • CPU \`${tel.cpu_pct ?? 'N/A'}%\` • VM Uptime \`${tel.uptime_m ?? 0}m\``
        );
    }

    if (info) {
        const lavalinkVer = info.version?.semver || 'N/A';
        const commit = info.git?.commit ? info.git.commit.slice(0, 7) : 'N/A';
        const branch = info.git?.branch || 'N/A';
        lines.push(
            `${emojis.dots} **Runtime:** Lavalink \`v${lavalinkVer}\` (\`${branch}@${commit}\`) • Lavaplayer \`${info.lavaplayer || 'N/A'}\` • JVM \`${info.jvm || 'N/A'}\``
        );

        if (Array.isArray(info.plugins) && info.plugins.length > 0) {
            const pluginList = info.plugins
                .map((p) => `${p.name}${p.version ? ` v${p.version}` : ''}`)
                .join(', ');
            lines.push(`${emojis.dots} **Plugins (${info.plugins.length}):** \`${pluginList}\``);
        }

        if (Array.isArray(info.sourceManagers) && info.sourceManagers.length > 0) {
            lines.push(
                `${emojis.dots} **Sources (${info.sourceManagers.length}):** \`${info.sourceManagers.join(', ')}\``
            );
        }
    }

    if (health) {
        const cb = health.circuit_breaker;
        const mirror = health.mirror_engine;
        const hot = health.hot_session;

        const healthExtras = [];
        if (cb) {
            healthExtras.push(
                `CB: \`${cb.is_tripped ? 'TRIPPED' : 'OK'}\` (${cb.consecutive_5xx ?? 0} 5xx, ${cb.total_proxied ?? 0} reqs)`
            );
        }
        if (mirror) {
            healthExtras.push(
                `Mirrors: \`${mirror.mirrored_tracks_count ?? 0}\` (pending \`${mirror.pending_fault_count ?? 0}\`, faults \`${mirror.total_fault_count ?? 0}\`)`
            );
        }
        if (hot) {
            const activeGuildCount = Array.isArray(hot.active_guilds)
                ? hot.active_guilds.length
                : (hot.active_guilds ?? 0);
            healthExtras.push(
                `Hot Session: \`${hot.cached_players_count ?? 0}\` players / \`${activeGuildCount}\` guilds`
            );
        }
        if (healthExtras.length > 0) {
            lines.push(`${emojis.dots} **Cluster Guards:** ${healthExtras.join(' • ')}`);
        }

        if (Array.isArray(health.cluster_nodes) && health.cluster_nodes.length > 0) {
            const nodeSummary = health.cluster_nodes
                .map((cn) => {
                    const tag = cn.is_active ? 'ACTIVE' : 'STANDBY';
                    const fails = cn.recent_failures ? `, !${cn.recent_failures}` : '';
                    return `\`${cn.name} [${tag}, ${cn.rest_minutes ?? 0}m${fails}]\``;
                })
                .join(' ');
            lines.push(`${emojis.dots} **VM Fleet (${health.cluster_nodes.length}):** ${nodeSummary}`);
        }
    }

    return lines.join('\n');
}

function formatGuildPlayerSection(player) {
    if (!player) return null;
    const trackTitle = player.currentTrack?.info?.title || 'None';
    const state = player.isPlaying ? 'Playing' : player.isPaused ? 'Paused' : 'Idle';
    const ping = Number.isFinite(player.ping) && player.ping >= 0 ? `${player.ping}ms` : 'N/A';

    return [
        `### ${emojis.music} Server Player Session`,
        `${emojis.dots} **Assigned Node:** \`${player.node?.name || 'N/A'}\` • **Voice:** \`${player.isConnected ? 'Connected' : 'Disconnected'}\` (\`${ping}\`)`,
        `${emojis.dots} **State:** \`${state}\` • **Volume:** \`${player.volume ?? 100}%\` • **Queue:** \`${player.queue?.length ?? 0}\` tracks`,
        `${emojis.dots} **Current Track:** ${trackTitle.length > 80 ? `${trackTitle.slice(0, 77)}...` : trackTitle}`,
    ].join('\n');
}

function appendSectionWithBudget(container, sections) {
    let remaining = MAX_CONTAINER_TEXT_CHARS;
    let added = 0;

    for (const section of sections) {
        if (!section || remaining <= 60) break;
        const text =
            section.length > remaining
                ? `${section.slice(0, Math.max(0, remaining - 4))}...`
                : section;
        if (added > 0) {
            container.addSeparatorComponents(
                new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true)
            );
        }
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
        remaining -= text.length;
        added += 1;
    }
}

async function buildNodeInfoContainer(client, guildId) {
    const nodes = collectConfiguredNodes(client);
    const guildPlayer = guildId ? client?.poru?.players?.get(guildId) : null;
    const results = await Promise.all(nodes.map(fetchNodeTelemetry));

    const connectedCount = results.filter((r) => r.node.isConnected).length;
    const totalPlayers = results.reduce((sum, r) => sum + (r.restStats?.players ?? r.node.stats?.players ?? 0), 0);
    const totalPlaying = results.reduce(
        (sum, r) => sum + (r.restStats?.playingPlayers ?? r.node.stats?.playingPlayers ?? 0),
        0
    );

    const header = [
        `## ${emojis.info} Lavalink Node Information`,
        `${emojis.dots} **Configured Nodes:** \`${results.length}\` • **WS Connected:** \`${connectedCount}/${results.length}\` • **Streams:** \`${totalPlaying}/${totalPlayers}\``,
    ].join('\n');

    const sections = [header, ...results.map((entry) => formatNodeSection(entry, guildPlayer))];
    const playerSection = formatGuildPlayerSection(guildPlayer);
    if (playerSection) {
        sections.push(playerSection);
    }

    const container = new ContainerBuilder().setAccentColor(0x0061ff);
    appendSectionWithBudget(container, sections);
    return container;
}

module.exports = {
    buildNodeInfoContainer,
    formatBytes,
    formatUptime,
};
