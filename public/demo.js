// Modo demonstração (resenha.io/demo): o app inteiro com servidores, pessoas, conversas e jogos de mentira, sem conta e
// sem servidor. Para testes e prints. Os dados vêm de public/demodata.js (gerado por scripts/demo-dados.mjs com o
// servidor de verdade, então têm o formato exato) e andam no tempo para "agora" ao abrir. Nada sai daqui:
// - o armazenamento do navegador já foi trocado por memória (public/demoboot.js);
// - toda chamada à API é respondida aqui (hooks.api): leitura com os dados gravados; mandar mensagem aparece só nesta
//   tela; o resto avisa que nada é salvo;
// - sem conexão com o servidor (WebSocket) e sem chamada de voz.
import { S, hooks, toast } from './state.js';
import { h } from './util.js';
import { onEvent } from './gateway.js';

const fail = (msg, status) => Promise.reject(Object.assign(new Error(msg), { status, data: {} }));
const MSGS = /^\/channels\/(\d+)\/messages(?:\?(.*))?$/, SEND = /^\/channels\/(\d+)\/messages$/;
let noted = 0;
const QUIET = /\/(ack|seen|read|typing|view|views|settings|prefs|ux|rum|telemetry|track|presence|heartbeat|drafts?)(\/|\?|$)/;
const nothingSaved = () => { if (Date.now() - noted > 4000) { noted = Date.now(); toast('Modo demonstração: nada é salvo. Crie uma conta para usar de verdade.'); } };

// tudo o que é horário (milissegundos perto da hora da gravação) anda para perto de agora
function toNow(o, at, shift) {
  const lo = at - 120 * 864e5, hi = at + 60 * 864e5;
  const walk = (x) => {
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') { for (const k of Object.keys(x)) x[k] = walk(x[k]); return x; }
    return typeof x === 'number' && x > lo && x < hi ? x + shift : x;
  };
  return walk(o);
}

function api(D, method, path, body) {
  if (method === 'GET') {
    const m = MSGS.exec(path);
    if (m) {
      if (/(^|&)(before|after|around)=/.test(m[2] || '')) return Promise.resolve([]); // não há mensagens mais antigas
      const k = Object.keys(D.gets).find(x => x.startsWith(`/channels/${m[1]}/messages`));
      return Promise.resolve(structuredClone(k ? D.gets[k] : []));
    }
    const base = path.split('?')[0], k = path in D.gets ? path : Object.keys(D.gets).find(x => x.split('?')[0] === base);
    return k ? Promise.resolve(structuredClone(D.gets[k])) : fail('Indisponível no modo demonstração', 404);
  }
  const s = SEND.exec(path);
  if (method === 'POST' && s && body && typeof body.content === 'string' && body.content.trim()) {
    const cid = s[1], k = Object.keys(D.gets).find(x => x.startsWith(`/channels/${cid}/messages`)), list = k ? D.gets[k] : (D.gets[`/channels/${cid}/messages?limit=50`] = []);
    const tpl = Object.values(D.gets).find(v => Array.isArray(v) && v[0]?.author && v[0]?.channel_id)?.[0] || {};
    const msg = { ...structuredClone(tpl), id: String(Date.now()) + '999', channel_id: cid, author: S.me, author_id: S.me.id, content: body.content.slice(0, 4000), created_at: Date.now(), edited_at: null,
      nonce: body.nonce, reactions: [], attachments: [], embeds: [], mentions: [], reply_to: null, referenced: null, pinned: 0, type: 0 };
    const newestFirst = list.length > 1 && String(list[0].id) > String(list[list.length - 1].id);
    if (newestFirst) list.unshift(msg); else list.push(msg);
    const gid = [...S.guilds.values()].find(g => g.channels.some(c => c.id === cid))?.id || null;
    setTimeout(() => onEvent('MESSAGE_CREATE', { ...structuredClone(msg), guild_id: gid, mentions: [] }), 0);
    return Promise.resolve(structuredClone(msg));
  }
  (S.demoWrites ||= []).push(method + ' ' + path.split('?')[0]); // testes (scripts/demo-test.mjs)
  if (QUIET.test(path)) return Promise.resolve({}); // o que o app grava sozinho (lido, digitando, ajustes, telemetria): sem aviso
  nothingSaved();
  return fail('Modo demonstração: nada é salvo. Crie uma conta para usar de verdade.', 403);
}

function badge() {
  const el = h('div#demo-badge', { role: 'status' },
    h('b', 'Modo demonstração'), h('span', 'Pessoas e conversas de mentira. Nada é salvo.'),
    h('a.btn.sm', { href: '/' }, 'Criar conta'));
  document.body.append(el);
}

export async function startDemo() {
  const { default: raw } = await import('./demodata.js');
  const D = toNow(structuredClone(raw), raw.at, Date.now() - raw.at);
  S.token = 'demo'; S.demo = true;
  hooks.api = (m, p, b) => api(D, m, p, b);
  onEvent('READY', { ...D.ready, __snap: true, now: Date.now() });
  badge();
}
