const SUPPORTED_LANGUAGES = [
    'auto',
    'tamil',
    'hindi',
    'malayalam',
    'telugu',
    'kannada',
    'punjabi',
    'english',
];

const UNOFFICIAL_KEYWORDS = [
    'slowed',
    'reverb',
    '8d',
    'bass boosted',
    'karaoke',
    'ringtone',
    'teaser',
    'trailer',
    'dialogue',
    'interval',
    'mashup',
    'lofi',
    'nightcore',
    'brazilian',
    'unplugged',
    'orchestral',
    'instrumental',
];

const ARTIST_LANGUAGE_HINTS = {
    tamil: ['anirudh', 'yuvan', 'gv prakash', 'g.v. prakash', 'santhosh narayanan', 'harris jayaraj', 'imman', 'hiphop tamizha', 'ilaiyaraaja', 'vijay antony', 'sai abhyankkar', 'dhanush', 'sid sriram'],
    hindi: ['arijit singh', 'pritam', 'shreya ghoshal', 'vishal-shekhar', 'vishal mishra', 'amit trivedi', 'sachin-jigar', 'badshah', 'jubin nautiyal', 'atif aslam', 'tanishk bagchi', 'sachet-parampara'],
    malayalam: ['sushin shyam', 'rex vijayan', 'jakes bejoy', 'heshem abdul wahab', 'hesham abdul wahab', 'vineeth sreenivasan', 'govind vasantha', 'shaan rahman', 'justin varghese'],
    telugu: ['thaman', 'devi sri prasad', 'dsp', 'keeravani', 'anup rubens', 'bheems ceciroleo', 'mickey j meyer'],
    kannada: ['arjun janya', 'charan raj', 'ajaneesh loknath', 'ravi basrur', 'raghu dixit', 'v harikrishna'],
    punjabi: ['diljit dosanjh', 'ap dhillon', 'karan aujla', 'sidhu moose wala', 'shubh', 'guru randhawa', 'ammy virk'],
};

function normalizeTitle(title = '') {
    return String(title)
        .toLowerCase()
        .replace(/\s*\(.*?\)\s*/g, ' ')
        .replace(/\s*\[.*?\]\s*/g, ' ')
        .replace(/[^\w\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function detectTrackLanguage(track, preferredLanguage = 'auto') {
    const pref = String(preferredLanguage || 'auto').toLowerCase();
    if (pref !== 'auto' && SUPPORTED_LANGUAGES.includes(pref)) {
        return pref;
    }

    const haystack = `${track?.info?.title || ''} ${track?.info?.author || ''} ${track?.info?.uri || ''}`.toLowerCase();
    for (const [lang, hints] of Object.entries(ARTIST_LANGUAGE_HINTS)) {
        if (hints.some((hint) => haystack.includes(hint))) {
            return lang;
        }
    }

    for (const lang of SUPPORTED_LANGUAGES) {
        if (lang !== 'auto' && haystack.includes(lang)) {
            return lang;
        }
    }

    return 'tamil';
}

const SPOTIFY_TRENDING_QUERIES = {
    tamil: [
        'spsearch:hot hits tamil trending',
        'spsearch:latest tamil new releases',
        'spsearch:trending tamil viral songs',
        'spsearch:tamil top hits 2026',
        'spsearch:tamil new launch chartbusters',
        'spsearch:best of kollywood new hits',
    ],
    hindi: [
        'spsearch:hot hits hindi trending',
        'spsearch:latest hindi new releases',
        'spsearch:bollywood top hits 2026',
        'spsearch:trending hindi viral songs',
        'spsearch:new music hindi chartbusters',
    ],
    telugu: [
        'spsearch:hot hits telugu trending',
        'spsearch:latest telugu new releases',
        'spsearch:tollywood top hits 2026',
        'spsearch:trending telugu viral hits',
    ],
    malayalam: [
        'spsearch:hot hits malayalam trending',
        'spsearch:latest malayalam new releases',
        'spsearch:mollywood top hits 2026',
        'spsearch:trending malayalam viral songs',
    ],
    kannada: [
        'spsearch:hot hits kannada trending',
        'spsearch:latest kannada new releases',
        'spsearch:sandalwood top hits 2026',
        'spsearch:trending kannada viral hits',
    ],
    punjabi: [
        'spsearch:hot hits punjabi trending',
        'spsearch:latest punjabi new releases',
        'spsearch:trending punjabi viral hits',
        'spsearch:punjabi top 50 2026',
    ],
    english: [
        'spsearch:todays top hits',
        'spsearch:hot hits trending 2026',
        'spsearch:viral hits global',
        'spsearch:new music friday top songs',
    ],
};

function buildSpotifyTrendingQueries(language, rawAuthor = '') {
    const lang = language === 'auto' ? 'tamil' : language;
    const baseQueries = [...(SPOTIFY_TRENDING_QUERIES[lang] || SPOTIFY_TRENDING_QUERIES.tamil)];

    // Fisher-Yates shuffle base queries for continuous variety
    for (let i = baseQueries.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [baseQueries[i], baseQueries[j]] = [baseQueries[j], baseQueries[i]];
    }

    const queries = [];
    const cleanAuthor = String(rawAuthor || '')
        .replace(/\s*-\s*Topic$/i, '')
        .replace(/\s*VEVO$/i, '')
        .replace(/[^\w\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    if (cleanAuthor && cleanAuthor.length > 2 && !cleanAuthor.toLowerCase().includes('various artists')) {
        queries.push(`spsearch:${cleanAuthor} trending`);
        queries.push(`spsearch:${cleanAuthor} top tracks`);
    }

    queries.push(...baseQueries);
    return queries;
}

function buildTrendingQueries(language) {
    const year = new Date().getFullYear();
    const lang = language === 'auto' ? 'tamil' : language;

    const queries = [
        `latest ${lang} songs ${year}`,
        `new ${lang} hits ${year}`,
        `${lang} trending songs`,
        `${lang} new releases`,
        `${lang} top 20 songs`,
        `${lang} viral hits`,
    ];

    // Fisher-Yates shuffle for fresh rotation each cycle
    for (let i = queries.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [queries[i], queries[j]] = [queries[j], queries[i]];
    }

    return queries;
}

function recordHistory(player, id, norm) {
    if (!player._autoplayHistory) {
        player._autoplayHistory = [];
    } else if (player._autoplayHistory instanceof Set) {
        player._autoplayHistory = Array.from(player._autoplayHistory);
    }
    if (id && !player._autoplayHistory.includes(`id:${id}`)) {
        player._autoplayHistory.push(`id:${id}`);
    }
    if (norm && !player._autoplayHistory.includes(`title:${norm}`)) {
        player._autoplayHistory.push(`title:${norm}`);
    }
    // Keep a rolling window of recent tracks (max 50) so 24/7 autoplay never runs out of songs!
    if (player._autoplayHistory.length > 50) {
        player._autoplayHistory = player._autoplayHistory.slice(-35);
    }
}

function inHistory(player, id, norm) {
    if (!player._autoplayHistory) return false;
    if (player._autoplayHistory instanceof Set) {
        if (id && player._autoplayHistory.has(`id:${id}`)) return true;
        if (norm && player._autoplayHistory.has(`title:${norm}`)) return true;
        return false;
    }
    if (Array.isArray(player._autoplayHistory)) {
        if (id && player._autoplayHistory.includes(`id:${id}`)) return true;
        if (norm && player._autoplayHistory.includes(`title:${norm}`)) return true;
    }
    return false;
}

function isQualityTrack(track, originalTitleNormalized, player) {
    if (!track || !track.info) return false;
    if (track.info.isStream) return false;
    if ((track.info.length || 0) < 60000) return false;

    const rawTitle = String(track.info.title || '');
    const lowerTitle = rawTitle.toLowerCase();
    if (UNOFFICIAL_KEYWORDS.some((kw) => lowerTitle.includes(kw))) {
        return false;
    }

    const norm = normalizeTitle(rawTitle);
    if (!norm || norm === originalTitleNormalized) return false;

    const id = track.info.identifier;
    if (inHistory(player, id, norm)) return false;

    return true;
}

async function resolveAutoplayTracks(client, player, lastTrack, preferredLanguage = 'auto', maxTracks = 4) {
    const requester = lastTrack?.info?.requester || client.user;
    const trackTitle = lastTrack?.info?.title || '';
    const trackAuthor = lastTrack?.info?.author || '';
    const trackUri = lastTrack?.info?.uri || '';
    const trackId = lastTrack?.info?.identifier || '';
    const sourceName = String(lastTrack?.info?.sourceName || '').toLowerCase();

    const activeLanguage = detectTrackLanguage(lastTrack, preferredLanguage);
    const originalTitleNormalized = normalizeTitle(trackTitle);

    recordHistory(player, trackId, originalTitleNormalized);

    const candidates = [];
    let usedSource = 'spotify';

    // 1. PRIMARY ENGINE: Spotify Latest Launch & Trending (spsearch:)
    const spotifyQueries = buildSpotifyTrendingQueries(activeLanguage, trackAuthor);
    for (const q of spotifyQueries.slice(0, 3)) {
        try {
            const spRes = await client.poru.resolve({
                query: q,
                source: 'spsearch',
                requester,
            });
            if (spRes?.tracks?.length) {
                candidates.push(...spRes.tracks);
                if (candidates.length >= 12) break;
            }
        } catch {
            // Continue to next Spotify query
        }
    }

    // 2. FALLBACK 1: JioSaavn Native Radio (jsrec:) or Search (jssearch) if Spotify gave < maxTracks
    if (candidates.length < maxTracks) {
        if ((sourceName === 'jiosaavn' || trackUri.includes('jiosaavn.com')) && trackId) {
            try {
                const recRes = await client.poru.resolve({
                    query: `jsrec:${trackId}`,
                    requester,
                });
                if (recRes?.tracks?.length) {
                    candidates.push(...recRes.tracks);
                    usedSource = 'jiosaavn';
                }
            } catch {}
        }

        const trendingQueries = buildTrendingQueries(activeLanguage);
        for (const q of trendingQueries.slice(0, 2)) {
            if (candidates.length >= 10) break;
            try {
                const searchRes = await client.poru.resolve({
                    query: q,
                    source: 'jssearch',
                    requester,
                });
                if (searchRes?.tracks?.length) {
                    candidates.push(...searchRes.tracks);
                    usedSource = 'jiosaavn';
                }
            } catch {}
        }
    }

    // 3. FALLBACK 2: YouTube Music Mix if track was from YouTube
    if (candidates.length < maxTracks && (trackUri.includes('youtube.com') || trackUri.includes('youtu.be'))) {
        try {
            const ytRes = await client.poru.resolve({
                query: `https://music.youtube.com/watch?v=${trackId}&list=RD${trackId}`,
                source: 'ytmsearch',
                requester,
            });
            if (ytRes?.tracks?.length) {
                candidates.push(...ytRes.tracks);
                usedSource = 'youtube';
            }
        } catch {}
    }

    // Filter, deduplicate, and pick up to maxTracks
    const picked = [];
    const cycleSeen = new Set();

    for (const track of candidates) {
        if (picked.length >= maxTracks) break;
        if (!isQualityTrack(track, originalTitleNormalized, player)) continue;

        const norm = normalizeTitle(track.info.title);
        const id = track.info.identifier;
        if (cycleSeen.has(norm) || (id && cycleSeen.has(id))) continue;

        cycleSeen.add(norm);
        if (id) cycleSeen.add(id);

        track.info.requester = requester;
        picked.push(track);
    }

    // Relax unofficial-keyword filter only if strict pass found nothing at all
    if (picked.length === 0) {
        for (const track of candidates) {
            if (picked.length >= maxTracks) break;
            if (!track?.info || track.info.isStream || (track.info.length || 0) < 45000) continue;
            const norm = normalizeTitle(track.info.title || '');
            const id = track.info.identifier;
            if (!norm || norm === originalTitleNormalized) continue;
            if (inHistory(player, id, norm)) continue;
            if (cycleSeen.has(norm) || (id && cycleSeen.has(id))) continue;

            cycleSeen.add(norm);
            if (id) cycleSeen.add(id);
            track.info.requester = requester;
            picked.push(track);
        }
    }

    // 24/7 CONTINUOUS GUARANTEE: If history saturation blocked candidates, flush history and fill queue!
    if (picked.length === 0 && candidates.length > 0) {
        player._autoplayHistory = [];
        for (const track of candidates) {
            if (picked.length >= maxTracks) break;
            if (!track?.info || track.info.isStream) continue;
            const norm = normalizeTitle(track.info.title || '');
            if (norm && norm === originalTitleNormalized) continue;
            track.info.requester = requester;
            picked.push(track);
        }
    }

    // ULTIMATE 24/7 SAFETY NET: If zero candidates returned from queries, execute universal trending search
    if (picked.length === 0) {
        try {
            const fallbackRes = await client.poru.resolve({
                query: `spsearch:${activeLanguage} top hits 2026`,
                source: 'spsearch',
                requester,
            });
            if (fallbackRes?.tracks?.length) {
                for (const track of fallbackRes.tracks.slice(0, maxTracks)) {
                    if (track?.info && !track.info.isStream) {
                        track.info.requester = requester;
                        picked.push(track);
                    }
                }
            }
        } catch {}
    }

    return {
        tracks: picked,
        language: activeLanguage,
        configuredLanguage: String(preferredLanguage || 'auto').toLowerCase(),
        source: usedSource,
    };
}

module.exports = {
    SUPPORTED_LANGUAGES,
    normalizeTitle,
    detectTrackLanguage,
    buildTrendingQueries,
    buildSpotifyTrendingQueries,
    resolveAutoplayTracks,
};
