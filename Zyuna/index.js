const { Client, GatewayIntentBits, Collection, REST, Routes, Options } = require('discord.js');
const { Poru } = require('poru');
const { patchPoruRest } = require('./utils/patchPoru');
patchPoruRest();
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });
const { setupMusicEvents } = require('./music/events');
const config = require('./config');
const { syncApplicationEmojis } = require('./utils/emojiSync');
const { runStartupAutoPull, startGitWatchdog, stopGitWatchdog } = require('./utils/gitUpdate');
const { getSupportServerUrl } = require('./utils/supportLink');

global.__zyunaStatus = {
    stage: 'initializing',
    tokenConfigured: Boolean(config.BOT_TOKEN),
    discordReady: false,
    discordTag: null,
    wsStatus: null,
    wsPing: null,
    guilds: 0,
    loadedCommands: 0,
    loadedPrefixCommands: 0,
    poruConnected: 0,
    lastError: null,
    debugTail: [],
    startedAt: new Date().toISOString(),
};

function pushDebugLine(line) {
    const clean = String(line || '')
        .replace(/Bot\s+[A-Za-z0-9._-]+/gi, 'Bot [REDACTED]')
        .replace(/Provided token:\s*\S+/gi, 'Provided token: [REDACTED]')
        .slice(0, 180);
    global.__zyunaStatus.debugTail.push(`${new Date().toISOString().slice(11, 19)} ${clean}`);
    if (global.__zyunaStatus.debugTail.length > 15) {
        global.__zyunaStatus.debugTail.shift();
    }
}

runStartupAutoPull();


const colors = {
    CYAN: '\x1b[96m',
    PURPLE: '\x1b[95m',
    PINK: '\x1b[38;5;213m',
    BLUE: '\x1b[94m',
    GREEN: '\x1b[92m',
    YELLOW: '\x1b[93m',
    RED: '\x1b[91m',
    WHITE: '\x1b[97m',
    GRAY: '\x1b[90m',
    BOLD: '\x1b[1m',
    DIM: '\x1b[2m',
    RESET: '\x1b[0m'
};


function printHeader() {
    console.log(`\n${colors.CYAN}╭─────────────────────────────────────────────────────────────╮${colors.RESET}`);
    console.log(`${colors.CYAN}│${colors.RESET}                     ${colors.BOLD}${colors.PURPLE}♪ ZYUNA MUSIC ♪${colors.RESET}                     ${colors.CYAN}│${colors.RESET}`);
    console.log(`${colors.CYAN}│${colors.RESET}              ${colors.DIM}${colors.WHITE}High-Quality • Fast • Reliable${colors.RESET}               ${colors.CYAN}│${colors.RESET}`);
    console.log(`${colors.CYAN}╰─────────────────────────────────────────────────────────────╯${colors.RESET}\n`);
}

function printLoading(message) {
    console.log(`${colors.BLUE}◆${colors.RESET} ${colors.DIM}Loading${colors.RESET} ${colors.WHITE}${message}${colors.RESET}${colors.DIM}...${colors.RESET}`);
}

function printSuccess(message) {
    console.log(`${colors.GREEN}✓${colors.RESET} ${colors.WHITE}${message}${colors.RESET}`);
}

function printError(message) {
    console.log(`${colors.RED}✗${colors.RESET} ${colors.BOLD}Error:${colors.RESET} ${message}`);
}

function printInfo(message) {
    console.log(`${colors.PURPLE}ⓘ${colors.RESET} ${colors.WHITE}${message}${colors.RESET}`);
}

function printSeparator() {
    const separator = `${colors.CYAN}─${colors.PURPLE}─${colors.BLUE}─${colors.RESET}`;
    console.log(`   ${separator.repeat(20)}`);
}

function printSystemReady() {
    printSeparator();
    console.log(`\n   ${colors.BOLD}${colors.PURPLE}♪ System Operational ♪${colors.RESET}`);
    console.log(`   ${colors.DIM}${colors.WHITE}Developed with ${colors.PINK}♡${colors.WHITE} by Yuna Development${colors.RESET}`);
    console.log(`   ${colors.DIM}${colors.GRAY}Ready to bring music to your servers${colors.RESET}\n`);
    printSeparator();
    console.log();
}


printHeader();


global.zyuna = {
    bot: {
        color: '#5865F2'
    },
    addons: {
        music: {
            playlistLimit: config.MUSIC.PLAYLIST_LIMIT || 3,
            useAI: false
        },
        ai: {
            geminiApiKeys: null
        }
    },
    db: {
        timezone: '+00:00'
    }
};

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildVoiceStates
    ],
    makeCache: Options.cacheWithLimits({
        ...Options.DefaultMakeCacheSettings,
        MessageManager: 15,
        ReactionManager: 0,
        GuildScheduledEventManager: 0,
        ThreadManager: 15,
        PresenceManager: 0,
        StageInstanceManager: 0,
        GuildMemberManager: {
            maxSize: 50,
            keepOverLimit: (member) => member.id === member.client.user?.id,
        },
        UserManager: {
            maxSize: 100,
            keepOverLimit: (user) => user.id === user.client.user?.id,
        },
        VoiceStateManager: {
            maxSize: 100,
            keepOverLimit: (vs) => vs.id === vs.client.user?.id,
        },
    }),
    sweepers: {
        ...Options.DefaultSweeperSettings,
        messages: {
            interval: 300,
            lifetime: 900,
        },
    },
});

client.commands = new Collection();
client.prefixCommands = new Collection();


printLoading('Command modules');
const commandsPath = path.join(__dirname, 'commands');
const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js'));

let loadedCommands = 0;
let skippedCommands = 0;

for (const file of commandFiles) {
    const filePath = path.join(commandsPath, file);
    const command = require(filePath);
    if ('data' in command && 'execute' in command) {
        client.commands.set(command.data.name, command);
        loadedCommands++;
    } else {
        skippedCommands++;
    }
}

printSuccess(`Command modules loaded (${loadedCommands} commands)`);
if (skippedCommands > 0) {
    printInfo(`Skipped ${skippedCommands} invalid command files`);
}


printLoading('Prefix command modules');
const pCommandsPath = path.join(__dirname, 'pCommands');
const pCommandFiles = fs.readdirSync(pCommandsPath).filter(file => file.endsWith('.js'));

let loadedPrefixCommands = 0;
let skippedPrefixCommands = 0;

for (const file of pCommandFiles) {
    const filePath = path.join(pCommandsPath, file);
    const command = require(filePath);
    if ('name' in command && 'execute' in command) {
        client.prefixCommands.set(command.name, command);
        if (command.aliases && Array.isArray(command.aliases)) {
            command.aliases.forEach(alias => {
                client.prefixCommands.set(alias, command);
            });
        }
        loadedPrefixCommands++;
    } else {
        skippedPrefixCommands++;
    }
}

printSuccess(`Prefix command modules loaded (${loadedPrefixCommands} commands)`);
if (skippedPrefixCommands > 0) {
    printInfo(`Skipped ${skippedPrefixCommands} invalid prefix command files`);
}
global.__zyunaStatus.loadedCommands = loadedCommands;
global.__zyunaStatus.loadedPrefixCommands = loadedPrefixCommands;
global.__zyunaStatus.stage = 'loading_events_db';


printLoading('Event handlers');
const eventsPath = path.join(__dirname, 'events');
let loadedEvents = 0;

if (fs.existsSync(eventsPath)) {
    const eventFiles = fs.readdirSync(eventsPath).filter(file => file.endsWith('.js'));
    
    for (const file of eventFiles) {
        const filePath = path.join(eventsPath, file);
        const event = require(filePath);
        if ('name' in event && 'execute' in event) {
            client.on(event.name, (...args) => event.execute(...args, client));
            loadedEvents++;
        }
    }
    printSuccess(`Event handlers loaded (${loadedEvents} events)`);
} else {
    printInfo('No events directory found, skipping event loading');
}


printLoading('Database connection');
require('../database/models');
printSuccess('Database initialized');


const nodes = [];
if (config.LAVALINK.HOSTS && config.LAVALINK.HOSTS.trim().length > 0) {
    const hosts = config.LAVALINK.HOSTS.split(',');
    const ports = (config.LAVALINK.PORTS || '26245').split(',');
    const passwords = (config.LAVALINK.PASSWORDS || 'nerdxlive').split(',');
    const secures = (config.LAVALINK.SECURES || 'false').split(',');

    for (let i = 0; i < hosts.length; i++) {
        if (!hosts[i] || !hosts[i].trim()) continue;
        nodes.push({
            name: `Node-${i + 1}`,
            host: hosts[i].trim(),
            port: parseInt(ports[i] ? ports[i].trim() : '26245') || 26245,
            password: passwords[i] ? passwords[i].trim() : 'nerdxlive',
            secure: secures[i] ? secures[i].trim() === 'true' : false
        });
    }
}

const configuredNodes = [...nodes];

printLoading('Music system (LavaLink)');

let lavaLinkConnected;
const lavaLinkPromise = new Promise((resolve) => {
    lavaLinkConnected = resolve;
});

client.poru = new Poru(client, nodes, {
    library: 'discord.js',
    defaultPlatform: config.MUSIC.DEFAULT_PLATFORM,
    resumeKey: 'ZyunaMusicBot',
    resumeTimeout: 60,
    reconnectTimeout: 1000,
    reconnectTries: Infinity,
});

let isHealingNodes = false;
const nodeReconnectCooldowns = new Map();

async function healLavalinkNodes() {
    if (!client.poru || !client.poru.isActivated || isHealingNodes) return;
    isHealingNodes = true;
    try {
        const now = Date.now();
        for (const nodeConfig of configuredNodes) {
            const existingNode = client.poru.nodes.get(nodeConfig.name);
            if (!existingNode) {
                printInfo(`[Lavalink Healer] Re-registering node ${nodeConfig.name} into Poru...`);
                try {
                    await client.poru.addNode(nodeConfig);
                } catch (err) {
                    printError(`[Lavalink Healer] Failed to add node ${nodeConfig.name}: ${err.message}`);
                }
            } else if (!existingNode.isConnected) {
                const readyState = existingNode.ws?.readyState;
                if (readyState === 0 || readyState === 1) continue;
                const lastTry = nodeReconnectCooldowns.get(nodeConfig.name) || 0;
                if (now - lastTry < 5000) continue;
                nodeReconnectCooldowns.set(nodeConfig.name, now);
                printInfo(`[Lavalink Healer] Reconnecting node ${nodeConfig.name}...`);
                try {
                    if (existingNode.reconnectAttempt) {
                        clearTimeout(existingNode.reconnectAttempt);
                        existingNode.reconnectAttempt = null;
                    }
                    existingNode.connect();
                } catch (err) {
                    printError(`[Lavalink Healer] Reconnect failed for ${nodeConfig.name}: ${err.message}`);
                }
            }
        }
    } finally {
        isHealingNodes = false;
    }
}

client.poru.on('nodeConnect', (node) => {
    printSuccess(`LavaLink node connected: ${node.name}`);
    global.__zyunaStatus.poruConnected = Array.from(client.poru.nodes.values()).filter((n) => n.isConnected).length;
    if (lavaLinkConnected) {
        lavaLinkConnected(node);
        lavaLinkConnected = null; 
    }
    // Self-healing: force fresh Discord VOICE_SERVER_UPDATE for any players that survived a Render/node restart
    if (client.poru && client.poru.players) {
        for (const player of client.poru.players.values()) {
            if (!player._wasDisconnected) continue;
            player._wasDisconnected = false;

            const hasAudio = Boolean(player.currentTrack || player.queue.length > 0);
            if (!hasAudio) {
                printInfo(`[Lavalink Healer] Clearing stale idle player for guild ${player.guildId} after reconnect.`);
                try { player.destroy(); } catch {}
                continue;
            }

            if (player.voiceChannel) {
                const guild = client.guilds.cache.get(player.guildId);
                printInfo(`[Lavalink Healer] Re-syncing voice gateway for guild ${player.guildId}...`);
                if (guild?.shard) {
                    try {
                        guild.shard.send({
                            op: 4,
                            d: { guild_id: player.guildId, channel_id: null, self_mute: false, self_deaf: true }
                        });
                    } catch {}
                }
                setTimeout(() => {
                    try {
                        player.isConnected = false;
                        player.connect();
                        if (!player.isPlaying && (player.currentTrack || player.queue.length > 0)) {
                            setTimeout(() => {
                                try { player.play(); } catch {}
                            }, 500);
                        }
                    } catch {}
                }, 400);
            }
        }
    }
});

client.poru.on('nodeReconnect', (node) => {
    printInfo(`LavaLink node reconnecting: ${node.name}`);
});

client.poru.on('nodeDisconnect', (node) => {
    printError(`LavaLink node disconnected: ${node.name}`);
    global.__zyunaStatus.poruConnected = Array.from(client.poru.nodes.values()).filter((n) => n.isConnected).length;
    if (client.poru && client.poru.players) {
        for (const player of client.poru.players.values()) {
            player._wasDisconnected = true;
        }
    }
    setTimeout(() => {
        healLavalinkNodes().catch(() => {});
    }, 1000);
});

client.poru.on('nodeError', (node, error) => {
    printError(`LavaLink node error (${node.name}): ${error.message}`);
});

// Resilient Lavalink Watchdog: Checks every 1s and reconnects any dropped nodes immediately
setInterval(() => {
    healLavalinkNodes().catch(() => {});
}, 1000).unref();


client.poru.on('playerCreate', (player) => {
    
});

client.poru.on('playerDestroy', (player) => {
    
});

client.once('clientReady', async () => {
    global.__zyunaStatus.stage = 'client_ready';
    global.__zyunaStatus.discordReady = true;
    global.__zyunaStatus.discordTag = client.user.tag;
    global.__zyunaStatus.guilds = client.guilds.cache.size;
    global.__zyunaStatus.wsStatus = client.ws.status;
    global.__zyunaStatus.wsPing = client.ws.ping;
    printSuccess(`Authentication successful → ${colors.PURPLE}${client.user.tag}${colors.RESET}`);

    printLoading('Music player system');
    client.poru.init(client.user.id);
    setupMusicEvents(client);
    printSuccess('Music player system initialized');

    printLoading('Synchronizing application emojis (background)');
    Promise.race([
        syncApplicationEmojis(client.application.id, config.BOT_TOKEN),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Emoji sync timeout (20s)')), 20000)),
    ])
        .then((result) => {
            printSuccess(`Application emojis synchronized (${result.total} total, ${result.created} uploaded, ${result.renamed} renamed, ${result.downloaded} downloaded)`);
        })
        .catch((error) => {
            printError(`Application emoji synchronization failed: ${error.message}`);
        });

    printLoading('LavaLink connection');
    try {
        
        const node = await Promise.race([
            lavaLinkPromise,
            new Promise((_, reject) => 
                setTimeout(() => reject(new Error('Connection timeout')), 10000)
            )
        ]);
        printSuccess(`LavaLink node connected: ${node.name}`);

        // Restore 24/7 voice channel connections after Lavalink is ready
        try {
            const TwentyFourSeven = require('../database/models/TwentyFourSeven');
            const AutoplaySetting = require('../database/models/AutoplaySetting');
            const entries = await TwentyFourSeven.getAllEnabled();
            let restored247 = 0;
            for (const entry of entries) {
                const guild = client.guilds.cache.get(entry.guildId);
                if (!guild || client.poru.players.get(guild.id)) continue;
                const vc = guild.channels.cache.get(entry.voiceChannelId);
                if (!vc) continue;
                try {
                    const p = client.poru.createConnection({
                        guildId: guild.id,
                        voiceChannel: vc.id,
                        textChannel: entry.textChannelId || vc.id,
                        deaf: true,
                    });
                    const ap = await AutoplaySetting.getGuildSetting(guild.id);
                    p.autoplayEnabled = ap.enabled;
                    p.autoplayLanguage = ap.language;
                    p._autoplayLoaded = true;
                    restored247++;
                } catch {}
            }
            if (restored247 > 0) {
                printSuccess(`Restored ${restored247} 24/7 voice connection(s)`);
            }
        } catch (err247) {
            printError(`24/7 restore error: ${err247.message}`);
        }
    } catch (error) {
        printError(`LavaLink connection failed: ${error.message}`);
    }

    printLoading('Synchronizing slash commands');
    try {
        await Promise.race([
            registerCommands(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Slash command registration timeout (20s)')), 20000)),
        ]);
        printSuccess(`Command synchronization complete (${client.commands.size} commands)`);
    } catch (error) {
        global.__zyunaStatus.lastError = `registerCommands: ${error.message}`;
        printError(`Failed to register commands: ${error.message}`);
    }

    printInfo(`Connected to ${client.guilds.cache.size} guilds`);
    global.__zyunaStatus.stage = 'ready';
    global.__zyunaStatus.wsStatus = client.ws.status;
    global.__zyunaStatus.wsPing = client.ws.ping;
    getSupportServerUrl(client).catch(() => {});
    startGitWatchdog(client);
    printSystemReady();
});

client.on('interactionCreate', async (interaction) => {
    if (interaction.isChatInputCommand()) {
        const command = client.commands.get(interaction.commandName);
        if (!command) {
            console.error(`Command not found: ${interaction.commandName}`);
            return;
        }

        try {
            await command.execute(interaction);
        } catch (error) {
            console.error(`Error executing ${interaction.commandName}:`, error);

            const errorMessage = { content: 'There was an error executing this command!', ephemeral: true };

            try {
                if (!interaction.replied && !interaction.deferred) {
                    await interaction.reply(errorMessage);
                } else if (interaction.deferred && !interaction.replied) {
                    await interaction.editReply(errorMessage);
                }
            } catch (replyError) {
                console.error('Error sending error response:', replyError);
            }
        }
    } else if (interaction.isAutocomplete()) {
        const command = client.commands.get(interaction.commandName);
        if (!command || !command.autocomplete) return;

        try {
            await command.autocomplete(interaction);
        } catch (error) {
            console.error(`Autocomplete error for ${interaction.commandName}:`, error);
        }
    }
});

client.on('messageCreate', async (message) => {
    if (message.author.bot) return;
    
    let hasNoPrefix = false;
    try {
        const NoPrefix = require('../database/models/NoPrefix');
        hasNoPrefix = await NoPrefix.isNoPrefixUser(message.author.id);
    } catch (dbErr) {
        console.error('NoPrefix lookup error:', dbErr?.message || dbErr);
    }
    
    let messageContent;
    
    if (hasNoPrefix && !message.content.startsWith(config.PREFIX)) {
        messageContent = message.content.trim();
    } else if (message.content.startsWith(config.PREFIX)) {
        messageContent = message.content.slice(config.PREFIX.length).trim();
    } else {
        return;
    }

    let command = null;
    let commandName = null;
    let args = [];

    const allWords = messageContent.split(/ +/);
    
    for (let wordCount = Math.min(allWords.length, 3); wordCount > 0; wordCount--) {
        const potentialCommand = allWords.slice(0, wordCount).join(' ').toLowerCase();
        if (client.prefixCommands.has(potentialCommand)) {
            command = client.prefixCommands.get(potentialCommand);
            commandName = potentialCommand;
            args = allWords.slice(wordCount);
            break;
        }
    }

    if (!command) return;

    try {
        await command.execute(message, args);
    } catch (error) {
        console.error(`Error executing prefix command ${commandName}:`, error);
        try {
            await message.reply('There was an error executing this command!');
        } catch (replyError) {
            console.error('Error sending error response:', replyError);
        }
    }
});

async function registerCommands() {
    const commands = [];

    for (const command of client.commands.values()) {
        commands.push(command.data.toJSON());
    }

    const rest = new REST({ version: '10' }).setToken(config.BOT_TOKEN);

    await rest.put(
        Routes.applicationCommands(client.application.id),
        { body: commands }
    );
}

client.on('error', (error) => {
    global.__zyunaStatus.lastError = `client: ${error.message}`;
    printError(`Discord client error: ${error.message}`);
});

client.on('shardError', (error, shardId) => {
    global.__zyunaStatus.lastError = `shard ${shardId}: ${error.message}`;
    printError(`Discord shard ${shardId} error: ${error.message}`);
});

client.on('shardDisconnect', (event, shardId) => {
    global.__zyunaStatus.discordReady = false;
    global.__zyunaStatus.wsStatus = client.ws.status;
    global.__zyunaStatus.lastError = `shardDisconnect ${shardId}: code ${event?.code}`;
    printError(`Discord shard ${shardId} disconnected (code ${event?.code})`);
});

client.on('shardResume', (shardId) => {
    global.__zyunaStatus.discordReady = true;
    global.__zyunaStatus.wsStatus = client.ws.status;
    global.__zyunaStatus.wsPing = client.ws.ping;
    printInfo(`Discord shard ${shardId} resumed`);
});

client.on('debug', (info) => {
    pushDebugLine(`ws: ${info}`);
});

if (client.rest && typeof client.rest.on === 'function') {
    client.rest.on('restDebug', (info) => {
        pushDebugLine(`rest: ${info}`);
    });
    client.rest.on('rateLimited', (info) => {
        global.__zyunaStatus.lastError = `REST 429 on ${info.route} (${info.timeToReset}ms)`;
        pushDebugLine(`429: ${info.route} retry=${info.timeToReset}ms`);
        printError(`Discord REST rate-limited on ${info.route} for ${info.timeToReset}ms`);
    });
}

setTimeout(async () => {
    if (global.__zyunaStatus.discordReady) return;
    try {
        const axios = require('axios');
        const res = await axios.get('https://discord.com/api/v10/gateway/bot', {
            headers: { Authorization: `Bot ${config.BOT_TOKEN}` },
            timeout: 6000,
            validateStatus: () => true,
        });
        pushDebugLine(`probe /gateway/bot HTTP ${res.status} retry-after=${res.headers?.['retry-after'] || 'none'} cf-ray=${res.headers?.['cf-ray'] || 'none'}`);
        if (res.status >= 400) {
            global.__zyunaStatus.lastError = `Discord /gateway/bot HTTP ${res.status} (retry-after=${res.headers?.['retry-after'] || 'none'})`;
        }
    } catch (probeErr) {
        pushDebugLine(`probe /gateway/bot err: ${probeErr.message}`);
    }
}, 8000).unref();

process.on('unhandledRejection', (error) => {
    global.__zyunaStatus.lastError = `unhandledRejection: ${error?.message || error}`;
    printError(`Unhandled rejection: ${error?.message || error}`);
});

process.on('uncaughtException', (error) => {
    global.__zyunaStatus.lastError = `uncaughtException: ${error?.message || error}`;
    printError(`Uncaught exception: ${error?.message || error}`);
    process.exit(1);
});

function gracefulShutdown(signal) {
    console.log(`\n${colors.YELLOW}⚠${colors.RESET}  Received ${signal}, shutting down gracefully...`);
    stopGitWatchdog();
    try {
        client.destroy();
    } catch {}
    process.exit(0);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

printLoading('Discord authentication');
global.__zyunaStatus.stage = 'discord_login';
client.login(config.BOT_TOKEN).catch((error) => {
    global.__zyunaStatus.lastError = `login: ${error.message}`;
    printError(`Failed to login: ${error.message}`);
    process.exit(1);
});
