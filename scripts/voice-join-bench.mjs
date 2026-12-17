// Do clique em "Entrar" ao primeiro som de quem já está na sala (benchmark, não é teste da suíte).
// O servidor de teste fica atrás de um atraso de rede de propósito (RTT=50 ms por padrão, só no site/WebSocket; a mídia UDP
// vai direto), para cada ida e volta aparecer. A Bia fala sem parar (som gerado na página, sem microfone de verdade); a
// Ana abre a página, espera e entra: 1ª vez (página nova) e 2ª vez (saiu e entrou de novo).
// "som" = o primeiro áudio que sai do decodificador com energia. Uso: node scripts/voice-join-bench.mjs [rodadas=5]
import puppeteer from 'puppeteer-core'; import net from 'node:net'; import fs from 'node:fs'; import path from 'node:path';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', RUNS = +(process.argv[2] || 5), RTT = +(process.env.RTT || 50), PORT = +(process.env.PORTA || 3477); // ARGS: opções a mais para o navegador
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const DIRECT = await ownServer('voicejoin' + PORT, PORT, 38000 + PORT, { ...(process.env.IPS ? { RTC_IPS: process.env.IPS } : {}), ...(process.env.ANUNCIA ? { RTC_ANNOUNCED_IP: process.env.ANUNCIA } : {}) });
const lag = (from, to) => from.on('data', (b) => setTimeout(() => { if (!to.destroyed) to.write(b); }, RTT / 2)).on('close', () => setTimeout(() => to.destroy(), RTT / 2)).on('error', () => { });
const proxy = net.createServer((c) => { c.setNoDelay(true); const s = net.connect(PORT, 'localhost'); s.setNoDelay(true); lag(c, s); lag(s, c); }).listen(PORT + 1, '127.0.0.1');
const BASE = `http://localhost:${PORT + 1}`;
const api = (tok, m, p, b) => fetch(DIRECT + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); return { tok: r.token, id: (await api(r.token, 'PATCH', '/me', {})).id }; };
const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox', ...(process.env.ARGS || '').split(' ').filter(Boolean)];
// POLITICA: o que o navegador usa de placas de rede (default_public_interface_only = uma saída só, o sistema escolhe a placa)
const dir = path.resolve('.testdata-voicejoin' + PORT + '-chrome'); fs.rmSync(dir, { recursive: true, force: true });
if (process.env.POLITICA) { fs.mkdirSync(dir + '/Default', { recursive: true }); fs.writeFileSync(dir + '/Default/Preferences', JSON.stringify({ webrtc: { ip_handling_policy: process.env.POLITICA } })); }
const br = await puppeteer.launch({ executablePath: EXE, headless: 'new', args, userDataDir: dir });
const keep = {}; // o que o aparelho guarda de uma visita para a outra (entrada rápida)
const rows = { '1ª': [], '2ª': [] };
try {
  const a = await reg('ana'), b = await reg('bia'), g = await api(a.tok, 'POST', '/guilds', { name: 'T' });
  await api(b.tok, 'POST', '/invites/' + (await api(a.tok, 'POST', `/guilds/${g.id}/invites`)).code);
  const vch = (await api(a.tok, 'GET', `/guilds/${g.id}/channels`)).channels.find(c => c.type === 2);
  const open = async (url, tok, speak) => { const ctx = await br.createBrowserContext(), p = await ctx.newPage(); p.on('pageerror', e => console.log('PAGEERROR', e.message));
    await p.evaluateOnNewDocument((t, speak) => { localStorage.lc_token = t; if (!speak) return void localStorage.setItem('lc_voz_usada', String(Date.now()));
      localStorage.lc_prefs = JSON.stringify({ noise: 'off', ns: 'off', gate: false, vad: false });
      navigator.mediaDevices.getUserMedia = async () => { const c = new AudioContext(), o = c.createOscillator(), o2 = c.createOscillator(), gn = c.createGain(), d = c.createMediaStreamDestination(); o.type = 'sawtooth'; o.frequency.value = 180; o2.frequency.value = 4; gn.gain.value = .3; o.connect(gn); o2.connect(gn.gain); gn.connect(d); o.start(); o2.start(); return d.stream; };
    }, tok, speak);
    for (const [k, v] of Object.entries(keep)) if (!speak) await p.evaluateOnNewDocument((k, v) => { localStorage[k] ??= v; }, k, v);
    await p.goto(url + '/#/' + g.id + '/' + vch.id); await p.waitForFunction(() => window.__lc?.S?.synced && [...document.querySelectorAll('#stage .btn')].some(x => /Entrar/.test(x.textContent)), { timeout: 60000 }); return { p, ctx }; };
  const click = (P) => P.evaluate(() => [...document.querySelectorAll('#stage .btn')].find(x => /Entrar/.test(x.textContent)).click());
  const B = await open(DIRECT, b.tok, true); await click(B.p); await B.p.waitForFunction(() => window.__lc.voice?.sfu?.producers?.mic, { timeout: 20000 }); await sleep(500);
  const enter = (P, uid) => P.evaluate((uid, process_ICE) => new Promise((done) => {
    const v = window.__lc.voice, t0 = performance.now(), at = {}, mark = (k) => { at[k] ??= Math.round(performance.now() - t0); };
    if (process_ICE && !window.__pcH) { window.__pcH = 1; const P = RTCPeerConnection.prototype; for (const k of ['setLocalDescription', 'setRemoteDescription']) { const f = P[k]; P[k] = async function (...x) { const n = k.slice(3, 4); v.__m(n + '(' + (this.__n ||= ++window.__pcH) + ')'); if (!this.__l) { this.__l = 1; const id = this.__n; this.addEventListener('iceconnectionstatechange', () => v.__m('ice ' + id + ' ' + this.iceConnectionState)); this.addEventListener('icecandidate', (e) => v.__m('cand ' + id + ' ' + (e.candidate ? e.candidate.type : 'fim'))); const w = setInterval(() => { const t = this.getReceivers()[0]?.transport || this.getSenders()[0]?.transport; if (t) { clearInterval(w); t.addEventListener('statechange', () => v.__m('dtls ' + id + ' ' + t.state)); } }, 1); } const r = await f.apply(this, x); v.__m(n + ' ok(' + this.__n + ')'); return r; }; } }
    if (!v.__h) { v.__h = true; const j = v.onJoined, s = v.send; v.onJoined = function (d) { v.__m('servidor'); return j.call(this, d); }; v.send = function (t, d) { if (t === 'SFU') v.__m('→' + d.op); return s.call(this, t, d); }; }
    v.__m = mark; const timer = setInterval(async () => {
      if (v.sfu?.recv?.connectionState === 'connected') mark('conectou'); if (v.sfu?.producers?.mic) mark('microfone no ar');
      const e = [...(v.sfu?.consumers?.values() || [])].find(x => x.uid === uid && x.source === 'mic'); if (e?.c.rtpReceiver) { const st = [...(await e.c.rtpReceiver.getStats()).values()].find(x => x.type === 'inbound-rtp'); if (st?.packetsReceived) { if (!at['1º pacote']) { const all = [...(await v.sfu.recv.getStats()).values()], by = (id) => all.find(x => x.id === id); at.caminho = all.filter(x => x.type === 'candidate-pair').map(x => [by(x.localCandidateId)?.candidateType, by(x.localCandidateId)?.address, by(x.remoteCandidateId)?.protocol, by(x.remoteCandidateId)?.address, x.state, x.nominated ? 'nom' : '', 'env ' + x.requestsSent + ' resp ' + x.responsesReceived, 'rtt ' + x.currentRoundTripTime].join(' ')).join(' / '); } mark('1º pacote'); } if (st?.totalAudioEnergy > 1e-6) { mark('som'); } }
      if (at.som && at['microfone no ar'] || performance.now() - t0 > 15000) { clearInterval(timer); done(at); } }, 8);
    [...document.querySelectorAll('#stage .btn')].find(x => /Entrar/.test(x.textContent)).click();
  }), uid, !!process.env.ICE);
  for (let i = 0; i < RUNS; i++) {
    const A = await open(BASE, a.tok); await sleep(+(process.env.WAIT || 6000));
    for (const k of ['1ª', '2ª']) { const r = await enter(A.p, b.id); rows[k].push(r); if (process.env.V || i === 0) console.log(k, JSON.stringify(r)); await sleep(1700); await A.p.evaluate(() => window.__lc.voice.leave()); await A.p.waitForFunction(() => [...document.querySelectorAll('#stage .btn')].some(x => /Entrar/.test(x.textContent)), { timeout: 10000 }); await sleep(1200); }
    Object.assign(keep, await A.p.evaluate(() => Object.fromEntries(['lc_voz_caps', 'lc_voz_caminho'].filter(k => localStorage[k]).map(k => [k, localStorage[k]])))); await A.ctx.close();
  }
} catch (e) { console.log('erro', e.message); }
await br.close(); proxy.close(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { }
const med = (l) => { const s = l.filter(Number.isFinite).sort((x, y) => x - y); return s[s.length >> 1]; };
for (const [k, l] of Object.entries(rows)) console.log(`${k} vez (${l.length} rodadas, rede ${RTT} ms), mediana em ms: ` + ['servidor', '→transport', '→consume', '→connect', 'conectou', '1º pacote', 'som', 'microfone no ar'].map(m => `${m} ${med(l.map(r => r[m]))}`).join(' | ') + ` | som: ${Math.min(...l.map(r => r.som || 1e9))}–${Math.max(...l.map(r => r.som || 0))}`);
process.exit(0);
