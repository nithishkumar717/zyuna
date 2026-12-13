const {
    SlashCommandBuilder,
    MessageFlags,
    ContainerBuilder,
    TextDisplayBuilder,
} = require('discord.js');
const { buildNodeInfoContainer } = require('../helpers/nodeInfoHelper');
const emojis = require('../emojis.json');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('nodeinfo')
        .setDescription('View detailed information about the Lavalink nodes and cluster'),

    async execute(interaction) {
        await interaction.deferReply();

        try {
            const container = await buildNodeInfoContainer(interaction.client, interaction.guildId);
            return interaction.editReply({
                components: [container],
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2,
            });
        } catch (error) {
            console.error('Error building /nodeinfo response:', error);
            const errorContainer = new ContainerBuilder()
                .setAccentColor(0xff3b30)
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        `${emojis.error} Failed to fetch Lavalink node details.`
                    )
                );
            return interaction.editReply({
                components: [errorContainer],
                flags: MessageFlags.IsPersistent | MessageFlags.IsComponentsV2,
            });
        }
    },
};
