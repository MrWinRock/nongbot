import 'dotenv/config';
import {
    Client, GatewayIntentBits, ChatInputCommandInteraction
} from 'discord.js';
import {
    joinVoiceChannel, createAudioPlayer, createAudioResource,
    demuxProbe, AudioPlayer, AudioPlayerStatus, VoiceConnection,
    VoiceConnectionStatus, entersState, StreamType
} from '@discordjs/voice';
import * as play from 'play-dl';
import ytdl from 'ytdl-core';
import { Readable } from 'node:stream';
import { spawn } from 'node:child_process';

type Track = { title: string; url: string };
type GuildState = {
    conn: VoiceConnection | null;
    player: AudioPlayer;
    queue: Track[];
    playing: boolean;
};

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const state = new Map<string, GuildState>();
const getGuild = (gid: string): GuildState => state.get(gid) ?? state.set(gid, {
    conn: null, player: createAudioPlayer(), queue: [], playing: false
}).get(gid)!;

async function resolveTrack(query: string): Promise<Track | null> {
    const isUrl = /^https?:\/\//.test(query);
    try {
        if (isUrl || play.yt_validate(query) === 'video') {
            const info = await play.video_info(query);
            const t = info.video_details?.title, u = info.video_details?.url;
            return t && u ? { title: t, url: u } : null;
        }
        const res = await play.search(query, { limit: 1 });
        if (!res[0]) return null;
        const info = await play.video_info(res[0].url);
        const t = info.video_details?.title, u = info.video_details?.url;
        return t && u ? { title: t, url: u } : null;
    } catch { return null; }
}

// Utility: detect system binaries when available (Bun runtime provides which)
function hasBin(cmd: string): boolean {
    try { return !!(globalThis as any).Bun?.which?.(cmd); } catch { return false; }
}

function ytDlpFfmpeg(url: string) {
    if (!hasBin('yt-dlp') || !hasBin('ffmpeg')) throw new Error('yt-dlp/ffmpeg not installed');
    // yt-dlp best audio → stdout
    const ytdlp = spawn('yt-dlp', ['-f', 'bestaudio', '-o', '-', url], { stdio: ['ignore', 'pipe', 'inherit'] });
    // transcode to 48kHz stereo PCM
    const ff = spawn('ffmpeg', ['-i', 'pipe:0', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'], {
        stdio: ['pipe', 'pipe', 'inherit'],
    });
    ytdlp.stdout.pipe(ff.stdin);
    return ff.stdout; // Node Readable
}

// ytdl-core helper: prefer WebM+Opus so we don't need ffmpeg
function ytdlWebmOpus(url: string): NodeJS.ReadableStream {
    const filter = (f: any) => {
        const mt = (f.mimeType ?? '').toLowerCase();
        const codecs = (f.codecs ?? f.audioCodec ?? '').toLowerCase();
        return mt.includes('audio/webm') && codecs.includes('opus');
    };
    // highWaterMark raises buffer to avoid stalls
    return ytdl(url, { filter, quality: 'highestaudio', highWaterMark: 1 << 25, dlChunkSize: 0 }) as unknown as NodeJS.ReadableStream;
}

async function getAudioResource(url: string) {
    // Prefer yt-dlp + ffmpeg first when available (most robust inside Docker)
    if (hasBin('yt-dlp') && hasBin('ffmpeg')) {
        try {
            const pcm = ytDlpFfmpeg(url);
            const { stream: probed } = await demuxProbe(pcm);
            return createAudioResource(probed, { inputType: StreamType.Arbitrary });
        } catch { /* fall through */ }
    }

    // Fallback 1: play-dl
    try {
        try { if (await play.is_expired()) await play.refreshToken(); } catch { }
        const s = await play.stream(url, { discordPlayerCompatibility: true });
        const nodeStream: Readable = typeof (s.stream as any)?.read === 'function'
            ? (s.stream as unknown as Readable)
            : Readable.fromWeb(s.stream as unknown as ReadableStream<any>);
        return createAudioResource(nodeStream, { inputType: s.type });
    } catch { }

    // Fallback 2: ytdl-core (prefer WebM+Opus)
    try {
        const src = ytdlWebmOpus(url) as unknown as NodeJS.ReadableStream | ReadableStream<any>;
        const node: Readable = typeof (src as any)?.read === 'function'
            ? (src as unknown as Readable)
            : Readable.fromWeb(src as unknown as ReadableStream<any>);
        return createAudioResource(node, { inputType: StreamType.WebmOpus });
    } catch { }

    throw new Error('No available extractor: yt-dlp/ffmpeg, play-dl, and ytdl-core all failed.');
}

async function enqueueAndPlay(i: ChatInputCommandInteraction, query: string) {
    const gid = i.guildId!;
    const g = getGuild(gid);
    const track = await resolveTrack(query);
    if (!track) return i.reply({ content: 'No results.', ephemeral: true });

    g.queue.push(track);
    await i.reply(`Queued: **${track.title}**`);
    if (g.playing) return;

    const member = await i.guild!.members.fetch(i.user.id);
    const channel = member.voice.channel;
    if (!channel) return i.followUp('Join a voice channel first.');

    if (channel.type === 13) {
        await i.guild!.members.me?.voice.setSuppressed(false).catch(() => { });
        await i.guild!.members.me?.voice.setRequestToSpeak(true).catch(() => { });
    }

    g.conn ??= joinVoiceChannel({
        channelId: channel.id, guildId: gid, adapterCreator: i.guild!.voiceAdapterCreator,
        selfDeaf: false, selfMute: false, daveEncryption: false,
    });
    g.conn.subscribe(g.player);

    g.player.once('error', e => console.error('Player error:', e));
    g.player.on('stateChange', (o, n) => console.log('Player:', o.status, '->', n.status));
    g.conn.on('stateChange', (o, n) => console.log('Conn:', o.status, '->', n.status));
    g.conn.on(VoiceConnectionStatus.Disconnected, () => { g.playing = false; });

    const playNext = async (): Promise<void> => {
        const next = g.queue.shift();
        if (!next) { g.playing = false; return; }
        g.playing = true;

        try {
            const res = await getAudioResource(next.url);
            g.player.play(res);

            const started = await Promise.race([
                new Promise<boolean>(r => g.player.once(AudioPlayerStatus.Playing, () => r(true))),
                new Promise<boolean>(r => setTimeout(() => r(false), 8000)),
            ]);
            if (!started) { console.error('Timeout waiting for Playing'); return void playNext(); }
        } catch (err) {
            console.error('playNext error:', err); return void playNext();
        }

        const onIdle = () => { g.player.off(AudioPlayerStatus.Idle, onIdle); void playNext(); };
        g.player.on(AudioPlayerStatus.Idle, onIdle);
    };

    await entersState(g.conn, VoiceConnectionStatus.Ready, 15_000).catch(() => null);
    await playNext();
}

client.on('interactionCreate', async (i) => {
    if (!i.isChatInputCommand()) return;
    const g = getGuild(i.guildId!);

    try {
        switch (i.commandName) {
            case 'play': await enqueueAndPlay(i, i.options.getString('query', true)); break;
            case 'skip': g.player.stop(true); await i.reply('Skipped.'); break;
            case 'pause': g.player.pause(); await i.reply('Paused.'); break;
            case 'resume': g.player.unpause(); await i.reply('Resumed.'); break;
            case 'stop': g.queue.length = 0; g.player.stop(true); await i.reply('Stopped and cleared.'); break;
            case 'queue':
                if (!g.queue.length) { await i.reply('Queue empty.'); break; }
                await i.reply('Queue:\n' + g.queue.map((t, i2) => `${i2 + 1}. ${t.title}`).join('\n'));
                break;
        }
    } catch (e) {
        if (i.replied || i.deferred) await i.followUp({ content: `Error: ${String(e)}`, ephemeral: true });
        else await i.reply({ content: `Error: ${String(e)}`, ephemeral: true });
    }
});

client.once('clientReady', () => console.log('Bot ready as', client.user?.tag));
client.login(process.env.DISCORD_TOKEN);
