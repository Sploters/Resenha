// Bot de música embutido (inspirado no Jockie Music do Discord): entra na sala de voz como um participante e toca
// links ou buscas (YouTube, SoundCloud, Spotify, Bandcamp…) numa fila.
// Áudio: yt-dlp só descobre o endereço direto do áudio (guardado em cache e buscado antes para a próxima da fila) ->
// ffmpeg lê esse endereço (pular para um ponto = pedido de intervalo HTTP, sem baixar tudo de novo) e entrega Opus em
// Ogg -> o próprio servidor manda os pacotes RTP no ritmo certo (20 ms) para o PlainTransport do mediasoup.
// Como o ritmo é nosso, pausar é só parar de mandar (o ffmpeg espera com o buffer cheio) e continuar é instantâneo.
// O bot não é um usuário do servidor: não entra na lista de membros e aparece na sala com um visual próprio.
// Recursos: até MUSIC_BOTS bots por servidor (um por sala, como Jockie Music 1–4), buscar e escolher entre os
// resultados, tocar agora / a seguir / no fim, pular, voltar, repetir (faixa ou fila), embaralhar, mover e remover da
// fila, pular para um ponto (seek), reprodução automática de músicas parecidas quando a fila acaba, modo 24/7,
// histórico e playlists salvas no servidor.
// YouTube: desde 2025 exige resolver um desafio em JavaScript; o yt-dlp precisa de um runtime (usamos o próprio Node)
// e do script "EJS" (já embutido no yt-dlp_linux da imagem Docker; senão, --remote-components baixa do GitHub).
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import https from 'node:https';
import dgram from 'node:dgram';

const YTDLP = process.env.YTDLP_PATH || 'yt-dlp';
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const COOKIES = process.env.YTDLP_COOKIES || '';
const REMOTE_EJS = process.env.YTDLP_REMOTE_EJS !== '0'; // baixa o script do desafio do YouTube se o yt-dlp não tiver embutido
const IDLE_MS = Math.max(1, Number(process.env.MUSIC_IDLE_MIN || 5)) * 60_000;
const ALONE_MS = 20_000; // sem humanos na sala
const MAX_QUEUE = 300, MAX_PLAYLIST = 100, MAX_HISTORY = 30;
const MAX_BOTS = Math.max(1, Math.min(8, Number(process.env.MUSIC_BOTS || 4)));
const ALLOW_ANY = process.env.MUSIC_ALLOW_ANY === '1';
const HOSTS = ['youtube.com', 'youtu.be', 'music.youtube.com', 'soundcloud.com', 'spotify.com', 'bandcamp.com', 'twitch.tv', 'vimeo.com', 'dailymotion.com', 'mixcloud.com', 'deezer.com', 'audiomack.com'];
const BOT_PREFIX = 'bot_music_';
const LOOPS = ['off', 'track', 'queue'];
const FRAME_MS = 20, FRAME_TS = 960; // Opus a 48 kHz: 20 ms = 960 amostras
const BUF_HIGH = 250, BUF_LOW = 100; // pacotes guardados (5 s / 2 s): acima disso o ffmpeg espera
// vigia: ffmpeg/yt-dlp sem entregar nada (rede presa, servidor de áudio mudo) é encerrado e cai no caminho de "o fluxo
// caiu" (retoma do ponto / plano B). Antes a faixa ficava "carregando" ou parada para sempre
const STALL_MS = Number(process.env.MUSIC_STALL_MS || 30_000), START_MS = Number(process.env.MUSIC_START_MS || 60_000);
// processos em grupo próprio (fora do Windows): parar mata também o que eles abriram (o yt-dlp abre o ffmpeg para HLS/DASH)
const GROUP = process.platform !== 'win32';
const run = (bin, args, stdio) => spawn(bin, args, { windowsHide: true, stdio, detached: GROUP });
function killTree(p) {
  if (!p?.pid) return;
  if (GROUP) try { process.kill(-p.pid, 'SIGKILL'); return; } catch { } // o grupo inteiro (mesmo se o líder já saiu)
  if (p.exitCode === null && p.signalCode === null) try { p.kill('SIGKILL'); } catch { }
}

const sessions = new Map(); // channelId -> sessão (um bot por sala; vários bots por servidor)
export { sessions as _sessions }; // testes
let env = null, available = null;

export const initMusic = (e) => {
  env = e;
  env.db?.exec(`CREATE TABLE IF NOT EXISTS music_playlists(id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
    name TEXT NOT NULL, tracks TEXT NOT NULL, by_id TEXT, created_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_music_pl_guild ON music_playlists(guild_id, name);`);
  // versões antigas punham o bot como membro do servidor: tira (ele não é uma pessoa)
  env.run('DELETE FROM members WHERE user_id IN (SELECT id FROM users WHERE username LIKE ?)', BOT_PREFIX + '%');
};
export const isMusicBot = (uid) => !!env.get('SELECT 1 x FROM users WHERE id=? AND username LIKE ?', uid, BOT_PREFIX + '%');

// ---------- binários ----------
function probeBins() {
  return new Promise((resolve) => {
    const check = (bin, arg) => new Promise(r => { try { const p = spawn(bin, [arg], { windowsHide: true, stdio: 'ignore', timeout: 15_000 }); p.on('error', () => r(false)); p.on('exit', c => r(c === 0)); } catch { r(false); } });
    Promise.all([check(YTDLP, '--version'), check(FFMPEG, '-version')]).then(([y, f]) => resolve(y && f));
  });
}
export async function musicAvailable() { if (available === null) available = await probeBins(); return available; }

// ---------- resolução de links / buscas ----------
const hostOk = (u) => {
  if (ALLOW_ANY) return true;
  const h = u.hostname.toLowerCase();
  return HOSTS.some(d => h === d || h.endsWith('.' + d));
};
const ytdlpArgs = (extra) => ['--ignore-config', '--no-warnings', '--js-runtimes', 'node', ...(REMOTE_EJS ? ['--remote-components', 'ejs:github'] : []), ...(COOKIES ? ['--cookies', COOKIES] : []), ...extra];
// o aviso vai para quem pediu a música e diz o que fazer na conversa; a dica para quem cuida do servidor (cookies, atualizar
// o yt-dlp) fica no registro (etapa 3, item 5: "configure YTDLP_COOKIES, veja o README" aparecia para as pessoas)
const ytErr = (err) => (/Sign in|confirm you.re not a bot|cookies/i.test(err) ? (console.warn('[música] o YouTube pediu login: configure YTDLP_COOKIES (README)'), 'o YouTube não deixou o robô abrir esse vídeo agora. Tente outro link')
  : /HTTP Error 403|Requested format is not available|n challenge|Signature solving/i.test(err) ? (console.warn('[música] o YouTube bloqueou o download: atualize o yt-dlp (refaça o deploy)'), 'o YouTube bloqueou o download agora. Tente de novo mais tarde ou outro link')
  : (err.split('\n').filter(l => /ERROR/.test(l)).pop() || err.split('\n').filter(Boolean).pop() || 'não foi possível abrir esse link').replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/, '').slice(0, 160));

function runJson(args, timeout = 45_000) {
  return new Promise((resolve, reject) => {
    const p = run(YTDLP, ytdlpArgs(args), ['ignore', 'pipe', 'pipe']);
    let out = '', err = '';
    const t = setTimeout(() => { killTree(p); reject(new Error('A busca demorou demais')); }, timeout);
    // limites: playlist enorme ou yt-dlp falando sem parar não enchem a memória do servidor
    p.stdout.on('data', d => { if (out.length < 32e6) out += d; else killTree(p); }); p.stderr.on('data', d => { if (err.length < 16e3) err += d; });
    p.on('error', () => { clearTimeout(t); reject(new Error('yt-dlp não está instalado no servidor')); });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code !== 0) return reject(new Error(ytErr(err)));
      try { resolve(JSON.parse(out)); } catch { try { resolve(JSON.parse(out.trim().split('\n')[0])); } catch { console.warn('[música] resposta inválida do yt-dlp'); reject(new Error('o link não respondeu como esperado. Tente outro link')); } }
    });
  });
}
const trackFrom = (e, fallbackUrl) => ({
  title: String(e.track || e.title || 'Sem título').slice(0, 140),
  artist: String(e.artist || e.uploader || e.channel || '').replace(/VEVO$|\s+-\s+Topic$/i, '').slice(0, 80),
  duration: Math.round(+e.duration || 0),
  thumb: e.thumbnail || e.thumbnails?.[e.thumbnails.length - 1]?.url || (e.id && /youtube/.test(e.ie_key || e.extractor || '') ? `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg` : null),
  url: e.webpage_url || (e.ie_key === 'Youtube' && e.id ? `https://www.youtube.com/watch?v=${e.id}` : e.url) || fallbackUrl,
});

function fetchText(url, headers = {}) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36', 'accept-language': 'en', ...headers }, timeout: 10_000 }, (res) => {
      if (res.statusCode >= 300) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      let b = ''; res.setEncoding('utf8'); res.on('data', d => (b += d)); res.on('end', () => resolve(b));
    }).on('error', reject).on('timeout', function () { this.destroy(new Error('timeout')); });
  });
}
// ---------- endereço direto do áudio (cache) ----------
// chave = link da faixa (ou a busca do Spotify). Os links do YouTube vencem em ~6 h (parâmetro expire).
const urlCache = new Map();
function cacheInfo(key, j) {
  if (!key || !j?.url) return null;
  const st = { url: j.url, headers: j.http_headers || {}, duration: Math.round(+j.duration || 0), live: !!j.is_live };
  let exp = 0; try { exp = +new URL(j.url).searchParams.get('expire') * 1000 || 0; } catch { }
  urlCache.delete(key); urlCache.set(key, { st, exp: exp ? Math.min(exp - 5 * 60e3, Date.now() + 3 * 3600e3) : Date.now() + 20 * 60e3 });
  while (urlCache.size > 200) urlCache.delete(urlCache.keys().next().value);
  return st;
}
function streamInfo(t, fresh = false) {
  const key = t.url || t.search, c = urlCache.get(key);
  if (!fresh && c) { if (c.p) return c.p; if (c.exp > Date.now()) return Promise.resolve(c.st); }
  const p = runJson(['-f', 'bestaudio/best', '--no-playlist', '-j', '--', key], 45_000)
    .then(j => cacheInfo(key, j) || Promise.reject(new Error('não achei o áudio desse link')))
    .catch(e => { if (urlCache.get(key)?.p === p) urlCache.delete(key); throw e; });
  urlCache.set(key, { p }); return p;
}
const prefetch = (t) => { if (t) streamInfo(t).catch(() => { }); };

// Spotify não entrega áudio: lê os nomes das faixas (página de embed) e procura no YouTube na hora de tocar
async function spotifyTracks(u) {
  const m = u.pathname.match(/\/(track|album|playlist|episode|show)\/([A-Za-z0-9]+)/);
  if (!m) throw new Error('Link do Spotify não reconhecido');
  const html = await fetchText(`https://open.spotify.com/embed/${m[1]}/${m[2]}`);
  const j = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!j) throw new Error('Não consegui ler esse link do Spotify');
  const ent = JSON.parse(j)?.props?.pageProps?.state?.data?.entity;
  if (!ent) throw new Error('Não consegui ler esse link do Spotify');
  const list = Array.isArray(ent.trackList) && ent.trackList.length ? ent.trackList.map(t => ({ title: t.title, artist: t.subtitle || '', duration: Math.round((+t.duration || 0) / 1000) }))
    : [{ title: ent.name || ent.title, artist: (ent.artists || []).map(a => a.name).join(', ') || ent.subtitle || '', duration: Math.round((+ent.duration || 0) / 1000) }];
  return list.filter(t => t.title).slice(0, MAX_PLAYLIST).map(t => ({
    title: String(t.title).slice(0, 140), artist: String(t.artist).replace(/\u00a0/g, ' ').slice(0, 80), duration: t.duration || 0, thumb: ent.coverArt?.sources?.[0]?.url || null,
    search: `ytsearch1:${t.artist ? t.artist + ' - ' : ''}${t.title}`.slice(0, 200), url: null,
  }));
}

// busca por texto: até `n` resultados (rápido: sem abrir cada vídeo)
export async function searchTracks(q, n = 5) {
  q = String(q || '').trim().slice(0, 300); if (!q) throw new Error('Digite o nome da música');
  const j = await runJson(['-J', '--flat-playlist', '--', `ytsearch${n}:${q}`]);
  const list = (j.entries || []).filter(Boolean).map(e => trackFrom(e)).filter(t => t.url);
  if (!list.length) throw new Error('Nada encontrado');
  return list;
}
// vídeos de uma playlist do YouTube (Watch Together): só a lista, sem abrir cada vídeo. { title, entries: [faixa] }
export async function listPlaylist(url, n = MAX_PLAYLIST) {
  const j = await runJson(['-J', '--flat-playlist', '--playlist-end', String(Math.max(1, Math.min(200, n | 0))), '--', String(url)], 60_000);
  const entries = (j.entries || []).filter(Boolean)
    .filter(e => !/^\[(private|deleted|unavailable)/i.test(e.title || '') && e.availability !== 'private') // vídeos privados/apagados da playlist
    .map(e => trackFrom(e)).filter(t => t.url);
  return { title: String(j.title || '').slice(0, 140), entries };
}
// Devolve uma lista de faixas { title, artist, duration, thumb, url | search }
export async function resolveQuery(q) {
  q = String(q || '').trim().slice(0, 500);
  if (!q) throw new Error('Digite um link ou o nome da música');
  let u = null;
  if (/^https?:\/\//i.test(q)) { try { u = new URL(q); } catch { throw new Error('Link inválido'); } }
  if (!u) return (await searchTracks(q, 1)).slice(0, 1);
  if (!hostOk(u)) throw new Error('Site não permitido (YouTube, SoundCloud, Spotify, Bandcamp, Twitch, Vimeo...)');
  if (/(^|\.)spotify\.com$/.test(u.hostname)) return spotifyTracks(u);
  // link de vídeo dentro de uma playlist/mix do YouTube: toca só o vídeo (a playlist inteira só com o link da playlist)
  const single = /youtube\.com$|youtu\.be$/.test(u.hostname.replace(/^www\.|^music\./, '')) && (u.searchParams.has('v') || u.hostname.endsWith('youtu.be'));
  // playlist: listar tudo (até 100) leva segundos, e só depois o áudio da 1ª era procurado (mais uma chamada ao yt-dlp).
  // Agora o áudio da 1ª é procurado AO MESMO TEMPO que a lista: começa a tocar quando o mais lento dos dois termina
  const firstP = single ? null : runJson(['-J', '-f', 'bestaudio/best', '--playlist-items', '1', '--', u.href], 45_000)
    .then(r => { const e = r?.entries?.find(Boolean) || (r?.url ? r : null); const t = e && trackFrom(e); return t?.url && e.url ? { key: t.url, st: cacheInfo(t.url, e) } : null; }, () => null);
  const j = await runJson(['-J', '-f', 'bestaudio/best', ...(single ? ['--no-playlist'] : ['--flat-playlist', '--playlist-end', String(MAX_PLAYLIST)]), '--', u.href]);
  if (j.entries) {
    const list = j.entries.filter(Boolean).map(e => trackFrom(e)).filter(t => t.url);
    if (!list.length) throw new Error('Playlist vazia');
    const key = list[0].url;
    if (firstP && !urlCache.has(key)) { // a 1ª ainda está sendo procurada: quem for tocar espera esta busca em vez de abrir outra
      const p = firstP.then(r => { if (r?.key === key && r.st) return r.st; if (urlCache.get(key)?.p === p) urlCache.delete(key); return streamInfo(list[0]); });
      urlCache.set(key, { p });
    }
    return list;
  }
  const t = trackFrom(j, u.href);
  cacheInfo(t.url, j); // o mesmo pedido já trouxe o endereço do áudio: começa a tocar sem chamar o yt-dlp de novo
  return [t];
}

// ---------- sessão ----------
const isHuman = (uid) => !isMusicBot(uid);
const humansIn = (cid) => [...(env.voice.get(cid)?.keys() || [])].filter(isHuman);
const pub = (t) => t && ({ id: t.id, title: t.title, artist: t.artist, duration: t.duration, thumb: t.thumb, by: t.by, url: t.url, auto: !!t.auto });
const elapsedOf = (s) => (!s.current ? 0 : s.offset + s.played * FRAME_MS);
const view = (s) => ({
  channel_id: s.channelId, guild_id: s.guildId, bot_id: s.botId, bot_n: s.n, active: true, paused: s.paused, loading: !!s.loading, stalled: !!s.feed?.stalled,
  elapsed: Math.round(elapsedOf(s)), loop: s.loop, autoplay: s.autoplay, stay: s.stay,
  current: pub(s.current), queue: s.queue.map(pub), history: s.history.slice(-MAX_HISTORY).reverse().map(pub),
});

function push(s, extra = {}) {
  const payload = { ...view(s), ...extra };
  for (const [uid, st] of env.voice.get(s.channelId) || []) if (isHuman(uid)) env.send(st.ws, 'MUSIC_STATE', payload);
}
export function onVoiceJoin(cid, ws) { // alguém entrou numa sala onde o bot está
  const s = sessions.get(cid);
  if (s) { env.send(ws, 'MUSIC_STATE', view(s)); clearTimeout(s.aloneTimer); }
  else env.send(ws, 'MUSIC_STATE', { channel_id: cid, active: false });
}
export function onVoiceLeave(cid) { // alguém saiu: se só sobrou o bot, ele sai também (menos no modo 24/7)
  const s = sessions.get(cid);
  if (s && !env.voice.get(cid)?.has(s.botId)) { teardown(s); sessions.delete(cid); return; } // bot removido da sala (canal apagado etc.)
  if (!s || s.stay || humansIn(cid).length) return;
  clearTimeout(s.aloneTimer); s.aloneTimer = setTimeout(() => { if (!humansIn(s.channelId).length && !s.stay) endSession(s, 'Todos saíram da sala'); }, ALONE_MS);
}

// bot n (1..MAX_BOTS) do servidor: "Música", "Música 2"… (o 1 mantém o nome de usuário antigo)
function botUserFor(gid, n) {
  const uname = BOT_PREFIX + gid + (n > 1 ? '_' + n : '');
  let u = env.get('SELECT id FROM users WHERE username=?', uname);
  if (!u) {
    const id = env.newId(), salt = crypto.randomBytes(16).toString('hex');
    env.run('INSERT INTO users(id,username,display_name,pass_hash,salt,color,avatar,bio,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      id, uname, n > 1 ? `Música ${n}` : 'Música', crypto.randomBytes(32).toString('hex'), salt, ['#a855f7', '#22c55e', '#f97316', '#0ea5e9', '#e11d48', '#eab308', '#14b8a6', '#6366f1'][(n - 1) % 8], null, 'Bot de música do servidor', Date.now());
    u = { id };
  }
  return u.id;
}

async function startSession(guildId, channelId) {
  const used = new Set([...sessions.values()].filter(x => x.guildId === guildId).map(x => x.n));
  let n = 1; while (used.has(n)) n++;
  if (n > MAX_BOTS) throw new Error(`Os ${MAX_BOTS} bots de música deste servidor já estão tocando em outras salas`);
  const botId = botUserFor(guildId, n);
  const s = { guildId, channelId, botId, n, queue: [], history: [], current: null, paused: false, loading: false, offset: 0, played: 0,
    loop: 'off', autoplay: false, stay: false, feed: null, rtp: null, out: null, timer: null, clock: null, sentSince: 0, idleTimer: null, aloneTimer: null, gen: 0 };
  sessions.set(channelId, s);
  try {
    await env.joinBot(channelId, botId, { kind: 'music', n, name: n > 1 ? `Música ${n}` : 'Música' }, () => sfuReset(s)); // entra na sala (voice map + SFU)
    // um único produtor de áudio por sessão: trocar de faixa, pular para um ponto ou pausar não renegocia nada com quem ouve
    s.rtp = await env.attachRtp(channelId, botId);
    s.out = rtpOut(s.rtp);
    s.timer = setInterval(() => pace(s), 10);
  } catch (e) { endSession(s); throw e; }
  armIdle(s);
  return s;
}
// o worker do mediasoup da sala morreu: a sala some do SFU com o produtor do bot. Quem ouve refaz a mídia sozinho (o app
// recebe SFU_RESET); o bot entra de novo (num worker vivo ou no recriado, que leva 1 s ou mais) e troca o envio para o
// produtor novo. A faixa continua de onde estava (o que tocou no intervalo se perde, ~1–2 s).
function sfuReset(s, attempt = 0) {
  if (sessions.get(s.channelId) !== s || s.resetting) return;
  s.resetting = true;
  setTimeout(async () => {
    s.resetting = false;
    if (sessions.get(s.channelId) !== s) return;
    try {
      await env.rejoinBotSfu(s.channelId, s.botId, () => sfuReset(s));
      const rtp = await env.attachRtp(s.channelId, s.botId);
      if (sessions.get(s.channelId) !== s) { rtp.close(); return; }
      s.out?.close(); s.rtp = rtp; s.out = rtpOut(rtp);
      console.log(`[música] bot da sala ${s.channelId} voltou ao SFU depois da queda do worker`);
    } catch (e) {
      if (attempt >= 8) return endSession(s, 'O servidor de voz caiu e o bot de música não conseguiu voltar');
      sfuReset(s, attempt + 1);
    }
  }, [1500, 2000, 3000, 5000, 5000, 10000, 10000, 30000, 60000][attempt]).unref?.();
}
// troca da voz sem derrubar (server/index.js migrateRoom): o bot entra na voz nova e manda para as duas até quem ouve
// mudar de vez; migrateDone solta a velha. Quem ouve pela velha e quem já ouve pela nova escutam o mesmo, sem buraco
export async function migrate(cid, v) {
  const s = sessions.get(cid); if (!s || !s.rtp) return;
  await env.rejoinBotSfu(cid, s.botId, () => sfuReset(s), v);
  const rtp = await env.attachRtp(cid, s.botId, v);
  if (sessions.get(cid) !== s) { rtp.close(); return; }
  s.outOld?.close(); s.rtpOld?.close();
  s.outOld = s.out; s.rtpOld = s.rtp; s.rtp = rtp; s.out = rtpOut(rtp);
}
export function migrateDone(cid) {
  const s = sessions.get(cid); if (!s) return;
  s.outOld?.close(); s.rtpOld?.close(); s.outOld = s.rtpOld = null;
}
// ---------- envio RTP no ritmo certo ----------
// lport: porta de saída fixa. O PlainTransport do mediasoup (comedia) só aceita pacotes do endereço do primeiro que
// chegou; o app reiniciado (resumeAll) volta a mandar da mesma porta para o mesmo envio, sem renegociar nada
// from ({ seq, ts, at }): a numeração dos pacotes continua de onde o app anterior parou. Quem ouve já tem a conexão
// cifrada (SRTP) aberta, e nela um número menor que os já vistos conta como repetido: com um começo sorteado, quando caía
// para trás, o mediasoup jogava fora tudo até alcançar o número antigo, e a música ficava muda por minutos depois do deploy
function rtpOut(rtp, lport = 0, from = null) {
  const sock = dgram.createSocket('udp4');
  const ready = new Promise((res) => { sock.once('listening', () => res(true)); sock.once('error', () => res(false)); });
  sock.on('error', () => { });
  const host = rtp.host || '127.0.0.1'; // a voz no mesmo container (127.0.0.1) ou no dela (IP na rede interna do Docker)
  sock.bind({ port: lport, address: host === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0', exclusive: true });
  let seq = from ? from.seq & 0xffff : crypto.randomInt(0, 65536), ts = from ? from.ts >>> 0 : crypto.randomInt(0, 2 ** 31), lastAt = 0, mark = true;
  return {
    ready,
    port() { try { return sock.address().port; } catch { return 0; } },
    pos: () => ({ seq, ts, at: lastAt ? Math.round(Date.now() - (performance.now() - lastAt) + FRAME_MS) : from?.at ?? Date.now() }), // o próximo pacote e a hora dele
    send(payload, now) {
      if (from && !lastAt) ts = (ts + Math.max(0, Math.round((Date.now() - from.at) * 48))) >>> 0; // o tempo do reinício também conta no relógio do RTP
      if (lastAt && now - lastAt > FRAME_MS * 2) { ts = (ts + Math.round((now - lastAt - FRAME_MS) * 48)) >>> 0; mark = true; } // voltou de uma pausa: o relógio do RTP acompanha o tempo real
      const hd = Buffer.allocUnsafe(12);
      hd[0] = 0x80; hd[1] = (mark ? 0x80 : 0) | rtp.payloadType;
      hd.writeUInt16BE(seq, 2); hd.writeUInt32BE(ts, 4); hd.writeUInt32BE(rtp.ssrc >>> 0, 8);
      try { sock.send([hd, payload], rtp.port, host); } catch { }
      seq = (seq + 1) & 0xffff; ts = (ts + FRAME_TS) >>> 0; lastAt = now; mark = false;
    },
    close() { try { sock.close(); } catch { } },
  };
}
// a cada 10 ms: manda os pacotes que já deviam ter saído (sem rajada depois de um travamento)
function pace(s) {
  const f = s.feed;
  if (f && !f.ended && !f.held && !f.stuck && Date.now() - f.lastData > (f.started ? STALL_MS : START_MS)) {
    f.stuck = true; if (!f.err) f.err = f.started ? 'o áudio parou de chegar' : 'o áudio não começou a tempo';
    console.log(`[música] sala ${s.channelId}: nada do ${f.mode === 'pipe' ? 'yt-dlp/ffmpeg' : 'ffmpeg'} há ${Math.round((Date.now() - f.lastData) / 1000)} s, encerrando`);
    for (const p of f.procs) killTree(p); // o 'close' do ffmpeg marca o fim e o trackEnded retoma ou tenta o plano B
  }
  if (!f || s.paused || !s.out) return;
  if (!f.buf.length) {
    if (f.ended) { s.feed = null; s.clock = null; trackEnded(s, f); }
    else if (f.started && !f.stalled) { f.stalled = true; s.clock = null; push(s); } // sem dados (rede lenta): espera
    return;
  }
  const now = performance.now();
  if (s.clock === null) { s.clock = now; s.sentSince = 0; if (f.stalled) { f.stalled = false; push(s); } }
  let due = Math.floor((now - s.clock) / FRAME_MS) + 1 - s.sentSince;
  if (due > 25) { s.clock = now; s.sentSince = 0; due = 1; }
  while (due-- > 0 && f.buf.length) { const b = f.buf.shift(); s.out.send(b, now); s.outOld?.send(b, now); s.sentSince++; s.played++; }
  if (f.held && f.buf.length < BUF_LOW) { f.held = false; f.lastData = Date.now(); f.src.resume(); }
}
// lê Opus em Ogg e devolve cada pacote (pula os cabeçalhos OpusHead/OpusTags)
function oggReader(onPacket) {
  let buf = Buffer.alloc(0), part = [];
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    let off = 0;
    while (buf.length - off >= 27) {
      if (buf.readUInt32BE(off) !== 0x4f676753) { const i = buf.indexOf('OggS', off + 1); off = i < 0 ? buf.length - 3 : i; if (i < 0) break; continue; }
      const nseg = buf[off + 26]; if (buf.length - off < 27 + nseg) break;
      let len = 0; for (let i = 0; i < nseg; i++) len += buf[off + 27 + i];
      const start = off + 27 + nseg; if (buf.length < start + len) break;
      let p = start;
      for (let i = 0; i < nseg; i++) {
        const l = buf[off + 27 + i]; part.push(buf.subarray(p, p + l)); p += l;
        if (l < 255) { const pk = part.length === 1 ? Buffer.from(part[0]) : Buffer.concat(part); part = []; if (!(pk.length >= 8 && pk[0] === 0x4f && /^Opus(Head|Tags)/.test(pk.toString('latin1', 0, 8)))) onPacket(pk); }
      }
      off = start + len;
    }
    buf = buf.subarray(off);
  };
}
function armIdle(s) { clearTimeout(s.idleTimer); if (!s.stay && (!s.current || s.paused)) s.idleTimer = setTimeout(() => endSession(s, 'Ficou inativo'), IDLE_MS); }

function killProc(s) {
  s.gen++; // invalida callbacks da faixa anterior
  for (const p of s.feed?.procs || []) killTree(p);
  s.feed = null; s.clock = null; s.loading = false;
}
function teardown(s) {
  clearTimeout(s.idleTimer); clearTimeout(s.aloneTimer); clearInterval(s.timer);
  killProc(s); s.out?.close(); s.out = null; s.rtp?.close(); s.rtp = null; s.outOld?.close(); s.rtpOld?.close(); s.outOld = s.rtpOld = null;
}
export function endSession(s, reason) {
  if (!s || sessions.get(s.channelId) !== s) return;
  teardown(s); sessions.delete(s.channelId);
  for (const [uid, st] of env.voice.get(s.channelId) || []) if (isHuman(uid)) env.send(st.ws, 'MUSIC_STATE', { channel_id: s.channelId, active: false, notice: reason });
  env.leaveBot(s.channelId, s.botId);
}
export const stopAll = () => { for (const s of [...sessions.values()]) endSession(s, 'Servidor reiniciando'); };

// ---------- reinício só do app (deploy de server/, com a voz no server/voz.js) ----------
// O bot fica na sala e o envio RTP continua aberto no processo da voz (quem ouve não renegocia nada); aqui só param o
// ffmpeg e os relógios. Devolve o que o app novo precisa para continuar do mesmo ponto (resumeAll), sem avisar ninguém.
export function saveAll() {
  const out = [];
  for (const s of [...sessions.values()]) {
    const at = Math.round(elapsedOf(s)), lport = s.out?.port() || 0, pos = s.out?.pos();
    clearTimeout(s.idleTimer); clearTimeout(s.aloneTimer); clearInterval(s.timer); killProc(s); s.out?.close(); s.out = null;
    sessions.delete(s.channelId);
    out.push({ guildId: s.guildId, channelId: s.channelId, botId: s.botId, n: s.n, queue: s.queue, history: s.history.slice(-MAX_HISTORY), current: s.current,
      paused: s.paused, at, loop: s.loop, autoplay: s.autoplay, stay: s.stay,
      // endereço direto do áudio já descoberto (atual e próxima): o app novo não precisa perguntar ao yt-dlp de novo
      cache: [s.current, s.queue[0]].map(t => t && [t.url || t.search, urlCache.get(t.url || t.search)]).filter(e => e && e[1]?.st && e[1].exp > Date.now()),
      rtp: s.rtp?.h ? { h: s.rtp.h, v: s.rtp.v, port: s.rtp.port, host: s.rtp.host, ssrc: s.rtp.ssrc, payloadType: s.rtp.payloadType, lport, pos } : null });
  }
  return out;
}
// o app voltou: cada bot continua a faixa do ponto em que parou (a fila, o histórico e os modos voltam iguais). Com o
// envio antigo vivo, manda da mesma porta para ele, com a numeração dos pacotes seguindo a dele; senão (o worker da sala
// caiu no meio, ou o app anterior não guardava a numeração) entra de novo no SFU.
export async function resumeAll(list = []) {
  for (const x of Array.isArray(list) ? list : []) {
    const cid = x?.channelId; if (!cid || sessions.has(cid) || !env.voice.get(cid)?.has(x.botId)) continue;
    for (const [k, c] of Array.isArray(x.cache) ? x.cache : []) if (k && c?.st?.url && c.exp > Date.now() && !urlCache.has(k)) urlCache.set(k, { st: c.st, exp: c.exp });
    if (!humansIn(cid).length) { if (x.rtp) env.dropRtp?.(x.rtp); env.leaveBot(cid, x.botId); continue; } // a sala esvaziou no reinício
    const s = { guildId: x.guildId, channelId: cid, botId: x.botId, n: x.n || 1, queue: Array.isArray(x.queue) ? x.queue : [], history: Array.isArray(x.history) ? x.history : [],
      current: x.current || null, paused: !!x.paused, loading: false, offset: 0, played: 0, loop: LOOPS.includes(x.loop) ? x.loop : 'off', autoplay: !!x.autoplay, stay: !!x.stay,
      feed: null, rtp: null, out: null, timer: null, clock: null, sentSince: 0, idleTimer: null, aloneTimer: null, gen: 0 };
    sessions.set(cid, s);
    try {
      let rtp = x.rtp?.pos ? await env.adoptRtp(cid, s.botId, x.rtp, () => sfuReset(s)) : null, out = null;
      if (rtp) { out = rtpOut(rtp, x.rtp.lport, x.rtp.pos); if (!(await out.ready)) { out.close(); rtp.close(); rtp = out = null; } }
      if (!rtp) { await env.rejoinBotSfu(cid, s.botId, () => sfuReset(s)); rtp = await env.attachRtp(cid, s.botId); out = rtpOut(rtp); }
      if (sessions.get(cid) !== s) { out.close(); rtp.close(); continue; }
      s.rtp = rtp; s.out = out; s.timer = setInterval(() => pace(s), 10);
    } catch (e) { console.log(`[música] sala ${cid}: o bot não voltou depois do reinício do app: ${e.message}`); endSession(s, 'O bot de música não conseguiu voltar depois da atualização'); continue; }
    if (s.current) startTrack(s, x.at || 0, { paused: s.paused }); else push(s);
    armIdle(s);
    console.log(`[música] sala ${cid}: continuou${s.current ? ' de ' + Math.round((x.at || 0) / 1000) + ' s' : ''} depois do reinício do app`);
  }
}

const remember = (s, t) => { if (!t) return; s.history.push(t); if (s.history.length > MAX_HISTORY * 2) s.history.splice(0, s.history.length - MAX_HISTORY); };
// próxima faixa: respeita repetir faixa/fila e, com a fila vazia, a reprodução automática
async function playNext(s, { skipped = false } = {}) {
  killProc(s); clearTimeout(s.idleTimer);
  const prev = s.current;
  if (prev && s.loop === 'track' && !skipped) return startTrack(s, 0);
  if (prev) { remember(s, prev); if (s.loop === 'queue') s.queue.push({ ...prev, id: newTid() }); }
  s.current = s.queue.shift() || null; s.paused = false;
  if (!s.current && s.autoplay && prev) s.current = await related(s, prev).catch(() => null);
  if (!s.current) { push(s); return armIdle(s); }
  return startTrack(s, 0);
}
const newTid = () => crypto.randomBytes(5).toString('hex');
// reprodução automática: no YouTube, o "mix" da faixa (rádio); fora dele, busca pelo artista. Pula o que já tocou.
async function related(s, t) {
  s.loading = true; push(s);
  try {
    const played = new Set(s.history.slice(-50).map(x => x.url));
    const vid = String(t.url || '').match(/[?&]v=([\w-]{11})|youtu\.be\/([\w-]{11})/);
    let list = [];
    if (vid) { const id = vid[1] || vid[2]; const j = await runJson(['-J', '--flat-playlist', '--playlist-items', '2-12', '--', `https://www.youtube.com/watch?v=${id}&list=RD${id}`]); list = (j.entries || []).filter(Boolean).map(e => trackFrom(e)); }
    if (!list.length) list = await searchTracks(`${t.artist || t.title} mix`, 8);
    const pick = list.find(x => x.url && !played.has(x.url) && x.url !== t.url);
    return pick ? { ...pick, id: newTid(), by: s.botId, auto: true } : null;
  } finally { s.loading = false; }
}
// inicia a faixa atual a partir de offsetMs (posição na música). paused: prepara o buffer e espera o "continuar".
async function startTrack(s, offsetMs, { paused = false, mode = 'direct', fresh = false, retries = 0 } = {}) {
  killProc(s);
  const gen = s.gen, t = s.current;
  s.paused = paused; s.offset = Math.max(0, Math.round(offsetMs)); s.played = 0; s.loading = true;
  push(s);
  try {
    const st = mode === 'direct' ? await streamInfo(t, fresh) : null;
    if (gen !== s.gen) return;
    if (st?.duration && !t.duration) t.duration = st.duration;
    s.feed = spawnFeed(s, t, s.offset, st, { mode, retries });
  } catch (e) { if (gen === s.gen) failTrack(s, t, e.message); }
}
function failTrack(s, t, msg) { s.current = null; s.loading = false; push(s, { notice: `Não consegui tocar "${t.title}": ${msg}` }); playNext(s); }
function spawnFeed(s, t, offsetMs, st, { mode, retries }) {
  const gen = s.gen, sec = (offsetMs / 1000).toFixed(2);
  const f = { gen, t, mode, retries, buf: [], ended: false, started: false, held: false, code: null, err: '', procs: [], src: null, lastData: Date.now() };
  const enc = ['-vn', '-map', '0:a:0', '-ac', '2', '-ar', '48000', '-c:a', 'libopus', '-b:a', '128k', '-frame_duration', String(FRAME_MS), '-application', 'audio',
    '-f', 'ogg', '-page_duration', '20000', '-flush_packets', '1', 'pipe:1'];
  let ff;
  if (st) {
    const hdr = Object.entries(st.headers || {}).map(([k, v]) => `${k}: ${v}`).join('\r\n');
    const http = /^https?:/i.test(st.url) ? ['-rw_timeout', '15000000', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '4', ...(hdr ? ['-headers', hdr + '\r\n'] : [])] : [];
    // -ss antes do -i: pula direto para o ponto (pedido de intervalo HTTP), sem baixar o começo
    ff = run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...http, ...(offsetMs && !st.live ? ['-ss', sec] : []), '-i', st.url, ...enc], ['ignore', 'pipe', 'pipe']);
    f.procs = [ff];
  } else { // plano B: o próprio yt-dlp baixa e passa para o ffmpeg
    const dl = run(YTDLP, ytdlpArgs(['-f', 'bestaudio/best', '--no-playlist', '-o', '-', '--quiet', '--', t.url || t.search]), ['ignore', 'pipe', 'pipe']);
    ff = run(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...(offsetMs ? ['-ss', sec] : []), '-i', 'pipe:0', ...enc], ['pipe', 'pipe', 'pipe']);
    dl.stdout.pipe(ff.stdin); ff.stdin.on('error', () => { }); dl.stdout.on('error', () => { });
    dl.stderr.on('data', d => { if (f.err.length < 4000) f.err += d; });
    dl.on('error', () => { f.err = 'yt-dlp não está instalado no servidor'; });
    f.procs = [dl, ff];
  }
  f.src = ff.stdout;
  ff.stderr.on('data', d => { if (st && f.err.length < 4000) f.err += d; });
  ff.on('error', () => { f.err = 'ffmpeg não está instalado no servidor'; f.ended = true; });
  ff.stdout.on('data', oggReader((pk) => {
    if (gen !== s.gen) return;
    f.buf.push(pk); f.lastData = Date.now();
    if (!f.started) { f.started = true; s.loading = false; push(s); prefetch(s.loop === 'track' ? null : s.queue[0]); } // começou: já busca a próxima
    if (!f.held && f.buf.length > BUF_HIGH) { f.held = true; ff.stdout.pause(); }
  }));
  ff.on('close', (code) => { f.code = code; f.ended = true; });
  return f;
}
// a faixa acabou (ou o fluxo caiu): próxima, ou tenta de novo do mesmo ponto
function trackEnded(s, f) {
  if (f.gen !== s.gen || s.current !== f.t) return;
  const t = f.t, at = elapsedOf(s);
  if (!f.started) {
    if (f.mode === 'direct') return startTrack(s, s.offset, { mode: 'pipe', paused: s.paused }); // o endereço direto não abriu: plano B
    return failTrack(s, t, /ffmpeg não está|yt-dlp não está/.test(f.err) ? f.err : f.err ? ytErr(f.err) : 'formato de áudio não suportado');
  }
  // caiu no meio (link venceu, rede): retoma do ponto onde parou com um endereço novo
  if (f.code !== 0 && t.duration && at < t.duration * 1000 - 5000 && f.retries < 3) return startTrack(s, at, { fresh: true, retries: f.retries + 1 });
  playNext(s);
}

// ---------- playlists salvas no servidor ----------
const plList = (gid) => env.all('SELECT id, name, tracks, by_id, created_at FROM music_playlists WHERE guild_id=? ORDER BY name COLLATE NOCASE', gid)
  .map(p => { const t = JSON.parse(p.tracks); return { id: p.id, name: p.name, count: t.length, duration: t.reduce((a, x) => a + (x.duration || 0), 0), by: p.by_id, created_at: p.created_at }; });
const strip = (t) => ({ title: t.title, artist: t.artist, duration: t.duration, thumb: t.thumb, url: t.url, ...(t.search ? { search: t.search } : {}) });

// ---------- comandos vindos do gateway ----------
export async function handle(uid, cid, d) {
  const ch = env.get('SELECT * FROM channels WHERE id=?', cid);
  if (!ch || ch.type !== 2 || !ch.guild_id) throw new Error('O bot de música só funciona em salas de voz de servidores');
  let s = sessions.get(cid);
  const op = String(d.op);
  // sem precisar do bot na sala
  if (op === 'search') {
    if (!(await musicAvailable())) throw new Error('O servidor não tem yt-dlp/ffmpeg instalados (use a imagem Docker atualizada)');
    const results = await searchTracks(d.query, 6);
    prefetch(results[0]); // quase sempre escolhem o primeiro: o endereço do áudio já fica pronto
    return { results };
  }
  if (op === 'pl_list') return { playlists: plList(ch.guild_id) };
  if (op === 'pl_delete') {
    const p = env.get('SELECT by_id FROM music_playlists WHERE id=? AND guild_id=?', String(d.id), ch.guild_id); if (!p) throw new Error('Playlist não encontrada');
    if (p.by_id !== uid && !env.canManage?.(ch.guild_id, uid)) throw new Error('Só quem criou (ou um moderador) apaga a playlist');
    env.run('DELETE FROM music_playlists WHERE id=?', String(d.id)); return { playlists: plList(ch.guild_id) };
  }
  if (op === 'play' || op === 'pl_load') {
    if (!(await musicAvailable())) throw new Error('O servidor não tem yt-dlp/ffmpeg instalados (use a imagem Docker atualizada)');
    if (!env.sfuEnabled()) throw new Error('O bot de música precisa do SFU de voz ativo');
    let tracks;
    // o bot entra na sala ENQUANTO o link é lido (antes: só depois da lista inteira chegar)
    const fresh = !sessions.get(cid), sessP = fresh ? startSession(ch.guild_id, cid) : null;
    sessP?.catch(() => { });
    try {
      if (op === 'pl_load') { const p = env.get('SELECT tracks FROM music_playlists WHERE id=? AND guild_id=?', String(d.id), ch.guild_id); if (!p) throw new Error('Playlist não encontrada'); tracks = JSON.parse(p.tracks); prefetch(tracks[0]); }
      else tracks = d.track?.url ? [{ ...strip(d.track) }] : await resolveQuery(d.query); // track: escolhido nos resultados da busca
    } catch (e) { // link inválido ou fora do ar: o bot que entrou por causa deste pedido sai
      if (sessP) sessP.then(x => { if (x && !x.current && !x.queue.length) endSession(x, 'Não consegui tocar'); }, () => { });
      throw e;
    }
    s = sessP ? await sessP : sessions.get(cid) || await startSession(ch.guild_id, cid); // a sessão nova só serve depois de entrar na sala
    const room = Math.max(0, MAX_QUEUE - s.queue.length - (s.current ? 1 : 0));
    const add = tracks.slice(0, room).map(t => ({ ...strip(t), id: newTid(), by: uid }));
    if (!add.length) throw new Error('A fila está cheia');
    const where = ['now', 'next'].includes(d.where) ? d.where : 'end';
    if (where === 'end') s.queue.push(...add); else s.queue.unshift(...add);
    if (!s.current) await playNext(s);
    else if (where === 'now') await playNext(s, { skipped: true });
    else { push(s); if (s.feed?.started) prefetch(s.queue[0]); }
    return { added: add.length, title: add[0].title, where };
  }
  if (!s) throw new Error('O bot não está nesta sala');
  switch (op) {
    case 'skip': await playNext(s, { skipped: true }); break;
    case 'skipto': { const i = s.queue.findIndex(t => t.id === String(d.id)); if (i < 0) break; s.queue.splice(0, i); await playNext(s, { skipped: true }); break; }
    case 'back': { // volta para a anterior (a atual vai para o começo da fila)
      const prev = s.history.pop(); if (!prev) { if (s.current) await startTrack(s, 0); break; }
      if (s.current) s.queue.unshift({ ...s.current, id: newTid() });
      killProc(s); s.current = prev; await startTrack(s, 0); break;
    }
    case 'replay': if (s.current) await startTrack(s, 0); break;
    case 'seek': { if (!s.current) break; const ms = Math.max(0, Math.min((s.current.duration || 1e9) * 1000 - 1000, Math.round(+d.ms || 0)));
      await startTrack(s, ms, { paused: s.paused }); break; }
    // pausar = parar de mandar pacotes (o ffmpeg espera com o buffer cheio); continuar sai na hora, do mesmo ponto
    case 'pause': if (s.current && !s.paused) { s.paused = true; s.clock = null; armIdle(s); push(s); } break;
    case 'resume': if (s.current && s.paused) { clearTimeout(s.idleTimer); if (s.feed) { s.paused = false; push(s); } else await startTrack(s, elapsedOf(s)); } break;
    case 'remove': { const i = s.queue.findIndex(t => t.id === String(d.id)); if (i >= 0) { s.queue.splice(i, 1); push(s); } break; }
    case 'move': { const i = s.queue.findIndex(t => t.id === String(d.id)); if (i < 0) break; const [t] = s.queue.splice(i, 1); s.queue.splice(Math.max(0, Math.min(s.queue.length, +d.to || 0)), 0, t); push(s); break; }
    case 'dedupe': { const seen = new Set(s.current ? [s.current.url] : []); s.queue = s.queue.filter(t => !seen.has(t.url) && seen.add(t.url)); push(s); break; }
    case 'clear': s.queue = []; push(s); break;
    case 'stop': s.queue = []; s.loop = 'off'; if (s.current) remember(s, s.current); killProc(s); s.current = null; s.paused = false; push(s); armIdle(s); break;
    case 'shuffle': for (let i = s.queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [s.queue[i], s.queue[j]] = [s.queue[j], s.queue[i]]; } push(s); break;
    case 'loop': s.loop = LOOPS.includes(d.mode) ? d.mode : LOOPS[(LOOPS.indexOf(s.loop) + 1) % LOOPS.length]; push(s); break;
    case 'autoplay': s.autoplay = d.on === undefined ? !s.autoplay : !!d.on; push(s); if (s.autoplay && !s.current && s.history.length) await playNext(s); break;
    case 'stay': s.stay = d.on === undefined ? !s.stay : !!d.on; clearTimeout(s.aloneTimer); armIdle(s); push(s); break;
    case 'pl_save': {
      const name = String(d.name || '').trim().slice(0, 60); if (!name) throw new Error('Dê um nome para a playlist');
      const tracks = [s.current, ...s.queue].filter(Boolean).map(strip).slice(0, MAX_QUEUE); if (!tracks.length) throw new Error('A fila está vazia');
      const old = env.get('SELECT id, by_id FROM music_playlists WHERE guild_id=? AND name=? COLLATE NOCASE', s.guildId, name);
      if (old && old.by_id !== uid && !env.canManage?.(s.guildId, uid)) throw new Error('Já existe uma playlist com esse nome');
      if (old) env.run('UPDATE music_playlists SET tracks=?, by_id=?, created_at=? WHERE id=?', JSON.stringify(tracks), uid, Date.now(), old.id);
      else env.run('INSERT INTO music_playlists(id,guild_id,name,tracks,by_id,created_at) VALUES(?,?,?,?,?,?)', env.newId(), s.guildId, name, JSON.stringify(tracks), uid, Date.now());
      return { saved: tracks.length, playlists: plList(s.guildId) };
    }
    case 'disconnect': endSession(s, 'Removido da chamada'); break;
    default: throw new Error('comando desconhecido');
  }
  return {};
}
