/**
 * 7-VM Rotating Discord REST Proxy for discord.js (@discordjs/rest makeRequest)
 *
 * Uses Render only as a lightweight control-plane "Mind" (/bot-proxy/endpoints, <1 KB every 5m)
 * while routing 100% of Discord REST traffic directly across the 7 Instabox VMs
 * (0 bytes of proxy egress on Render), with automatic cooldown & direct fallback.
 */

const DEFAULT_PROXY_ENDPOINTS = [
    'https://24622-agq5qkvoensnymg3lnv4yf377q.instabox.tech/discord-proxy/api',
    'https://24622-agrajazp7zegwcmbcqnoeonjem.instabox.tech/discord-proxy/api',
    'https://24622-agrajbgdl533lsdowjd4knbdtu.instabox.tech/discord-proxy/api',
    'https://24622-agrajbyyovmsxhzkocl55n6vvm.instabox.tech/discord-proxy/api',
    'https://24622-agrbeg6pdzj345hymhk3bizjhq.instabox.tech/discord-proxy/api',
    'https://24622-agrbehunbwnlfbp3mjwn3mapii.instabox.tech/discord-proxy/api',
    'https://24622-agrbeied33fabnmbs3ggvd3h5m.instabox.tech/discord-proxy/api',
];

const DEFAULT_MIND_ENDPOINTS_URL = 'https://lavalink.yunabot.xyz/bot-proxy/endpoints';
const MIND_REFRESH_MS = 5 * 60 * 1000;

const cooldowns = new Map();
let rrIndex = 0;
let dynamicEndpoints = null;
let lastMindSyncAt = 0;
let mindSyncInFlight = false;

function getProxyEndpoints() {
    const raw = (process.env.DISCORD_PROXY_URLS || '').trim();
    if (raw) {
        return raw.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
    }
    return dynamicEndpoints && dynamicEndpoints.length > 0 ? dynamicEndpoints : DEFAULT_PROXY_ENDPOINTS;
}

function getProxyKey() {
    if (process.env.DISCORD_PROXY_KEY) return process.env.DISCORD_PROXY_KEY.trim();
    if (process.env.LAVALINK_PASSWORDS) return process.env.LAVALINK_PASSWORDS.split(',')[0].trim();
    return 'nerdxlive';
}

function isProxyEnabled() {
    const flag = (process.env.DISCORD_PROXY_ENABLED ?? 'true').trim().toLowerCase();
    return flag !== 'false' && flag !== '0' && flag !== 'off';
}

function maybeSyncFromMind(proxyKey) {
    if ((process.env.DISCORD_PROXY_URLS || '').trim()) return;
    const now = Date.now();
    if (mindSyncInFlight || now - lastMindSyncAt < MIND_REFRESH_MS) return;
    const mindUrl = (process.env.DISCORD_PROXY_MIND_URL || DEFAULT_MIND_ENDPOINTS_URL).trim();
    if (!mindUrl) return;

    mindSyncInFlight = true;
    lastMindSyncAt = now;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);

    globalThis.fetch(mindUrl, {
        headers: { 'x-proxy-key': proxyKey },
        signal: controller.signal,
    })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
            if (data && Array.isArray(data.endpoints) && data.endpoints.length > 0) {
                const list = data.endpoints.map((e) => e.discord_api).filter(Boolean);
                if (list.length > 0) dynamicEndpoints = list;
            }
        })
        .catch(() => {})
        .finally(() => {
            clearTimeout(timer);
            mindSyncInFlight = false;
        });
}

function pickOrderedEndpoints(endpoints) {
    const now = Date.now();
    const start = rrIndex % endpoints.length;
    rrIndex = (rrIndex + 1) % endpoints.length;
    const rotated = endpoints.map((_, i) => endpoints[(start + i) % endpoints.length]);
    const healthy = rotated.filter((ep) => (cooldowns.get(ep) || 0) <= now);
    const cooled = rotated.filter((ep) => (cooldowns.get(ep) || 0) > now);
    return [...healthy, ...cooled];
}

function createRotatingDiscordMakeRequest() {
    const proxyKey = getProxyKey();

    return async function rotatingMakeRequest(url, init = {}) {
        const endpoints = getProxyEndpoints();
        if (!isProxyEnabled() || !endpoints.length || typeof url !== 'string' || !url.startsWith('https://discord.com/api')) {
            return globalThis.fetch(url, init);
        }

        maybeSyncFromMind(proxyKey);

        const suffix = url.slice('https://discord.com/api'.length);
        const candidates = pickOrderedEndpoints(endpoints);
        const maxAttempts = Math.min(candidates.length, 4);

        for (let i = 0; i < maxAttempts; i++) {
            const base = candidates[i];
            const targetUrl = `${base}${suffix}`;
            const headers = new Headers(init.headers || {});
            headers.set('x-proxy-key', proxyKey);

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 10000);
            try {
                const resp = await globalThis.fetch(targetUrl, {
                    ...init,
                    headers,
                    signal: init.signal || controller.signal,
                });
                clearTimeout(timer);

                // Retry next VM if this VM is asleep, cooling down, or reverse-proxy errored
                if (resp.status === 409 || resp.status === 502 || resp.status === 503 || resp.status === 504) {
                    cooldowns.set(base, Date.now() + 60_000);
                    continue;
                }
                if (resp.status === 404) {
                    const ct = (resp.headers.get('content-type') || '').toLowerCase();
                    if (!ct.includes('application/json')) {
                        cooldowns.set(base, Date.now() + 60_000);
                        continue;
                    }
                }
                return resp;
            } catch {
                clearTimeout(timer);
                cooldowns.set(base, Date.now() + 30_000);
            }
        }

        // Fail-safe direct fallback if all sampled VM proxies failed
        return globalThis.fetch(url, init);
    };
}

module.exports = {
    DEFAULT_PROXY_ENDPOINTS,
    createRotatingDiscordMakeRequest,
};
