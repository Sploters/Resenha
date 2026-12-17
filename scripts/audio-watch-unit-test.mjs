// Vigia do envio de áudio (public/audiowatch.js): quando mandar o microfone/som da transmissão de novo, quando refazer a
// conexão e quando não mexer. Só a decisão, sem navegador. Uso: node scripts/audio-watch-unit-test.mjs
// tempo-ci: 1
import { newAudioWatch, audioWatchStep, AW_MAX } from '../public/audiowatch.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const live = { live: true, prod: true, paused: false }, off = { live: false, prod: false, paused: false };
const step = (w, mic, sa, srv, t) => audioWatchStep(w, { mic, screenaudio: sa }, srv, t);
let w = newAudioWatch(), t = 0;
ok(step(w, live, off, null, t) === null, 'sem resposta do servidor: não mexe');
for (let i = 0; i < 10; i++) ok(step(w, live, off, { mic: { packets: 100 + i * 50, paused: false } }, t += 5000) === null, 'pacotes chegando: nada a fazer ' + i);
// o microfone sumiu no servidor (caso real): 1ª leitura espera (pode estar nascendo), 2ª manda de novo
ok(step(w, live, off, {}, t += 5000) === null, 'produtor sumiu no servidor: 1ª leitura espera');
ok(JSON.stringify(step(w, live, off, {}, t += 5000)) === '{"act":"produce","src":"mic"}', 'produtor sumiu no servidor: 2ª leitura manda de novo');
// sumiu deste lado (fechado) com o servidor ainda com ele
w = newAudioWatch();
step(w, { ...live, prod: false }, off, { mic: { packets: 5 } }, t += 5000);
ok(step(w, { ...live, prod: false }, off, { mic: { packets: 5 } }, t += 5000)?.act === 'produce', 'produtor fechado aqui: manda de novo');
// some numa leitura e volta na seguinte: não faz nada
w = newAudioWatch();
step(w, live, live, { mic: { packets: 1 } }, t += 5000);
ok(step(w, live, live, { mic: { packets: 60 }, screenaudio: { packets: 10 } }, t += 5000) === null, 'som da transmissão nascendo (1 leitura sem ele): espera');
// transmissão nova sem som: o produtor do som não chega ao servidor
w = newAudioWatch();
step(w, live, live, { mic: { packets: 10 } }, t += 5000);
ok(JSON.stringify(step(w, live, live, { mic: { packets: 70 } }, t += 5000)) === '{"act":"produce","src":"screenaudio"}', 'som da transmissão ausente no servidor: manda de novo');
// pacotes parados: 3 leituras depois da base -> refaz a conexão
w = newAudioWatch();
const srv = { mic: { packets: 500 }, screenaudio: { packets: 900 } };
step(w, live, live, srv, t += 5000);
ok(step(w, live, live, { mic: { packets: 550 }, screenaudio: { packets: 900 } }, t += 5000) === null, 'som da transmissão parado 1x: espera');
ok(step(w, live, live, { mic: { packets: 600 }, screenaudio: { packets: 900 } }, t += 5000) === null, 'parado 2x: espera');
ok(JSON.stringify(step(w, live, live, { mic: { packets: 650 }, screenaudio: { packets: 900 } }, t += 5000)) === '{"act":"reconnect","src":"screenaudio"}', 'parado 3x: refaz a conexão');
// parou e recomeçou a transmissão entre duas leituras: o produtor novo conta do zero, e menos pacotes que o velho não é som parado
w = newAudioWatch();
step(w, live, live, { mic: { packets: 2000 }, screenaudio: { packets: 2000 } }, t += 5000);
for (let i = 0; i < 6; i++) ok(step(w, live, live, { mic: { packets: 2250 + i * 250 }, screenaudio: { packets: 100 + i * 250 } }, t += 5000) === null, 'transmissão recomeçada: produtor novo com pacotes chegando, não mexe ' + i);
// ...mas o novo que não manda nada continua sendo consertado
w = newAudioWatch(); let got = null;
step(w, live, live, { mic: { packets: 1 }, screenaudio: { packets: 2000 } }, t += 5000);
for (let i = 0; i < 4; i++) got ||= step(w, live, live, { mic: { packets: 100 + i * 250 }, screenaudio: { packets: 0 } }, t += 5000);
ok(got?.act === 'reconnect' && got.src === 'screenaudio', 'transmissão recomeçada sem nenhum pacote: refaz a conexão', got);
// pausado (moderação) ou sem trilha ao vivo (mudo pela pessoa não pausa; sem microfone): não mexe
w = newAudioWatch();
for (let i = 0; i < 6; i++) ok(step(w, { ...live, paused: true }, off, { mic: { packets: 3, paused: true } }, t += 5000) === null, 'microfone pausado de propósito: não mexe ' + i);
w = newAudioWatch();
for (let i = 0; i < 4; i++) ok(step(w, off, off, {}, t += 5000) === null, 'nada ao vivo para mandar: não mexe ' + i);
// limite: no máximo ${AW_MAX} consertos em 5 min
w = newAudioWatch(); let n = 0;
for (let i = 0; i < 40; i++) if (step(w, live, off, {}, t += 5000)) n++;
ok(n === AW_MAX, 'no máximo AW_MAX consertos em 5 min', n);
let m = 0; for (let i = 0; i < 70; i++) if (step(w, live, off, {}, t += 5000)) m++;
ok(m >= 1, 'passados 5 min volta a consertar', m);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo');
process.exit(fails ? 1 : 0);
