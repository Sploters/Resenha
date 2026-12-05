// "Chamar no WhatsApp" na sala de voz (public/mainview.js): abre o WhatsApp (wa.me) com uma mensagem pronta e o link de
// convite do servidor. É o mesmo convite de "Convidar pessoas" (o servidor reaproveita o último que a pessoa criou), então
// não dá mais acesso do que ele já dá; só ganha ?sala=<id>: depois de entrar no servidor (ou se já é membro), o app abre
// aquela sala, se a pessoa pode vê-la (public/rail.js, joinInvite). Quem não tem conta cria uma pelo link; convidado sem
// conta não entra. Só aparece para quem pode convidar para o servidor.
import { publicOrigin } from './util.js';
import { tryApi, guild, canInvite, toast, desktop } from './state.js';
import { chName } from './chnames.js';

export const roomInviteLink = (origin, code, cid) => `${origin}/invite/${encodeURIComponent(code)}?sala=${encodeURIComponent(cid)}`;
export const waText = (room, server, link) => `Bora pra call na sala "${room}" (${server}) no Resenha? Entra por aqui: ${link}`;
export const waUrl = (text) => 'https://wa.me/?text=' + encodeURIComponent(text);
export const canCallOnWhatsApp = (ch) => ch?.type === 2 && !!ch.guild_id && canInvite(guild(ch.guild_id));

export async function callOnWhatsApp(ch) {
  if (!canCallOnWhatsApp(ch)) return;
  const g = guild(ch.guild_id);
  // navegador: a aba abre já no clique (aberta depois de esperar a rede, o bloqueador de janelas barra) e recebe o
  // endereço quando o convite chega. App do PC: o link vai para o navegador padrão (desktop/main.js, setWindowOpenHandler)
  const tab = desktop ? null : window.open('', '_blank');
  const r = await tryApi('POST', `/guilds/${g.id}/invites`);
  if (!r?.code) { tab?.close(); return; }
  const text = waText(chName(ch), g.name, roomInviteLink(publicOrigin(), r.code, ch.id)), url = waUrl(text);
  if (tab) { try { tab.opener = null; } catch { /* outra origem */ } tab.location.href = url; return; }
  if (desktop) { window.open(url, '_blank'); return; }
  // o navegador barrou a aba: a mensagem vai para a área de transferência, para colar no WhatsApp
  try { await navigator.clipboard.writeText(text); toast('O navegador bloqueou a janela. Mensagem copiada: cole no WhatsApp.'); }
  catch { toast('O navegador bloqueou a janela do WhatsApp. Libere as janelas deste site e tente de novo.', true); }
}
