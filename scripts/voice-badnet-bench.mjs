// Voz em internet ruim (medição, não é teste da suíte): a Alice fala e transmite a tela (720p); o Bruno ouve e assiste atrás
// de um relé que estraga só a rede dele (scripts/netrelay.mjs). Em cada cenário mede, do instante em que a rede piora:
// quanto da voz foi inventado para tapar buraco (picote, %) nos primeiros 6 s e nos 8 s seguintes, e o maior silêncio.
// Nas quedas: quanto tempo até a voz voltar. Uso: node scripts/voice-badnet-bench.mjs [cenário,...]
import puppeteer from 'puppeteer-core'; import fs from 'node:fs'; import path from 'node:path';
import { ownServer } from './test-server.mjs'; import { startRelay, relayEnv, startTcpProxy } from './netrelay.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', PORT = +(process.env.PORTA || 3495), RTC = 38000 + PORT, ONLY = process.argv[2]?.split(','), FALA = process.env.FALA ? path.resolve(process.env.FALA) : ''; // FALA=gravação .wav: voz de verdade no lugar do tom (o Opus trata os dois de jeitos diferentes: a correção de erros dele só existe no modo de voz)
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('badnet' + PORT, PORT, RTC, relayEnv(RTC)), relay = await startRelay(RTC), proxy = await startTcpProxy(PORT + 1, PORT);
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); return { tok: r.token, id: (await api(r.token, 'PATCH', '/me', {})).id }; };
// cada pessoa num navegador, com uma saída de rede só: um caminho por conexão, fácil de estragar
const launch = async (k) => { const dir = path.resolve(`.testdata-badnet${PORT}-${k}`); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir + '/Default', { recursive: true }); fs.writeFileSync(dir + '/Default/Preferences', JSON.stringify({ webrtc: { ip_handling_policy: 'default_public_and_private_interfaces' } }));
  return { dir, br: await puppeteer.launch({ executablePath: EXE, headless: 'new', userDataDir: dir, args: ['--disable-audio-output', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(FALA ? ['--use-file-for-fake-audio-capture=' + FALA] : []), '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] }) }; };
const brs = await Promise.all(['a', 'b'].map(launch));
const out = [];
try {
  const a = await reg('alice'), b = await reg('bruno'), g = await api(a.tok, 'POST', '/guilds', { name: 'T' });
  await api(b.tok, 'POST', '/invites/' + (await api(a.tok, 'POST', `/guilds/${g.id}/invites`)).code);
  const vc = (await api(a.tok, 'GET', `/guilds/${g.id}/channels`)).channels.find(c => c.type === 2).id;
  const open = async (i, tok, base = BASE) => { const p = await brs[i].br.newPage(); await p.setViewport({ width: 1280, height: 800 }); p.on('pageerror', e => console.log('PAGEERROR', e.message));
    await p.evaluateOnNewDocument((t, fala) => { localStorage.lc_token = t; localStorage.lc_prefs = JSON.stringify({ noiseMode: 'off', vadGate: false });
      // voz de mentira: som contínuo com sílabas (sem isto o DTX do Opus para de mandar)
      const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); if (!fala) navigator.mediaDevices.getUserMedia = async (c) => { if (!c.audio) return gum(c); const x = new AudioContext(), o = x.createOscillator(), l = x.createOscillator(), q = x.createGain(), d = x.createMediaStreamDestination(); o.type = 'sawtooth'; o.frequency.value = 170; l.frequency.value = 5; q.gain.value = .35; o.connect(q); l.connect(q.gain); q.connect(d); o.start(); l.start(); return d.stream; };
      navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const x = c.getContext('2d'); let i = 0; setInterval(() => { i++; for (let k = 0; k < 60; k++) { x.fillStyle = `hsl(${(i * 7 + k * 31) % 360} 70% 50%)`; x.fillRect((k * 97 + i * 9) % 1280, (k * 61 + i * 5) % 720, 120, 80); } }, 33); return c.captureStream(30); };
    }, tok, !!FALA);
    await p.goto(`${base}/#/${g.id}/${vc}`); await p.waitForFunction(() => window.__lc?.voice && window.__lc.S?.synced, { timeout: 60000 }); return p; };
  const join = (p) => p.evaluate(async (vc) => { const v = window.__lc.voice; await v.join(vc); for (let i = 0; i < 150 && !(v.sfu?.producers?.mic && v.sfu.send.connectionState === 'connected'); i++) await new Promise(r => setTimeout(r, 100)); }, vc);
  const A = await open(0, a.tok), B = await open(1, b.tok, `http://localhost:${PORT + 1}`); await join(A); await join(B); await sleep(1000);
  const ports = await B.evaluate(async () => { const s = window.__lc.voice.sfu, o = []; for (const t of [s.send, s.recv]) for (const r of (await t.getStats()).values()) if (r.type === 'local-candidate') o.push(r.port, r.relatedPort); return o.filter(Boolean); });
  const bad = relay.group(ports); console.log(`  conexões pelo relé: ${relay.back.size}, do Bruno ${bad.size}`); if (bad.size < 2) throw new Error('não achei as conexões do Bruno no relé');
  await A.evaluate(() => window.__lc.voice.toggleScreen({ res: 720, fps: 30, audio: false, hint: 'motion' }));
  await B.waitForFunction((uid) => [...(window.__lc.voice.sfu?.consumers.values() || [])].some(e => e.uid === uid && e.source === 'screen' && e.c.track), { timeout: 15000 }, a.id); await B.evaluate((uid) => (window.__lc.voice.openStream(uid), window.__lc.voice.setStreamLayer(uid, 2)), a.id).catch(() => { }); await sleep(8000);
  // amostra a cada 100 ms da voz que chega em `p` de `uid`
  const watch = (p, uid) => p.evaluate((uid) => { clearInterval(window.__w); const L = window.__s = []; window.__t0 = performance.now(); window.__w = setInterval(async () => { const v = window.__lc.voice, s = v.sfu, o = { t: Math.round(performance.now() - window.__t0), st: s?.recv?.connectionState, v: 0 }; for (const e of s?.consumers.values() || []) if (e.uid === uid && e.c.rtpReceiver) for (const r of (await e.c.rtpReceiver.getStats()).values()) if (r.type === 'inbound-rtp') { if (e.source === 'mic') Object.assign(o, { pk: r.packetsReceived, c: (r.concealedSamples || 0) - (r.silentConcealedSamples || 0), sc: r.concealedSamples || 0, n: r.totalSamplesReceived || 0, id: e.c.id }); else if (e.source === 'screen') { o.v = r.bytesReceived; o.f = r.framesDecoded; o.h = r.frameHeight; } } L.push(o); }, 100); }, uid);
  const read = (p) => p.evaluate(() => { clearInterval(window.__w); return window.__s; });
  const span = (l, t1, t2) => { const x = l.filter(o => o.t >= t1 && o.t < t2 && o.n != null); if (x.length < 2) return null; const a = x[0], z = x.at(-1), dn = z.n - a.n; return { picote: dn > 0 ? +((z.sc - a.sc) / dn * 100).toFixed(1) : null, tela_kbps: Math.round((z.v - a.v) * 8 / (z.t - a.t)), fps: +((z.f - a.f) / (z.t - a.t) * 1000).toFixed(0), altura: z.h }; };
  const gapOf = (l, from = 0) => { let last = null, max = 0; for (const o of l) { if (o.t < from || o.pk == null) continue; if (!last || o.pk !== last.pk || o.id !== last.id) { if (last) max = Math.max(max, o.t - last.t); last = o; } } return max; };
  const run = async (name, net, { p = B, uid = a.id, heal, site, swap, open: opens } = {}) => {
    if (ONLY && !ONLY.some(x => name.includes(x))) return;
    if (opens) { await p.evaluate((uid) => window.__lc.voice.closeStream(uid), uid); await sleep(3000); }
    await watch(p, uid); await sleep(1000); const T = await p.evaluate(() => Math.round(performance.now() - window.__t0)); bad.set(net); if (site) proxy.st.cut = true; if (opens) await p.evaluate((uid) => window.__lc.voice.openStream(uid), uid); if (swap) { bad.swap(); proxy.drop(); if (swap === 'online') await p.evaluate(() => { dispatchEvent(new Event('offline')); dispatchEvent(new Event('online')); navigator.connection?.dispatchEvent(new Event('change')); }); } let r;
    if (heal == null) { await sleep(14500); const l = await read(p); if (process.env.V) { const o = []; for (let t = T - 500; t < T + 14000; t += 500) { const x = span(l, t, t + 600); o.push(x ? `${((t - T) / 1000).toFixed(1)}s ${x.picote}% ${x.tela_kbps}k` : '-'); } console.log('    ' + o.join(' | ')); } r = { primeiros6s: span(l, T, T + 6000), depois: span(l, T + 6000, T + 14000), maior_silencio_ms: gapOf(l, T) }; bad.set({}); }
    else { await sleep(heal); bad.set({}); proxy.st.cut = false; const H = await p.evaluate(() => Math.round(performance.now() - window.__t0)); await sleep(heal ? 14000 : 16000); const l = await read(p), base = l.filter(o => o.t <= H - (heal ? 500 : 0)).at(-1), back = l.find((o, i) => o.t > (heal ? H : T) + (heal ? 0 : 1000) && l[i + 3]?.pk != null && l[i + 3].id === o.id && l[i + 3].pk - o.pk > 8); r = { voltou_ms: back ? back.t - (heal ? H : T) : null }; }
    r.pedidos = await p.evaluate(() => { const v = window.__lc.voice, n = v._vgAsks || 0; v._vgAsks = 0; return n; }); out.push([name, r]); console.log('  ' + name.padEnd(34), JSON.stringify(r)); await sleep(5000);
  };
  await run('rede boa', {});
  await run('banda 1500 kbps descendo', { down: { kbps: 1500 } });
  await run('banda 500 kbps descendo', { down: { kbps: 500 } });
  await run('banda 150 kbps descendo', { down: { kbps: 150 } });
  await run('abre a transmissão com 150 kbps', { down: { kbps: 150 } }, { open: true }); await run('abre a transmissão com 400 kbps', { down: { kbps: 400 } }, { open: true });
  await run('perda 5%', { loss: .05 }); await run('perda 15%', { loss: .15 }); await run('rajadas', { burst: .015 });
  await run('4G ruim (600 kbps, 3%, 60±40 ms)', { loss: .03, delay: 60, jitter: 40, down: { kbps: 600 }, up: { kbps: 300 } });
  await run('subida 80 kbps (Bruno fala)', { up: { kbps: 80 } }, { p: A, uid: b.id });
  await run('corte de 4 s', { cut: true }, { heal: 4000 }); await run('corte de 12 s', { cut: true }, { heal: 12000 });
  await run('túnel do Wi-Fi: tudo parado 12 s', { cut: true }, { heal: 12000, site: true });
  await run('troca de rede (Wi-Fi para 4G)', {}, { heal: 0, swap: 'online' });
  await run('troca de rede sem aviso', {}, { heal: 0, swap: true });
} catch (e) { console.log('erro', e.message); }
for (const x of brs) { await x.br.close(); try { fs.rmSync(x.dir, { recursive: true, force: true }); } catch { } } relay.close(); proxy.close(); process.exit(0);
