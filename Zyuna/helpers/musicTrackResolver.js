const axios = require('axios');
const config = require('../config');

const MUSICTRACK_URL_REGEX = /^https?:\/\/musictrack\.yunabot\.xyz\/track\/[A-Za-z0-9_-]+(?:\?.*)?$/i;
const EXPLICIT_PREFIX_REGEX = /^(?:ytsearch|ytmsearch|jssearch|spsearch|scsearch|amsearch|dzsearch|jsrec):/i;
const FALLBACK_SEARCH_SOURCES = ['spsearch', 'ytmsearch', 'ytsearch', 'jssearch', 'scsearch'];

function decodeHtmlEntities(str = '') {
    return String(str)
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim();
}

function extractMetaTag(html, propertyName) {
    const escaped = propertyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex1 = new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i');
    const regex2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escaped}["']`, 'i');
    const match = regex1.exec(html) || regex2.exec(html);
    return match ? decodeHtmlEntities(match[1]) : null;
}

function isMusicTrackUrl(query) {
    return MUSICTRACK_URL_REGEX.test(String(query || '').trim());
}

async function fetchMusicTrackMeta(url) {
    const response = await axios.get(url.trim(), {
        timeout: 8000,
        headers: { 'User-Agent': 'Zyuna-Bot/1.0' },
        responseType: 'text',
    });
    const html = String(response.data || '');
    const ogTitle = extractMetaTag(html, 'og:title');
    const ogImage = extractMetaTag(html, 'og:image');

    if (!ogTitle) {
        throw new Error('Could not read track metadata from musictrack.yunabot.xyz');
    }

    const searchQuery = ogTitle.replace(/\s*[—–-]\s*/g, ' ').replace(/\s+/g, ' ').trim();
    return { ogTitle, ogImage, searchQuery };
}

function isUsableResult(res) {
    return Boolean(res && Array.isArray(res.tracks) && res.tracks.length > 0 && res.loadType !== 'error' && res.loadType !== 'empty');
}

async function resolveWithMultiSourceFallback(client, searchQuery, requester, preferredSource = null) {
    const primary = preferredSource || config.MUSIC.DEFAULT_PLATFORM || 'spsearch';
    const sourcesToTry = preferredSource
        ? [preferredSource]
        : [primary, ...FALLBACK_SEARCH_SOURCES.filter((s) => s !== primary)];

    let lastRes = null;
    let lastError = null;

    for (const source of sourcesToTry) {
        try {
            const res = await client.poru.resolve({ query: searchQuery, source, requester });
            lastRes = res;
            if (isUsableResult(res)) {
                return res;
            }
        } catch (err) {
            lastError = err;
        }
    }

    if (lastRes) return lastRes;
    if (lastError) throw lastError;
    return { loadType: 'empty', tracks: [], playlistInfo: { type: 'noPlaylist' } };
}

/**
 * Resolves any query across multiple sources:
 * - musictrack.yunabot.xyz/track/... -> OpenGraph metadata + multi-source fallback + artwork injection
 * - Direct URLs or explicit prefixes (ytsearch:, jssearch:, spsearch:, etc.) -> direct Poru resolve
 * - Plain text queries -> preferredSource (or config default) with automatic multi-source fallback
 */
async function resolveMusicQuery(client, query, requester, preferredSource = null) {
    const trimmed = String(query || '').trim();

    if (isMusicTrackUrl(trimmed)) {
        const meta = await fetchMusicTrackMeta(trimmed);
        const res = await resolveWithMultiSourceFallback(client, meta.searchQuery, requester, preferredSource);

        if (res && Array.isArray(res.tracks)) {
            for (const track of res.tracks) {
                if (track?.info) {
                    if (!track.info.artworkUrl && meta.ogImage) {
                        track.info.artworkUrl = meta.ogImage;
                    }
                    if (!track.info.uri) {
                        track.info.uri = trimmed;
                    }
                }
            }
        }
        return res;
    }

    if (/^https?:\/\//i.test(trimmed) || /^spotify:/i.test(trimmed) || EXPLICIT_PREFIX_REGEX.test(trimmed)) {
        return client.poru.resolve({ query: trimmed, requester });
    }

    return resolveWithMultiSourceFallback(client, trimmed, requester, preferredSource);
}

module.exports = {
    FALLBACK_SEARCH_SOURCES,
    isMusicTrackUrl,
    fetchMusicTrackMeta,
    resolveMusicQuery,
};
