const { ContainerBuilder, TextDisplayBuilder, SectionBuilder, ThumbnailBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, SeparatorBuilder, SeparatorSpacingSize, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ComponentType, AttachmentBuilder } = require('discord.js');
const { hexToDecimal } = require('../helpers/colorHelper');
const { MusicCard } = require('../helpers/MusicCard');
const { normalizeTitle, resolveAutoplayTracks } = require('../helpers/autoplayEngine');
const { resyncVoiceConnection, createProgressBar } = require('../helpers/musicHelpers');
const Favorite = require('../../database/models/Favorite');
const AutoplaySetting = require('../../database/models/AutoplaySetting');
const TwentyFourSeven = require('../../database/models/TwentyFourSeven');
const config = require('../config');
const emojis = require('../emojis.json');


const musicCard = new MusicCard();

async function updateVoiceChannelStatus(client, player, statusText) {
    const channelId = player?.voiceChannel || player?._voiceStatusChannelId;
    if (!channelId || !client?.rest) return;

    if (player?.voiceChannel) {
        player._voiceStatusChannelId = player.voiceChannel;
    }

    const cleanStatus = typeof statusText === 'string' ? statusText.trim() : '';
    const truncated = cleanStatus.length > 500 ? `${cleanStatus.slice(0, 497)}...` : cleanStatus;

    try {
        await client.rest.put(`/channels/${channelId}/voice-status`, {
            body: { status: truncated || null },
        });
    } catch {
        // Ignore missing Set Voice Channel Status permission or unsupported channels
    }
}

function setupMusicEvents(client) {
    client.poru.on('trackStart', async (player, track) => {
        const channel = client.channels.cache.get(player.textChannel);
        if (!channel) return;

        player._lastPlayedTrack = track;
        player._consecutiveErrors = 0;

        const trackTitle = String(track?.info?.title || 'Unknown Track').trim();
        const zyunaEmoji = emojis.brand || emojis.music || '🎵';
        updateVoiceChannelStatus(client, player, `${zyunaEmoji} ${trackTitle}`);

        if (!player._autoplayLoaded) {
            player._autoplayLoaded = true;
            try {
                const setting = await AutoplaySetting.getGuildSetting(player.guildId);
                player.autoplayEnabled = setting.enabled;
                player.autoplayLanguage = setting.language;
            } catch {
                if (player.autoplayEnabled === undefined) player.autoplayEnabled = false;
                if (!player.autoplayLanguage) player.autoplayLanguage = 'auto';
            }
        }
        
        if (!player._autoplayHistory) {
            player._autoplayHistory = [];
        } else if (player._autoplayHistory instanceof Set) {
            player._autoplayHistory = Array.from(player._autoplayHistory);
        }
        if (track.info?.identifier && !player._autoplayHistory.includes(`id:${track.info.identifier}`)) {
            player._autoplayHistory.push(`id:${track.info.identifier}`);
        }
        if (track.info?.title) {
            const norm = normalizeTitle(track.info.title);
            if (norm && !player._autoplayHistory.includes(`title:${norm}`)) {
                player._autoplayHistory.push(`title:${norm}`);
            }
        }
        if (player._autoplayHistory.length > 50) {
            player._autoplayHistory = player._autoplayHistory.slice(-35);
        }

        if (player.nowPlayingMessage && player.nowPlayingMessage.deletable) {
            try {
                await player.nowPlayingMessage.delete().catch(() => {});
            } catch (e) {}
            player.nowPlayingMessage = null;
        }

        if (player.updateInterval) clearInterval(player.updateInterval);

        if (player.buttonCollector) {
            try {
                player.buttonCollector.stop('newTrack');
            } catch (e) {}
            player.buttonCollector = null;
        }

        const nowPlayingText = `## ${emojis.music} Now Playing... \n[${track.info.title}](${track.info.uri}) \n\n`;

        function getFirstControlButtonRow(isPaused, disabled = false) {
            return new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId('music_pause_resume')
                    .setEmoji(isPaused ? emojis.play : emojis.pause)
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled),
                new ButtonBuilder()
                    .setCustomId('music_skip')
                    .setEmoji(emojis.skip)
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled),
                new ButtonBuilder()
                    .setCustomId('music_stop')
                    .setEmoji(emojis.stop)
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled),
                new ButtonBuilder()
                    .setCustomId('music_loop')
                    .setEmoji(emojis.loop)
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled),
                new ButtonBuilder()
                    .setCustomId('music_autoplay')
                    .setEmoji(emojis.autoplay)
                    .setStyle(player.autoplayEnabled ? ButtonStyle.Primary : ButtonStyle.Secondary)
                    .setDisabled(disabled)
            );
        }

        function getSecondControlButtonRow(disabled = false) {
            return new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId('music_lyrics')
                    .setEmoji(emojis.lyrics)
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled),
                new ButtonBuilder()
                    .setCustomId('music_queue')
                    .setEmoji(emojis.queue)
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled),
                new ButtonBuilder()
                    .setCustomId('music_shuffle')
                    .setEmoji(emojis.shuffle)
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled),
                new ButtonBuilder()
                    .setCustomId('music_filter')
                    .setEmoji(emojis.filter)
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled),
                new ButtonBuilder()
                    .setCustomId('music_favorite_add')
                    .setEmoji(emojis.favorite)
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled)
            );
        }

        let firstControlButtonRow = getFirstControlButtonRow(false, false);
        let secondControlButtonRow = getSecondControlButtonRow(false);

        const container = new ContainerBuilder();
        let musicCardAttachment = null;

        
        if (config.MUSIC.ARTWORK_STYLE === 'MusicCard') {
            
            try {
                let isLiked = false;
                try {
                    const trackIdentifier = track.info?.identifier || track.identifier;
                    if (trackIdentifier && track.info.requester?.id) {
                        const favorite = await Favorite.findOne({
                            where: {
                                userId: track.info.requester.id,
                                identifier: trackIdentifier
                            }
                        });
                        isLiked = !!favorite;
                    }
                } catch (err) {}

                const guild = channel.guild;
                const guildIcon = guild?.iconURL({ extension: 'png', size: 128 });

                const imageBuffer = await musicCard.generateNowPlayingCard({
                    track: track,
                    position: player.position || 0,
                    isLiked: isLiked,
                    guildName: guild?.name || 'Discord Server',
                    guildIcon: guildIcon,
                    player: player
                });

                
                musicCardAttachment = new AttachmentBuilder(imageBuffer, { name: 'nowplaying.png' });

                
                container.addMediaGalleryComponents(
                    new MediaGalleryBuilder().addItems([new MediaGalleryItemBuilder().setURL('attachment://nowplaying.png')])
                );
            } catch (error) {
                console.error('Error generating MusicCard:', error);
            }
        } else {
            
            if (track.info.artworkUrl || track.info.image) {
                container.addMediaGalleryComponents(
                    new MediaGalleryBuilder().addItems([new MediaGalleryItemBuilder().setURL(track.info.artworkUrl || track.info.image)])
                );
            }
        }

        const initialProgress = createProgressBar(player);
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(initialProgress ? `${nowPlayingText}${initialProgress}` : nowPlayingText)
        );

        container
            .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
            .addActionRowComponents(firstControlButtonRow)
            .addActionRowComponents(secondControlButtonRow)
            .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true));

        try {
            const messageOptions = {
                components: [container],
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2,
            };

            
            if (musicCardAttachment) {
                messageOptions.files = [musicCardAttachment];
            }

            const message = await channel.send(messageOptions);
            player.nowPlayingMessage = message;

            const filter = (i) => i.isButton() && i.message.id === message.id && i.guildId === player.guildId && i.customId.startsWith('music_');
            const collector = message.createMessageComponentCollector({
                componentType: ComponentType.Button,
                filter,
            });
            player.buttonCollector = collector;

            collector.on('collect', async (interaction) => {
                if (!interaction.member.voice.channelId || interaction.member.voice.channelId !== player.voiceChannel) {
                    const errorContainer = new ContainerBuilder()
                        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${emojis.error} You must be in the same voice channel as the bot!`));
                    return interaction.reply({ 
                        components: [errorContainer], 
                        flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2, 
                        ephemeral: true 
                    });
                }

                try {
                    switch (interaction.customId) {
                        case 'music_pause_resume': {
                            player.pause(!player.isPaused);
                            const state = player.isPaused ? `${emojis.pause} Music paused.` : `${emojis.resume} Music resumed.`;
                            const container = new ContainerBuilder()
                                .addTextDisplayComponents(new TextDisplayBuilder().setContent(state));
                            await interaction.reply({ 
                                components: [container], 
                                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2, 
                                ephemeral: true 
                            });
                            break;
                        }
                        case 'music_skip': {
                            if (!player.currentTrack) {
                                const container = new ContainerBuilder()
                                    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${emojis.error} Nothing to skip!`));
                                return interaction.reply({ 
                                    components: [container], 
                                    flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2, 
                                    ephemeral: true 
                                });
                            }
                            player.skip();
                            const container = new ContainerBuilder()
                                .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${emojis.skip} Skipped the current track.`));
                            await interaction.reply({ 
                                components: [container], 
                                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2, 
                                ephemeral: true 
                            });
                            break;
                        }
                        case 'music_stop': {
                            const setting247 = await TwentyFourSeven.getGuild247(player.guildId);
                            player.queue.clear();
                            if (setting247.enabled) {
                                player.stop();
                            } else {
                                player.destroy();
                            }
                            const container = new ContainerBuilder()
                                .addTextDisplayComponents(new TextDisplayBuilder().setContent(
                                    setting247.enabled
                                        ? `${emojis.stop} Stopped music and cleared the queue (staying in VC due to 24/7 mode).`
                                        : `${emojis.stop} Stopped music and cleared the queue.`
                                ));
                            await interaction.reply({ 
                                components: [container], 
                                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2, 
                                ephemeral: true 
                            });
                            break;
                        }
                        case 'music_loop': {
                            if (player.loop === 'NONE' || !player.loop) {
                                player.setLoop('TRACK');
                                var msg = `${emojis.loopTrack} Loop track enabled.`;
                            } else if (player.loop === 'TRACK') {
                                player.setLoop('QUEUE');
                                var msg = `${emojis.loop} Queue repeat enabled.`;
                            } else {
                                player.setLoop('NONE');
                                var msg = `${emojis.error} Loop disabled.`;
                            }
                            const container = new ContainerBuilder()
                                .addTextDisplayComponents(new TextDisplayBuilder().setContent(msg));
                            await interaction.reply({ 
                                components: [container], 
                                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2, 
                                ephemeral: true 
                            });
                            break;
                        }
                        case 'music_autoplay': {
                            const nextState = !player.autoplayEnabled;
                            player.autoplayEnabled = nextState;
                            player._autoplayLoaded = true;
                            const saved = await AutoplaySetting.setGuildSetting(player.guildId, { enabled: nextState });
                            player.autoplayLanguage = saved.language;
                            const langLabel = saved.language.charAt(0).toUpperCase() + saved.language.slice(1);
                            const container = new ContainerBuilder()
                                .addTextDisplayComponents(
                                    new TextDisplayBuilder().setContent(
                                        `${emojis.autoplay} Autoplay **${player.autoplayEnabled ? 'enabled' : 'disabled'}** (` +
                                        `Language: \`${langLabel}\`).`
                                    )
                                );
                            await interaction.reply({ 
                                components: [container], 
                                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2, 
                                ephemeral: true 
                            });
                            
                            break;
                        }
                        case 'music_lyrics': {
                            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                            
                            try {
                                if (!player.currentTrack) {
                                    const container = new ContainerBuilder()
                                        .addTextDisplayComponents(
                                            new TextDisplayBuilder().setContent(`${emojis.error} No track is currently playing!`)
                                        );
                                    return interaction.editReply({ 
                                        components: [container], 
                                        flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
                                    });
                                }

                                const track = player.currentTrack;
                            let artist, titleForSearch;
                            const separators = ['-', '–', '|'];
                            let potentialSplit = null;
                            const originalTitle = track.info.title || '';

                            for (const sep of separators) {
                                if (originalTitle.includes(sep)) {
                                    potentialSplit = originalTitle.split(sep);
                                    break;
                                }
                            }

                            if (potentialSplit && potentialSplit.length >= 2) {
                                artist = potentialSplit[0].trim();
                                titleForSearch = potentialSplit.slice(1).join(' ').trim();
                            } else {
                                artist = track.info.author || '';
                                titleForSearch = originalTitle;
                            }

                            const cleanUpRegex = /official|lyric|video|audio|mv|hd|hq|ft|feat/gi;
                            artist = artist.replace(cleanUpRegex, '').trim();
                            titleForSearch = titleForSearch.replace(cleanUpRegex, '').trim();
                            titleForSearch = titleForSearch.replace(/\(.*?\)|\[.*?\]/g, '').trim();

                            let lyrics = null;
                            let foundRecord = null;
                            let embedArtist = artist;
                            let embedTitle = titleForSearch;

                            try {
                                const params = new URLSearchParams();
                                if (titleForSearch) {
                                    params.set('track_name', titleForSearch);
                                } else if (originalTitle) {
                                    params.set('q', originalTitle);
                                }

                                if (artist) params.set('artist_name', artist);

                                const headers = {
                                    'User-Agent': 'Zyuna-Music Bot v1.0',
                                };

                                const lrclibUrl = `https://lrclib.net/api/search?${params.toString()}`;
                                const response = await fetch(lrclibUrl, { headers });
                                
                                if (response.status === 200) {
                                    const list = await response.json();
                                    if (Array.isArray(list) && list.length > 0) {
                                        foundRecord = list.find(record => {
                                            return (
                                                record.trackName &&
                                                record.artistName &&
                                                record.trackName.toLowerCase().includes(titleForSearch.toLowerCase()) &&
                                                record.artistName.toLowerCase().includes(artist.toLowerCase())
                                            );
                                        }) || list[0];

                                        if (foundRecord && (foundRecord.plainLyrics || foundRecord.syncedLyrics)) {
                                            lyrics = foundRecord.plainLyrics || foundRecord.syncedLyrics;
                                        }
                                    }
                                }
                            } catch (e) {
                                console.error('LRCLIB API request failed:', e);
                            }

                            if (!lyrics && artist && titleForSearch) {
                                try {
                                    const lyricsOvhUrl = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(titleForSearch)}`;
                                    const response = await fetch(lyricsOvhUrl);
                                    
                                    if (response.status === 200) {
                                        const data = await response.json();
                                        if (data && data.lyrics) {
                                            lyrics = data.lyrics;
                                            foundRecord = { source: 'lyrics.ovh' };
                                        }
                                    }
                                } catch (e) {
                                    console.error('Lyrics.ovh API request failed:', e);
                                }
                            }

                            if (!lyrics && config.GENIUS && config.GENIUS.API_KEY) {
                                try {
                                    const Genius = require('genius-lyrics');
                                    const searchQuery = `${artist} ${titleForSearch}`.trim();
                                    
                                    if (searchQuery.length > 0) {
                                        const geniusClient = new Genius.Client(config.GENIUS.API_KEY);
                                        const searches = await geniusClient.songs.search(searchQuery);
                                        
                                        if (searches && searches.length > 0) {
                                            const song = searches[0];
                                            const songLyrics = await song.lyrics();
                                            
                                            if (songLyrics) {
                                                lyrics = songLyrics;
                                                embedArtist = song.artist.name;
                                                embedTitle = song.title;
                                                foundRecord = { source: 'genius' };
                                            }
                                        }
                                    }
                                } catch (e) {
                                    console.error('Genius API failed:', e.message);
                                }
                            }

                            if (!lyrics) {
                                try {
                                    const container = new ContainerBuilder()
                                        .addTextDisplayComponents(
                                            new TextDisplayBuilder().setContent(`${emojis.error} Could not find lyrics for this song.`)
                                        );
                                    return await interaction.editReply({ 
                                        components: [container], 
                                        flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
                                    });
                                } catch (editError) {
                                    console.error('Failed to send lyrics not found message:', editError);
                                }
                            }

                            const trimmedLyrics = lyrics.length > 3900 ? lyrics.substring(0, 3897) + '...' : lyrics;

                            if (foundRecord && foundRecord.source !== 'genius') {
                                embedArtist = foundRecord.artistName || embedArtist;
                                embedTitle = foundRecord.trackName || embedTitle;
                            }

                            const lyricsSource = foundRecord?.source === 'genius' ? 'genius.com' : foundRecord?.source === 'lyrics.ovh' ? 'lyrics.ovh' : 'lrclib.net';
                            
                            const container = new ContainerBuilder()
                                .addTextDisplayComponents(
                                    new TextDisplayBuilder().setContent(`## ${emojis.lyrics} ${embedArtist} - ${embedTitle}`)
                                )
                                .addTextDisplayComponents(
                                    new TextDisplayBuilder().setContent(`[View on YouTube](${track.info.uri})`)
                                )
                                .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
                                .addTextDisplayComponents(
                                    new TextDisplayBuilder().setContent(trimmedLyrics)
                                )
                                .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
                                .addTextDisplayComponents(
                                    new TextDisplayBuilder().setContent(`Source: ${lyricsSource}`)
                                );

                            return interaction.editReply({ 
                                components: [container], 
                                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
                            });
                            } catch (lyricsError) {
                                console.error('Error in lyrics button handler:', lyricsError);
                                try {
                                    const errorContainer = new ContainerBuilder()
                                        .addTextDisplayComponents(
                                            new TextDisplayBuilder().setContent(`${emojis.error} An error occurred while fetching lyrics.`)
                                        );
                                    await interaction.editReply({ 
                                        components: [errorContainer], 
                                        flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
                                    });
                                } catch (finalError) {
                                    console.error('Failed to send error message:', finalError);
                                }
                            }
                            break;
                        }
                        case 'music_queue': {
                            const currentPlayer = client.poru.players.get(interaction.guildId);
                            if (!currentPlayer || !currentPlayer.currentTrack) {
                                const container = new ContainerBuilder()
                                    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${emojis.error} No music is currently playing!`));
                                return interaction.reply({ 
                                    components: [container], 
                                    flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2, 
                                    ephemeral: true 
                                });
                            }
                            
                            const command = client.commands.get('queue');
                            if (command) {
                                await command.execute(interaction);
                            }
                            break;
                        }
                        case 'music_shuffle': {
                            if (player.queue.length === 0) {
                                const container = new ContainerBuilder()
                                    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${emojis.error} The queue is empty!`));
                                return interaction.reply({ 
                                    components: [container], 
                                    flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2, 
                                    ephemeral: true 
                                });
                            }
                            player.queue.shuffle();
                            const container = new ContainerBuilder()
                                .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${emojis.shuffle} Queue shuffled.`));
                            await interaction.reply({ 
                                components: [container], 
                                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2, 
                                ephemeral: true 
                            });
                            break;
                        }
                        case 'music_filter': {
                            const filterCommand = client.commands.get('filter');
                            if (filterCommand) {
                                await filterCommand.execute(interaction);
                            }
                            break;
                        }
                        case 'music_favorite_add': {
                            const favoriteAddCommand = client.commands.get('favoriteadd');
                            if (favoriteAddCommand) {
                                await favoriteAddCommand.execute(interaction);
                            }
                            break;
                        }
                    }
                } catch (error) {
                    console.error('Button interaction error:', error);
                }
            });

            
            let lastPausedState = player.isPaused;
            let lastBucket = -1;
            const hasUploadedCard = Boolean(musicCardAttachment);

            player.updateInterval = setInterval(async () => {
                    if (!player.currentTrack || !player.nowPlayingMessage?.editable) {
                        clearInterval(player.updateInterval);
                        return;
                    }

                    const curBucket = Math.floor((player.position || 0) / 15000);
                    if (curBucket === lastBucket && player.isPaused === lastPausedState) {
                        return;
                    }
                    lastBucket = curBucket;
                    lastPausedState = player.isPaused;

                    const updatedFirstControlButtonRow = getFirstControlButtonRow(player.isPaused, false);
                    const updatedSecondControlButtonRow = getSecondControlButtonRow(false);

                    const updatedContainer = new ContainerBuilder();

                    if (hasUploadedCard) {
                        updatedContainer.addMediaGalleryComponents(
                            new MediaGalleryBuilder().addItems([new MediaGalleryItemBuilder().setURL('attachment://nowplaying.png')])
                        );
                    } else if (track.info.artworkUrl || track.info.image) {
                        updatedContainer.addMediaGalleryComponents(
                            new MediaGalleryBuilder().addItems([new MediaGalleryItemBuilder().setURL(track.info.artworkUrl || track.info.image)])
                        );
                    }

                    const progressLine = createProgressBar(player);
                    const liveNowPlayingText = progressLine ? `${nowPlayingText}${progressLine}` : nowPlayingText;
                    updatedContainer.addTextDisplayComponents(new TextDisplayBuilder().setContent(liveNowPlayingText));

                    updatedContainer
                        .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true))
                        .addActionRowComponents(updatedFirstControlButtonRow)
                        .addActionRowComponents(updatedSecondControlButtonRow)
                        .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true));

                    try {
                        const editOptions = {
                            components: [updatedContainer],
                            flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2,
                        };
                        if (hasUploadedCard && player.nowPlayingMessage.attachments?.size > 0) {
                            editOptions.attachments = Array.from(player.nowPlayingMessage.attachments.values()).map((a) => ({ id: a.id }));
                        }
                        await player.nowPlayingMessage.edit(editOptions);
                    } catch (e) {
                        clearInterval(player.updateInterval);
                    }
                }, 15000);
                if (typeof player.updateInterval?.unref === 'function') player.updateInterval.unref();
        } catch (e) {
            console.error('Error sending now playing message:', e);
        }
    });

    client.poru.on('trackEnd', async (player, track, data) => {
        if (player.updateInterval) clearInterval(player.updateInterval);
    });

    client.poru.on('queueEnd', async (player) => {
        if (player.updateInterval) clearInterval(player.updateInterval);
        
        if (player.autoplayEnabled === undefined) {
            try {
                const s = await AutoplaySetting.getGuildSetting(player.guildId);
                player.autoplayEnabled = !!s?.enabled;
                player.autoplayLanguage = s?.language || 'auto';
            } catch {
                player.autoplayEnabled = false;
            }
        }

        if (!player.autoplayEnabled) {
            updateVoiceChannelStatus(client, player, null);
            return;
        }

        let lastTrack = player._lastPlayedTrack || player.currentTrack;
        
        try {
            const channel = client.channels.cache.get(player.textChannel);
            if (!channel) return;

            const setting = await AutoplaySetting.getGuildSetting(player.guildId);
            const preferredLang = player.autoplayLanguage || setting.language || 'auto';

            if (!lastTrack || !lastTrack.info) {
                lastTrack = {
                    info: {
                        title: preferredLang === 'tamil' ? 'Tamil Trending Hits' : 'Top Trending Hits',
                        author: 'Popular Artists',
                        sourceName: 'spotify',
                        identifier: '247_autoplay_seed',
                        isStream: false
                    }
                };
            }

            let result = await resolveAutoplayTracks(client, player, lastTrack, preferredLang, 4);
            let addedTracks = result.tracks || [];

            // 24/7 GUARANTEE: If 0 tracks found (e.g. temporary network glitch or query exhaustion), unstick and retry immediately!
            if (addedTracks.length === 0) {
                player._autoplayHistory = [];
                result = await resolveAutoplayTracks(client, player, lastTrack, preferredLang, 4);
                addedTracks = result.tracks || [];
            }

            if (addedTracks.length === 0) {
                console.warn(`[Autoplay 24/7] Could not resolve tracks in guild ${player.guildId}. Will retry in 10s...`);
                setTimeout(() => {
                    if (player.isConnected && !player.isPlaying && player.queue.length === 0 && player.autoplayEnabled) {
                        client.poru.emit('queueEnd', player);
                    }
                }, 10000);
                return;
            }

            for (const track of addedTracks) {
                player.queue.add(track);
            }

            const langLabel = result.language.charAt(0).toUpperCase() + result.language.slice(1);
            const trackTitle = lastTrack.info.title || 'Unknown Track';
            const sourceDisplay = result.source === 'spotify' 
                ? 'Spotify Trending & New Releases' 
                : 'Trending Hits';

            const container = new ContainerBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        `${emojis.autoplay} **Autoplay Active (24/7)**\n\n` +
                        `Added **${addedTracks.length}** latest trending ${langLabel} track${addedTracks.length > 1 ? 's' : ''} to queue\n` +
                        `• Based on: **${trackTitle}**\n` +
                        `• Source: **${sourceDisplay}**`
                    )
                );
            await channel.send({ 
                components: [container], 
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 
            }).catch(() => {});
            
            if (player.isConnected) {
                if (!player.isPlaying || !player.currentTrack) {
                    try {
                        player.isPlaying = false;
                        player.play();
                    } catch (err) {
                        console.error('[Autoplay] Error starting playback:', err);
                    }
                }
            }
            
        } catch (error) {
            console.error('[Autoplay 24/7] Error:', error);
            // Auto-recover from any transient error so 24/7 playback never halts!
            setTimeout(() => {
                if (player.isConnected && !player.isPlaying && player.queue.length === 0 && player.autoplayEnabled) {
                    client.poru.emit('queueEnd', player);
                }
            }, 5000);
        }
    });

    client.poru.on('playerDestroy', (player) => {
        updateVoiceChannelStatus(client, player, null);
        if (player.updateInterval) clearInterval(player.updateInterval);
        if (player.buttonCollector) {
            try {
                player.buttonCollector.stop();
            } catch (e) {}
        }
        if (player._autoplayHistory) {
            if (Array.isArray(player._autoplayHistory)) {
                player._autoplayHistory.length = 0;
            } else if (player._autoplayHistory.clear) {
                player._autoplayHistory.clear();
            }
        }
    });

    client.poru.on('trackError', async (player, track, data) => {
        console.error(`[Poru Track] Playback error in guild ${player.guildId}:`, data?.exception || data);

        // Report fault song to Render Orchestrator Mirror Queue for VM background packaging
        if (track?.info?.identifier) {
            try {
                const https = require('https');
                const reqData = JSON.stringify({
                    identifier: track.info.identifier,
                    url: track.info.uri,
                    title: track.info.title,
                    author: track.info.author,
                    reason: data?.exception?.message || 'Lavalink track error'
                });
                const req = https.request({
                    hostname: 'lavalink-own-maintanance-app.onrender.com',
                    port: 443,
                    path: '/orchestrator/fault-queue/add',
                    method: 'POST',
                    headers: {
                        'Authorization': 'nerdxlive',
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(reqData)
                    },
                    timeout: 2500
                });
                req.on('error', () => {});
                req.write(reqData);
                req.end();
            } catch {}
        }

        player.isPlaying = false;
        player._consecutiveErrors = (player._consecutiveErrors || 0) + 1;
        const errMessage = String(data?.exception?.message || 'Playback failed on audio node').slice(0, 220);

        if (player._consecutiveErrors >= 4) {
            console.error(`[Poru Track] Aborting after ${player._consecutiveErrors} consecutive errors in guild ${player.guildId}.`);
            player.queue.clear();
            const ch = client.channels.cache.get(player.textChannel);
            if (ch) {
                const container = new ContainerBuilder().addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(`${emojis.error} Stopped playback after repeated track errors: **${errMessage}**`)
                );
                ch.send({ components: [container], flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 }).catch(() => {});
            }
            return;
        }

        if (player.queue.length > 0) {
            player.play();
        } else if (player.autoplayEnabled) {
            console.log(`[Autoplay 24/7] Empty queue track failure in guild ${player.guildId}. Triggering auto-recovery...`);
            setTimeout(() => {
                if (player.isConnected && !player.isPlaying && player.queue.length === 0) {
                    client.poru.emit('queueEnd', player);
                }
            }, 1500);
        } else {
            const ch = client.channels.cache.get(player.textChannel);
            if (ch) {
                const title = track?.info?.title || 'Unknown track';
                const container = new ContainerBuilder().addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(`${emojis.error} Could not play **${title}**: ${errMessage}`)
                );
                ch.send({ components: [container], flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2 }).catch(() => {});
            }
        }
    });

    client.poru.on('trackStuck', async (player, track, data) => {
        console.warn(`[Poru Track] Track stuck in guild ${player.guildId} at ${data?.thresholdMs || 0}ms. Auto-skipping...`);
        player.skip();
    });

    client.poru.on('socketClosed', async (player, data) => {
        const code = data?.code;
        if (!player || (code !== 4015 && code !== 4006)) return;
        const guild = client.guilds.cache.get(player.guildId);
        if (!guild || !player.voiceChannel) return;
        console.warn(`[Poru Voice] Voice socket closed (code ${code}) in guild ${player.guildId}. Resyncing voice gateway...`);
        await resyncVoiceConnection(guild, player, Boolean(player.currentTrack || player.queue.length > 0));
    });
}

module.exports = { setupMusicEvents };

