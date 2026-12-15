const { PermissionFlagsBits } = require('discord.js');
const { isMusicTrackUrl } = require('./musicTrackResolver');

function formatDuration(ms) {
    if (typeof ms !== 'number' || isNaN(ms) || ms < 0) return '0:00';
    const totalSeconds = Math.floor(ms / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours > 0) {
        return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    } else {
        return `${minutes}:${seconds.toString().padStart(2, '0')}`;
    }
}

function createProgressBar(player) {
    if (!player.currentTrack) return '';
    const total = player.currentTrack.info.length || player.currentTrack.info.duration || 0;
    if (total <= 0 && player.currentTrack.info.isStream) return '`00:00|▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬🔴 LIVE`';
    if (total <= 0) return '';

    const current = player.position || 0;
    const size = 25;

    let percent = Math.round((current / total) * size);
    if (percent < 0) percent = 0;
    if (percent > size) percent = size;

    const empty = size - percent;
    const safeEmpty = empty < 0 ? 0 : empty;

    const progress = '▬'.repeat(percent) + '🔵' + '▬'.repeat(safeEmpty);
    return `\`${formatDuration(current)}|${progress}|${formatDuration(total)}\``;
}

function hasControlPermission(interactionOrMessage, player) {
    if (!player.currentTrack) return false;
    
    const member = interactionOrMessage.member;
    const userId = interactionOrMessage.user?.id || interactionOrMessage.author?.id;
    
    if (member.permissions.has(PermissionFlagsBits.ManageGuild) ||
        member.permissions.has(PermissionFlagsBits.Administrator)) {
        return true;
    }

    const requesterId = player.currentTrack.info.requester?.id;
    if (userId === requesterId) return true;

    return false;
}

const UNSUPPORTED_URL_MESSAGE =
    'Unsupported URL. Supported sources: YouTube, YouTube Music, Spotify, JioSaavn, Apple Music, SoundCloud, Deezer, Tidal, Bandcamp, Twitch, Yuna Music Archive, or direct audio links.';

const SUPPORTED_SOURCE_PATTERNS = {
    youtube: /^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\//i,
    spotify: /^(?:https?:\/\/(?:open\.)?spotify\.com\/(?:intl-[a-z]{2}\/)?(?:playlist|track|album|artist)\/[a-zA-Z0-9]+|https?:\/\/spotify\.link\/[a-zA-Z0-9]+|spotify:(?:playlist|track|album|artist):[a-zA-Z0-9]+)/i,
    spotifyPlaylist: /^(?:https?:\/\/(?:open\.)?spotify\.com\/(?:intl-[a-z]{2}\/)?(?:playlist|album)\/[a-zA-Z0-9]+|spotify:(?:playlist|album):[a-zA-Z0-9]+)/i,
    jiosaavn: /^https?:\/\/(?:www\.)?jiosaavn\.com\//i,
    appleMusic: /^https?:\/\/(?:beta\.)?music\.apple\.com\//i,
    soundcloud: /^https?:\/\/(?:www\.|m\.|on\.)?soundcloud\.com\//i,
    deezer: /^https?:\/\/(?:www\.)?(?:deezer\.com|deezer\.page\.link)\//i,
    tidal: /^https?:\/\/(?:listen\.)?tidal\.com\//i,
    bandcamp: /^https?:\/\/[a-z0-9-]+\.bandcamp\.com\//i,
    twitch: /^https?:\/\/(?:www\.|m\.)?twitch\.tv\//i,
    directAudio: /^https?:\/\/.+\.(?:mp3|wav|flac|ogg|m4a|aac|opus)(?:\?.*)?$/i,
};

/**
 * Validates whether a play query is a text search, search prefix, or supported music source URL.
 * @param {string} query
 * @returns {{ valid: boolean, isUrl: boolean, sourceName: string|null, isSpotify: boolean, isSpotifyPlaylist: boolean, isJioSaavn: boolean, isMusicTrack: boolean, cleanQuery: string, message?: string }}
 */
function validatePlayQuery(query) {
    const trimmed = (query || '').trim().replace(/^<|>$/g, '');
    const isUrl = /^https?:\/\//i.test(trimmed);
    const isSpotify = SUPPORTED_SOURCE_PATTERNS.spotify.test(trimmed);
    const isSpotifyPlaylist = SUPPORTED_SOURCE_PATTERNS.spotifyPlaylist.test(trimmed);
    const isJioSaavn = SUPPORTED_SOURCE_PATTERNS.jiosaavn.test(trimmed);
    const isMusicTrack = isMusicTrackUrl(trimmed);

    let sourceName = null;
    if (isSpotify) sourceName = 'Spotify';
    else if (isJioSaavn) sourceName = 'JioSaavn';
    else if (isMusicTrack) sourceName = 'Yuna Archive';
    else if (SUPPORTED_SOURCE_PATTERNS.youtube.test(trimmed)) sourceName = 'YouTube';
    else if (SUPPORTED_SOURCE_PATTERNS.appleMusic.test(trimmed)) sourceName = 'Apple Music';
    else if (SUPPORTED_SOURCE_PATTERNS.soundcloud.test(trimmed)) sourceName = 'SoundCloud';
    else if (SUPPORTED_SOURCE_PATTERNS.deezer.test(trimmed)) sourceName = 'Deezer';
    else if (SUPPORTED_SOURCE_PATTERNS.tidal.test(trimmed)) sourceName = 'Tidal';
    else if (SUPPORTED_SOURCE_PATTERNS.bandcamp.test(trimmed)) sourceName = 'Bandcamp';
    else if (SUPPORTED_SOURCE_PATTERNS.twitch.test(trimmed)) sourceName = 'Twitch';
    else if (SUPPORTED_SOURCE_PATTERNS.directAudio.test(trimmed)) sourceName = 'Direct Audio';

    if (isUrl && !sourceName) {
        return {
            valid: false,
            isUrl: true,
            sourceName: null,
            isSpotify: false,
            isSpotifyPlaylist: false,
            isJioSaavn: false,
            isMusicTrack: false,
            cleanQuery: trimmed,
            message: UNSUPPORTED_URL_MESSAGE,
        };
    }

    return {
        valid: true,
        isUrl,
        sourceName,
        isSpotify,
        isSpotifyPlaylist,
        isJioSaavn,
        isMusicTrack,
        cleanQuery: trimmed,
    };
}

const voiceResyncCooldowns = new Map();

/**
 * Waits briefly for Poru/Discord voice gateway credentials (VOICE_STATE_UPDATE + VOICE_SERVER_UPDATE)
 * so player.play() does not send a track PATCH before the UDP socket is established.
 */
async function waitForVoiceConnection(player, timeoutMs = 2500) {
    if (!player) return false;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const hasEndpoint = Boolean(player.connection?.voice?.endpoint && player.connection?.voice?.token);
        if (player.isConnected && hasEndpoint) return true;
        if (player.isConnected && Date.now() + 1000 >= deadline) return true;
        await new Promise((r) => setTimeout(r, 120));
    }
    return Boolean(player.isConnected);
}

/**
 * Forces Discord Gateway (op:4) leave/rejoin to obtain a fresh VOICE_SERVER_UPDATE
 * when Lavalink's voice socket was lost or stale across a node/proxy restart.
 */
async function resyncVoiceConnection(guild, player, resumePlayback = false) {
    if (!guild || !player || !player.voiceChannel) return false;
    const now = Date.now();
    const last = voiceResyncCooldowns.get(guild.id) || 0;
    if (now - last < 3000) return false;
    voiceResyncCooldowns.set(guild.id, now);

    try {
        if (guild.shard) {
            guild.shard.send({
                op: 4,
                d: { guild_id: guild.id, channel_id: null, self_mute: false, self_deaf: true }
            });
        }
    } catch {}

    await new Promise((r) => setTimeout(r, 400));

    try {
        player.isConnected = false;
        player.connect();
        await waitForVoiceConnection(player, 2200);
        if (resumePlayback && !player.isPlaying && (player.currentTrack || player.queue.length > 0)) {
            player.play();
        }
        return true;
    } catch {
        return false;
    }
}

/**
 * Verifies Lavalink actually holds a live Discord voice connection when the bot is already in VC.
 * If stale (`state.connected === false` or player missing), resyncs Discord voice before playing.
 */
async function ensureHealthyVoiceConnection(player, guild, voiceChannelId) {
    if (!player) return;
    if (voiceChannelId && !player.voiceChannel) {
        player.voiceChannel = voiceChannelId;
    }

    const botInVc = Boolean(guild?.members?.me?.voice?.channelId);
    if (!player.isConnected && !botInVc) {
        player.connect();
        await waitForVoiceConnection(player, 2500);
        return;
    }

    if (botInVc && player.node?.sessionId && player.node?.rest?.get) {
        try {
            const remotePlayer = await Promise.race([
                player.node.rest.get(`/v4/sessions/${player.node.sessionId}/players/${guild.id}`),
                new Promise((r) => setTimeout(() => r(null), 1500))
            ]);
            if (remotePlayer && remotePlayer.state && remotePlayer.state.connected === true) {
                return;
            }
            // Player missing or voice disconnected on Lavalink while Discord still shows bot in VC
            await resyncVoiceConnection(guild, player, false);
        } catch {
            if (!player.isConnected) {
                player.connect();
                await waitForVoiceConnection(player, 2000);
            }
        }
    } else if (!player.isConnected) {
        player.connect();
        await waitForVoiceConnection(player, 2000);
    }
}

/**
 * Prefers full-length tracks (>70s) to avoid YouTube Shorts, while falling back
 * to shorter legitimate songs (>15s, non-/shorts/) if no longer track exists.
 */
function pickSearchTracks(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return [];
    const fullTracks = tracks.filter(
        (t) => t?.info && !t.info.isStream && (t.info.length || 0) > 70000
    );
    if (fullTracks.length > 0) return fullTracks;

    return tracks.filter(
        (t) =>
            t?.info &&
            !t.info.isStream &&
            !String(t.info.uri || '').includes('/shorts/') &&
            (t.info.length || 0) > 15000
    );
}

module.exports = {
    formatDuration,
    createProgressBar,
    hasControlPermission,
    validatePlayQuery,
    UNSUPPORTED_URL_MESSAGE,
    waitForVoiceConnection,
    resyncVoiceConnection,
    ensureHealthyVoiceConnection,
    pickSearchTracks
};

