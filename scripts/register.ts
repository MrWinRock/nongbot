import 'dotenv/config';
import { REST, Routes, SlashCommandBuilder } from 'discord.js';

const commands = [
    new SlashCommandBuilder().setName('play')
        .setDescription('Play a song from URL or search')
        .addStringOption(o =>
            o.setName('query').setDescription('URL or search term').setRequired(true)),
    new SlashCommandBuilder().setName('skip').setDescription('Skip current song'),
    new SlashCommandBuilder().setName('pause').setDescription('Pause'),
    new SlashCommandBuilder().setName('resume').setDescription('Resume'),
    new SlashCommandBuilder().setName('stop').setDescription('Stop and clear queue'),
    new SlashCommandBuilder().setName('queue').setDescription('Show queue'),
].map(c => c.toJSON());

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

await rest.put(
    Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
    { body: commands }
);

console.log('✅ Slash commands registered');
