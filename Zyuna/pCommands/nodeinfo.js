const {
    MessageFlags,
    ContainerBuilder,
    TextDisplayBuilder,
} = require('discord.js');
const { buildNodeInfoContainer } = require('../helpers/nodeInfoHelper');
const emojis = require('../emojis.json');

module.exports = {
    name: 'nodeinfo',
    description: 'View detailed information about the Lavalink nodes and cluster',
    aliases: ['node', 'nodes', 'lavalink', 'ni'],

    async execute(message) {
        try {
            const container = await buildNodeInfoContainer(message.client, message.guild?.id);
            return message.reply({
                components: [container],
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2,
            });
        } catch (error) {
            console.error('Error building prefix nodeinfo response:', error);
            const errorContainer = new ContainerBuilder()
                .setAccentColor(0xff3b30)
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        `${emojis.error} Failed to fetch Lavalink node details.`
                    )
                );
            return message.reply({
                components: [errorContainer],
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2,
            });
        }
    },
};
