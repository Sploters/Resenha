// Bilhete para abrir o WebSocket (/gateway e /voz-tunel) sem pôr a chave da sessão na URL. Antes o app abria
// /gateway?token=<chave> e /voz-tunel?token=<chave>: a chave inteira (vale meses) ia para logs de acesso, proxies e
// qualquer coisa que guarde URLs (pentest ARTEX, achados 8 e 11). Agora o app pede um bilhete com a chave no cabeçalho
// Authorization (POST /api/ws-ticket) e abre /gateway?ticket=<bilhete>. O bilhete vale WS_TICKET_MS (30 s), serve uma
// vez só e só existe na memória do servidor; quem o vê num log depois não consegue usar.
// ?token= na URL só é aceito na transição (legacyTokenUntil, abaixo) e com WS_URL_TOKEN=1, que existe para os testes
// automatizados (abrem o WebSocket direto).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const WS_TICKET_MS = Number(process.env.WS_TICKET_MS) || 30000;
const MAX = 100000; // teto de bilhetes guardados (cada um some sozinho em 30 s)

export function createWsTickets({ now = () => Date.now(), ms = WS_TICKET_MS } = {}) {
  const map = new Map(); // bilhete -> { token, exp }
  const sweep = () => { const t = now(); for (const [k, v] of map) if (v.exp <= t) map.delete(k); };
  setInterval(sweep, 60e3).unref?.();
  return {
    // bilhete novo para a chave de sessão (já conferida pelo auth da rota)
    issue(token) {
      if (map.size >= MAX) sweep();
      if (map.size >= MAX) map.delete(map.keys().next().value);
      const k = crypto.randomBytes(24).toString('base64url');
      map.set(k, { token, exp: now() + ms });
      return k;
    },
    // usa o bilhete: devolve a chave de sessão uma vez só (vencido, usado ou inventado: '')
    take(k) {
      const v = typeof k === 'string' && k ? map.get(k) : null;
      if (!v) return '';
      map.delete(k);
      return v.exp > now() ? v.token : '';
    },
  };
}

// Transição: uma página (ou o app do computador) aberta ANTES da atualização ainda roda o código antigo, que só sabe abrir
// /gateway?token=. Recusada, ela ficava em "Conexão perdida. Reconectando…" até alguém recarregar à mão: o código antigo
// só descobre a versão nova pelo próprio gateway. Por WS_TOKEN_TRANSICAO_DIAS (7; 0 desliga) contados da primeira vez que o
// servidor subiu com os bilhetes, ?token= ainda entra: a página antiga conecta, recebe a versão nova no READY e recarrega
// sozinha quando não atrapalha (public/uiupdate.js). Depois, só o bilhete. A data fica em <pasta de dados>/ws-bilhete-desde.
// Devolve até quando (ms) ?token= vale; 0 = não vale.
export function legacyTokenUntil(dataDir, { days = transitionDays(), now = Date.now() } = {}) {
  if (!(days > 0)) return 0;
  const f = path.join(dataDir, 'ws-bilhete-desde');
  let since = 0;
  try { since = Number(fs.readFileSync(f, 'utf8').trim()); } catch { }
  if (!(since > 0)) { since = now; try { fs.writeFileSync(f, String(now)); } catch { } }
  return since + days * 864e5;
}
function transitionDays() { const v = process.env.WS_TOKEN_TRANSICAO_DIAS; return v === undefined || v === '' ? 7 : Number(v); }
