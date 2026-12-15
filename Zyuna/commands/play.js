const { SlashCommandBuilder, ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, MessageFlags } = require('discord.js');
const { formatDuration, validatePlayQuery, ensureHealthyVoiceConnection, pickSearchTracks } = require('../helpers/musicHelpers');
const { hexToDecimal } = require('../helpers/colorHelper');
const { resolveMusicQuery } = require('../helpers/musicTrackResolver');
const config = require('../config');
const emojis = require('../emojis.json');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('play')
        .setDescription('Play a song or add it to the queue')
        .addStringOption(option =>
            option.setName('search')
                .setDescription('Song title or URL (YouTube, Spotify, JioSaavn, Apple Music, SoundCloud, etc.)')
                .setRequired(true)
                .setAutocomplete(true)
        )
        .addStringOption(option =>
            option.setName('source')
                .setDescription('Search platform (defaults to Auto multi-source)')
                .setRequired(false)
                .addChoices(
                    { name: 'Auto (Multi-Source)', value: 'auto' },
                    { name: 'YouTube', value: 'ytsearch' },
                    { name: 'YouTube Music', value: 'ytmsearch' },
                    { name: 'JioSaavn', value: 'jssearch' },
                    { name: 'Spotify', value: 'spsearch' },
                    { name: 'SoundCloud', value: 'scsearch' },
                    { name: 'Apple Music', value: 'amsearch' },
                    { name: 'Deezer', value: 'dzsearch' }
                )
        ),
    
    async autocomplete(interaction) {
        const { client } = interaction;
        const focusedValue = interaction.options.getFocused();
        const check = validatePlayQuery(focusedValue);

        if (check.isUrl) {
            const truncatedUrl = focusedValue.length > 60 ? focusedValue.slice(0, 57) + '...' : focusedValue;
            if (check.valid) {
                return interaction.respond([{
                    name: `Play ${check.sourceName}: ${truncatedUrl}`,
                    value: check.cleanQuery
                }]);
            }
            return interaction.respond([{
                name: 'Unsupported URL (use YouTube, Spotify, JioSaavn, Apple Music, SoundCloud, etc.)',
                value: focusedValue
            }]);
        }

        if (!client._musicAutocompleteCache) client._musicAutocompleteCache = new Map();
        const searchCache = client._musicAutocompleteCache;

        if (searchCache.has(focusedValue)) {
            return interaction.respond(searchCache.get(focusedValue));
        }

        if (!focusedValue || focusedValue.trim().length === 0) {
            return interaction.respond([]);
        }

        if (!client.poru || typeof client.poru.resolve !== 'function') {
            return interaction.respond([]);
        }

        try {
            let source = config.MUSIC.DEFAULT_PLATFORM || 'spsearch';
            const res = await client.poru.resolve({ query: focusedValue, source: source, requester: interaction.user });
            if (!res || !res.tracks || !Array.isArray(res.tracks) || res.tracks.length === 0) {
                return interaction.respond([]);
            }
            const choices = res.tracks.slice(0, config.MUSIC.AUTOCOMPLETE_LIMIT).map((choice) => {
                const rawValue = choice.info?.uri && choice.info.uri.length <= 100
                    ? choice.info.uri
                    : String(choice.info?.title || '').slice(0, 100);
                return {
                    name: `${choice.info.title.length > 85 ? choice.info.title.slice(0, 82) + '…' : choice.info.title} [${formatDuration(choice.info.length)}]`,
                    value: rawValue,
                };
            });
            if (searchCache.size >= 100) {
                searchCache.delete(searchCache.keys().next().value);
            }
            searchCache.set(focusedValue, choices);
            return interaction.respond(choices);
        } catch (e) {
            return interaction.respond([]);
        }
    },

    async execute(interaction) {
        const { client, member, guild, options, channel } = interaction;
        
        if (!member.voice.channel) {
            const container = new ContainerBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(`${emojis.error} You need to be in a voice channel to play music!`)
                );
            return interaction.reply({ 
                components: [container], 
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2, 
                ephemeral: true 
            });
        }

        await interaction.deferReply();
        let query = interaction.options.getString('search');
        const requestedSource = interaction.options.getString('source');
        const preferredSource = requestedSource && requestedSource !== 'auto' ? requestedSource : null;

        const queryValidation = validatePlayQuery(query);
        if (!queryValidation.valid) {
            const container = new ContainerBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(`${emojis.error} ${queryValidation.message}`)
                );
            return interaction.editReply({
                components: [container],
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2
            });
        }
        query = queryValidation.cleanQuery;

        let res;
        try {
            res = await resolveMusicQuery(client, query, interaction.user, preferredSource);
        } catch (e) {
            console.error('Poru resolve error:', e);
            const errMsg = String(e?.message || 'Unknown error').slice(0, 1500);
            const container = new ContainerBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(`${emojis.error} Failed to search: ${errMsg}`)
                );
            return interaction.editReply({ 
                components: [container], 
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
            });
        }

        const isSpotifyPlaylist = queryValidation.isSpotifyPlaylist;
        if (isSpotifyPlaylist) {
            if (!res || (res.loadType !== 'PLAYLIST_LOADED' && res.loadType !== 'playlist') || !Array.isArray(res.tracks) || res.tracks.length === 0) {
                const container = new ContainerBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(`${emojis.error} No results found or invalid playlist.`)
                    );
                return interaction.editReply({ 
                    components: [container], 
                    flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
                });
            }

            const player = client.poru.createConnection({
                guildId: guild.id,
                voiceChannel: member.voice.channel.id,
                textChannel: channel.id,
                deaf: true,
            });

            await ensureHealthyVoiceConnection(player, guild, member.voice.channel.id);

            if (player.autoplayEnabled === undefined) player.autoplayEnabled = false;

            for (const track of res.tracks) {
                track.info.requester = interaction.user;
                player.queue.add(track);
            }

            if (!player.isPlaying || !player.currentTrack) {
                player.isPlaying = false;
                player.play();
            }

            const container = new ContainerBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        `## ${emojis.music} Playlist ${res.playlistInfo?.name || 'Spotify Playlist'}\nAdded **${res.tracks.length}** tracks to the queue!`
                    )
                );
            
            return interaction.editReply({ 
                components: [container], 
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
            });
        }

        if (res.loadType === 'search') {
            const filteredTracks = pickSearchTracks(res.tracks);
            if (!filteredTracks.length) {
                const container = new ContainerBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(`${emojis.error} No results found (filtered out shorts).`)
                    );
                return interaction.editReply({ 
                    components: [container], 
                    flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
                });
            }
            res.tracks = filteredTracks;
        }

        if (res.loadType === 'error') {
            const container = new ContainerBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(`${emojis.error} Failed to load: ${res.exception?.message || 'Unknown error'}`)
                );
            return interaction.editReply({ 
                components: [container], 
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
            });
        }

        if (res.loadType === 'empty') {
            const container = new ContainerBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(`${emojis.error} No results found.`)
                );
            return interaction.editReply({ 
                components: [container], 
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
            });
        }

        const player = client.poru.createConnection({
            guildId: guild.id,
            voiceChannel: member.voice.channel.id,
            textChannel: channel.id,
            deaf: true,
        });

        await ensureHealthyVoiceConnection(player, guild, member.voice.channel.id);

        if (player.autoplayEnabled === undefined) player.autoplayEnabled = false;

        if (res.loadType === 'playlist' || res.loadType === 'PLAYLIST_LOADED') {
            for (const track of res.tracks) {
                track.info.requester = interaction.user;
                player.queue.add(track);
            }

            if (!player.isPlaying || !player.currentTrack) {
                player.isPlaying = false;
                player.play();
            }

            const container = new ContainerBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        `## ${emojis.music} Playlist ${res.playlistInfo?.name || 'Playlist'}\nAdded **${res.tracks.length}** tracks to the queue!`
                    )
                );

            return interaction.editReply({ 
                components: [container], 
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
            });
        } else {
            const track = res.tracks[0];
            track.info.requester = interaction.user;
            player.queue.add(track);

            if (!player.isPlaying || !player.currentTrack) {
                player.isPlaying = false;
                player.play();
            }

            const container = new ContainerBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        `${emojis.success} Added **[${track.info.title}](${track.info.uri})** to the queue!`
                    )
                );

            return interaction.editReply({ 
                components: [container], 
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
            });
        }
    },
};

