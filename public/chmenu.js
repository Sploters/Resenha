// Menus e configurações de canal: criar, duplicar, sincronizar permissões e editar.
import { openMyMessages } from './mymessages.js';
import { lazy } from './lazy.js';
import { h, icon, publicOrigin, iconsReady, loadIcons } from './util.js';
import { S, tryApi, can, canInvite, PERM, toast, modal, confirmBox, promptBox, menu, channelMuted, serverMuted, setChannelUnmuted, savePrefs, MUTE_TIMES, muteValue, CH, CH_LABELS, CH_KINDS, isChatCh } from './state.js';
import { chName } from './chnames.js';
import { ack } from './unread.js';
import { go } from './nav.js';
import { inviteModal } from './rail.js';
import { renderSide, moveChannelsTo } from './side.js';
import { isFav, toggleFav, favGroupMenuItem } from './favs.js';
import { joinVoice } from './userbar.js';
import { roomSettingsFields, roomTeamItems } from './voicerooms.js';
import { playInviteModal } from './callinvite.js';
import { openInNewTab, tabsOn } from './plugins.js';
import { roomWatchItem } from './voicewatch.js';
import { SLOW_STEPS, slowLabel } from './slowmode.js';
import { toggle } from './ui.js';
const importerMod = lazy('importer', () => import('./importer.js')); // carregado só quando usado (lazy.js)
// "até 18:30" / "até amanhã 08:00" / "até você reativar" (canal ou servidor silenciado)
export const muteHint = (v) => v === true ? 'Até você reativar' : typeof v === 'number' ? 'Silenciado até ' + (new Date(v).toDateString() === new Date().toDateString() ? '' : 'amanhã ') + new Date(v).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null;
// Categoria como pasta: cor, ícone (emoji) e quais canais ficam dentro dela. Devolve { el, patch(), applyKids(catId) }:
// patch() vai junto no POST/PATCH da categoria; applyKids move para dentro/fora os canais marcados/desmarcados.
const FOLDER_COLORS = ['', '#5865f2', '#3ba55d', '#faa61a', '#ed4245', '#eb459e', '#9b59b6', '#1abc9c', '#e67e22', '#95a5a6'];
const FOLDER_EMOJIS = ['📁', '💬', '🎮', '🎵', '📢', '🎲', '🏆', '🎬', '📚', '🛠️', '🔒', '⭐', '🔥', '🎨', '💼', '🌙'];
function folderFields(g, c) {
  let color = c?.color || '', emoji = c?.emoji || '';
  const sw = h('div.cf-sw'), em = h('div.cf-em'), prev = h('div.cf-prev');
  const custom = h('input.cf-cc', { type: 'color', value: color || '#5865f2', title: 'Outra cor', 'aria-label': 'Escolher outra cor', oninput: () => { color = custom.value; draw(); } });
  const emIn = h('input.cf-ei', { value: FOLDER_EMOJIS.includes(emoji) ? '' : emoji, maxLength: 16, placeholder: 'ou cole um emoji', 'aria-label': 'Emoji da categoria', oninput: () => { emoji = emIn.value.trim(); draw(); } });
  const draw = () => {
    sw.replaceChildren(...FOLDER_COLORS.map(k => h('button.cf-c' + (k === color ? '.on' : '') + (k ? '' : '.none'), { type: 'button', title: k ? k : 'Sem cor', 'aria-label': k ? 'Cor ' + k : 'Sem cor', 'aria-pressed': String(k === color), style: k ? { background: k } : null, onclick: () => { color = k; draw(); } }, k ? '' : icon('x', 14))), custom);
    em.replaceChildren(h('button.cf-i' + (!emoji ? '.on' : ''), { type: 'button', title: 'Sem ícone', 'aria-pressed': String(!emoji), onclick: () => { emoji = ''; emIn.value = ''; draw(); } }, icon('x', 14)),
      ...FOLDER_EMOJIS.map(k => h('button.cf-i' + (k === emoji ? '.on' : ''), { type: 'button', 'aria-label': 'Ícone ' + k, 'aria-pressed': String(k === emoji), onclick: () => { emoji = k; emIn.value = ''; draw(); } }, k)), emIn);
    prev.replaceChildren(h('div.catblk' + (color ? '.tinted' : ''), { style: color ? { '--cat-c': color } : null }, h('div.cat', h('span.cat-l', icon('chevdown', 12), emoji && h('span.cat-e', emoji), h('span.cat-t', name?.value || c?.name || 'Nova categoria'))),
      h('div.ch.cf-fake', h('span.chic', icon('hash', 20)), h('span.name', 'canal-de-exemplo'))));
  };
  // canais do servidor (menos categorias e posts de fórum); marcados = dentro desta categoria
  const chans = g.channels.filter(x => x.type !== 4 && x.type !== 11);
  const inside = new Set(c ? chans.filter(x => x.parent_id === c.id).map(x => x.id) : []), want = new Set(inside);
  const catName = (id) => g.channels.find(x => x.id === id && x.type === 4)?.name;
  const list = chans.length > 0 && h('div.cf-list', chans.map(x => h('div.cf-row', { onclick: (e) => { const cb = e.currentTarget.querySelector('input'); if (e.target !== cb) cb.checked = !cb.checked; cb.checked ? want.add(x.id) : want.delete(x.id); } }, h('input', { type: 'checkbox', checked: want.has(x.id), 'aria-label': chName(x) }),
    h('div.cf-ic', icon(CH_KINDS[x.type]?.[0] || 'hash', 16)), h('div.cf-n', chName(x)), x.parent_id && x.parent_id !== c?.id && catName(x.parent_id) && h('div.cf-w', 'em ' + catName(x.parent_id)))));
  let name = null; // o campo de nome do modal, para a prévia acompanhar
  const el = h('div', h('div.f', h('span', 'Cor'), sw), h('div.f', h('span', 'Ícone'), em), h('div.f', h('span', 'Como fica'), prev),
    list && h('div.f', h('span', 'Canais nesta categoria'), h('small.mut', { style: { display: 'block', marginBottom: '6px' } }, 'Marque os canais que entram nela. Também dá para arrastar canais na barra lateral.'), list));
  draw();
  return {
    el, bindName: (inp) => { name = inp; inp.addEventListener('input', draw); draw(); },
    patch: () => ({ color, emoji }),
    applyKids: async (catId) => {
      const moves = chans.filter(x => want.has(x.id) !== inside.has(x.id)); if (!moves.length) return true;
      return moveChannelsTo(g, catId, moves.filter(x => want.has(x.id)).map(x => x.id), moves.filter(x => !want.has(x.id)).map(x => x.id));
    },
  };
}
export function channelModal(g, type, parent) {
  const name = h('input', { placeholder: type === 2 ? 'Sala de voz' : type === 4 ? 'Nova categoria' : type === 15 ? 'ideias-e-discussões' : 'novo-canal', maxLength: 100 });
  if (type === 4) {
    const ff = folderFields(g, null); ff.bindName(name);
    modal('Criar categoria', 'Agrupe canais numa pasta com cor e ícone', h('div', h('label.f', 'Nome', name), ff.el),
      [{ label: 'Cancelar', cls: 'link' }, { label: 'Criar', fn: async () => { const r = await tryApi('POST', `/guilds/${g.id}/channels`, { name: name.value, type: 4, ...ff.patch() }); if (!r) return false; await ff.applyKids(r.id); } }]);
    return;
  }
  let t = type;
  // tipos de canal em cartões (ideia "Kinds of Channels", Stoat #1027)
  const KINDS = [[0, 'Texto', 'Conversa normal: mensagens, fotos, GIFs e enquetes'], [2, 'Voz', 'Chamada de voz e vídeo, com transmissão de tela'],
    [5, 'Anúncios', 'Só a moderação escreve; todos leem e reagem. Libere um cargo nas permissões do canal'],
    [15, 'Fórum', 'Posts com título, tags, votos e comentários'], [16, 'Galeria', 'Cada post é uma foto ou vídeo; abre em grade'],
    [17, 'Documento', 'Uma página para regras, guias e listas de tarefas, editada pela moderação']];
  const PH = { 2: 'Sala de voz', 5: 'anúncios', 15: 'ideias-e-discussões', 16: 'fotos-e-vídeos', 17: 'regras' };
  const typeSel = type === 4 ? null : h('div.chkinds', { role: 'radiogroup' });
  const drawKinds = () => typeSel?.replaceChildren(...KINDS.map(([k, l, d]) => h('button.chkind' + (t === k ? '.on' : ''), { type: 'button', role: 'radio', 'aria-checked': String(t === k),
    onclick: () => { t = k; name.placeholder = PH[k] || 'novo-canal'; drawKinds(); } }, h('span.ck-ic', icon(CH_KINDS[k][0], 22)), h('span.ck-t', h('b', l), h('small', d)))));
  drawKinds();
  modal(type === 4 ? 'Criar categoria' : 'Criar canal', '', h('div', typeSel && h('div.f', h('span', 'Tipo de canal'), typeSel), h('label.f', 'Nome', name)),
    [{ label: 'Cancelar', cls: 'link' }, { label: 'Criar', fn: async () => { const r = await tryApi('POST', `/guilds/${g.id}/channels`, { name: name.value, type: t, parent_id: parent }); if (!r) return false; if (t !== 4) setTimeout(() => go(g.id, r.id), 100); } }]);
}
// Menu do canal (clique direito, toque longo): ícone à esquerda em cada item, como o da conversa direta e o da mensagem.
// Marcar Como Lido | Favoritos, Convidar Pessoas (com o link do canal), Silenciar | Editar, Duplicar, Apagar Minhas
// Mensagens, Importar do Discord | Excluir Canal (rosa). Os de administração somem para quem não pode, e a divisória vazia
// some junto. Saíram daqui: entrar na voz, chamar pra jogar, faltam pessoas, assistir junto, times, nova aba, grupo de
// favoritos, transformar em anúncios e copiar ID. A categoria tem o menu de antes (categoryMenu)
let chAsk = 0;
export function channelMenu(e, g, c) {
  if (c.type === 4) return categoryMenu(e, g, c);
  // desenhos ainda chegando (logo depois de abrir o app): espera por eles, como no menu da mensagem. Rede parada: abre assim mesmo
  const ask = ++chAsk, wait = !iconsReady() && loadIcons(); if (!wait) return openChannelMenu(e, g, c);
  e.preventDefault(); Promise.race([wait, new Promise(ok => setTimeout(ok, 1500))]).then(() => { if (ask === chAsk) openChannelMenu(e, g, c); });
}
export const channelLink = (g, c) => `${publicOrigin().replace(/\/+$/, '')}/#/${g.id}/${c.id}`;
function openChannelMenu(e, g, c) {
  const admin = can(g.id, PERM.MANAGE_CHANNELS), nm = c.type === 2 ? c.name : '#' + chName(c), ic = 'dmsilenciar';
  const copyLink = () => { navigator.clipboard?.writeText(channelLink(g, c)); toast('Link do canal copiado: quem já está no servidor abre direto nele'); };
  // servidor silenciado: o canal pode voltar a avisar sem tirar o silêncio do resto (e depois voltar a seguir o servidor)
  const mute = serverMuted(g.id) && !channelMuted(c.id)
    ? (S.prefs.notifyCfg?.chUnmute?.[c.id]
      ? { label: 'Silenciar Canal', hint: 'Volta a seguir o servidor silenciado', icon: ic, fn: () => { setChannelUnmuted(c.id, false); renderSide(); toast(`${nm} voltou a seguir o servidor silenciado`); } }
      : { label: 'Reativar Canal', hint: 'O servidor continua silenciado', icon: ic, fn: () => { setChannelUnmuted(c.id, true); renderSide(); toast(`${nm} reativado: o resto do servidor continua silenciado`); } })
    : channelMuted(c.id)
      ? { label: 'Reativar Canal', hint: muteHint(S.prefs.notifyCfg?.channels?.[c.id]), icon: ic, fn: () => { delete S.prefs.notifyCfg.channels[c.id]; savePrefs(); renderSide(); } }
      : { label: 'Silenciar Canal', icon: ic, sub: MUTE_TIMES.map(([m, l]) => ({ label: l, fn: () => { ((S.prefs.notifyCfg ||= {}).channels ||= {})[c.id] = muteValue(m); savePrefs(); renderSide(); } })) };
  const groups = [
    [{ label: 'Marcar Como Lido', icon: 'dmlido', disabled: !S.unread[c.id], fn: () => ack(c.id, true) }],
    [{ label: isFav(c.id) ? 'Remover dos Favoritos' : 'Adicionar aos Favoritos', icon: 'favorito', fn: () => toggleFav(c) },
      // um item só para convidar e para o link do canal: quem pode convidar abre o convite (com o link do canal embaixo);
      // quem não pode copia o link do canal, como o "Copiar link do canal" de antes
      { label: 'Convidar Pessoas', icon: 'chconvidar', fn: () => (canInvite(g) ? inviteModal(g, c) : copyLink()) },
      mute],
    [admin && { label: 'Editar Canal', icon: 'msgeditar', fn: () => channelSettings(g, c) },
      admin && { label: 'Duplicar Canal', icon: 'chduplicar', fn: () => duplicateChannel(g, c) },
      isChatCh(c) && { label: 'Apagar Minhas Mensagens', icon: 'msgapagar', fn: () => openMyMessages({ places: [c.id], title: nm }) },
      isChatCh(c) && admin && { label: 'Importar do Discord', icon: 'chimportar', fn: () => importerMod.call('importModal', c) }],
    [admin && { label: 'Excluir Canal', icon: 'msgapagar', iconRed: true, danger: true, fn: async () => { if (await confirmBox(`Excluir ${nm}`, 'Isto não pode ser desfeito.', 'Excluir')) tryApi('DELETE', `/channels/${c.id}`); } }],
  ].map(x => x.filter(Boolean)).filter(x => x.length);
  menu(e, groups.flatMap((x, i) => (i ? ['-', ...x] : x)), { keys: true, label: 'Ações do canal' });
}
function categoryMenu(e, g, c) {
  menu(e, [
    c.type === 2 && { label: 'Entrar no canal de voz', fn: () => { go(g.id, c.id); joinVoice(c.id); } },
    c.type === 2 && { label: 'Chamar pra jogar', fn: () => playInviteModal(c.id) },
    c.type === 2 && { label: 'Faltam pessoas', hint: 'Publica um anúncio em Procurar jogadores', fn: () => import('./lfg.js').then(m => m.quickPost(c.id)) }, // I15: anúncio em dois toques
    c.type === 2 && roomWatchItem(c),
    ...roomTeamItems(c), // Separar por times (só para quem está na sala; public/voicerooms.js)
    c.type !== 4 && c.type !== 2 && tabsOn() && { label: 'Abrir em nova aba', fn: () => openInNewTab(g.id, c.id) },
    c.type !== 4 && { label: isFav(c.id) ? 'Remover dos favoritos' : 'Adicionar aos favoritos', fn: () => toggleFav(c) },
    c.type !== 4 && { label: 'Copiar link do canal', fn: () => { navigator.clipboard?.writeText(`${publicOrigin().replace(/\/+$/, '')}/#/${g.id}/${c.id}`); toast('Link do canal copiado: quem abrir vai direto para ele'); } },
    c.type !== 4 && isFav(c.id) && favGroupMenuItem(c.id),
    S.unread[c.id] && { label: 'Marcar como lido', fn: () => ack(c.id, true) },
    // servidor silenciado: o canal (ou a categoria inteira) pode voltar a avisar sem tirar o silêncio do resto
    serverMuted(g.id) && !channelMuted(c.id) ? (S.prefs.notifyCfg?.chUnmute?.[c.id]
      ? { label: c.type === 4 ? 'Silenciar a categoria de novo' : 'Silenciar de novo (seguir o servidor)', fn: () => { setChannelUnmuted(c.id, false); renderSide(); toast(c.type === 4 ? 'A categoria voltou a seguir o servidor silenciado' : `#${chName(c)} voltou a seguir o servidor silenciado`); } }
      : { label: c.type === 4 ? 'Reativar esta categoria' : 'Reativar este canal', hint: 'O servidor continua silenciado', fn: () => { setChannelUnmuted(c.id, true); renderSide(); toast(c.type === 4 ? 'Categoria reativada: o resto do servidor continua silenciado' : `#${chName(c)} reativado: o resto do servidor continua silenciado`); } })
      : c.type !== 4 && (channelMuted(c.id)
        ? { label: 'Reativar canal', hint: muteHint(S.prefs.notifyCfg?.channels?.[c.id]), fn: () => { delete S.prefs.notifyCfg.channels[c.id]; savePrefs(); renderSide(); } }
        : { label: 'Silenciar canal', sub: MUTE_TIMES.map(([m, l]) => ({ label: l, fn: () => { ((S.prefs.notifyCfg ||= {}).channels ||= {})[c.id] = muteValue(m); savePrefs(); renderSide(); } })) }),
    can(g.id, PERM.MANAGE_CHANNELS) && { label: c.type === 4 ? 'Editar categoria' : 'Editar canal', hint: c.type === 4 ? 'Nome, cor, ícone, canais' + (can(g.id, PERM.MANAGE_ROLES) ? ' e permissões' : '') : can(g.id, PERM.MANAGE_ROLES) ? 'Nome, descrição e permissões' : null, fn: () => channelSettings(g, c) },
    can(g.id, PERM.MANAGE_CHANNELS) && (c.type === 0 || c.type === 5) && { label: c.type === 0 ? 'Transformar em canal de anúncios' : 'Transformar em canal de texto', hint: c.type === 0 ? 'Só a moderação escreve' : 'Todos voltam a escrever', fn: () => convertChannel(c) },
    can(g.id, PERM.MANAGE_CHANNELS) && c.type !== 4 && { label: 'Duplicar canal', hint: 'Mesma categoria, tópico e permissões', fn: () => duplicateChannel(g, c) },
    can(g.id, PERM.MANAGE_CHANNELS) && can(g.id, PERM.MANAGE_ROLES) && c.type === 4 && g.channels.some(k => k.parent_id === c.id && k.perm_sync === 0) && { label: 'Sincronizar canais com a categoria', hint: 'Os canais com permissões próprias voltam a seguir a categoria', fn: () => syncChildren(g, c) },
    canInvite(g) && { label: 'Convidar pessoas', fn: () => inviteModal(g) },
    isChatCh(c) && { label: 'Apagar minhas mensagens aqui…', fn: () => openMyMessages({ places: [c.id], title: '#' + chName(c) }) },
    isChatCh(c) && can(g.id, PERM.MANAGE_CHANNELS) && { label: 'Importar conversa do Discord…', fn: () => importerMod.call('importModal', c) },
    S.prefs.devMode && { label: 'Copiar ID do canal', fn: () => navigator.clipboard?.writeText(c.id) },
    can(g.id, PERM.MANAGE_CHANNELS) && '-',
    can(g.id, PERM.MANAGE_CHANNELS) && { label: c.type === 4 ? 'Excluir categoria' : 'Excluir canal', hint: c.type === 4 ? 'Os canais dela ficam sem categoria' : null, danger: true, fn: async () => { if (await confirmBox(`Excluir ${c.name}`, 'Isto não pode ser desfeito.', 'Excluir')) tryApi('DELETE', `/channels/${c.id}`); } },
  ]);
}
// texto <-> anúncios (o servidor só aceita entre esses dois): as mensagens ficam; muda quem escreve por padrão
async function convertChannel(c) {
  const toAnn = c.type === 0, nm = '#' + chName(c);
  const ok = await confirmBox(toAnn ? `Transformar ${nm} em anúncios` : `Transformar ${nm} em canal de texto`,
    toAnn ? 'Só quem gerencia mensagens vai poder escrever e anexar aqui; os outros leem e reagem. As mensagens que já estão no canal ficam. Para liberar um cargo, use as permissões do canal. Dá para desfazer pelo mesmo menu.'
      : 'Todos os membros voltam a poder escrever aqui (se as permissões do canal deixarem). As mensagens ficam.', toAnn ? 'Transformar em anúncios' : 'Transformar em texto');
  if (ok && await tryApi('PATCH', `/channels/${c.id}`, { type: toAnn ? 5 : 0 })) toast(toAnn ? `${nm} agora é um canal de anúncios` : `${nm} agora é um canal de texto`);
}
async function duplicateChannel(g, c) {
  const n = await promptBox(`Duplicar ${c.type === 2 ? c.name : '#' + chName(c)}`, 'Nome do canal novo', c.name, 'Duplicar'); if (n == null) return;
  const r = await tryApi('POST', `/channels/${c.id}/duplicate`, { name: n || c.name });
  if (r?.id) { toast('Canal duplicado'); if (c.type !== 2) setTimeout(() => go(g.id, r.id), 100); }
}
async function syncChildren(g, cat) {
  const n = g.channels.filter(k => k.parent_id === cat.id && k.perm_sync === 0).length;
  if (!await confirmBox('Sincronizar canais', `${n === 1 ? '1 canal tem' : n + ' canais têm'} permissões próprias em ${cat.name}. Eles voltam a seguir as permissões da categoria (as próprias são apagadas).`, 'Sincronizar')) return;
  const r = await tryApi('POST', `/channels/${cat.id}/sync-children`); if (r) toast(r.synced === 1 ? '1 canal sincronizado' : `${r.synced} canais sincronizados`);
}
// Configurações do canal ou da categoria: nome, tópico/descrição, categoria e permissões por cargo (permitir / seguir / negar).
// Canal sincronizado mostra (e edita) as permissões da categoria; mudar algo aqui tira a sincronia e o canal passa a ter as próprias.
export function channelSettings(g, c) {
  const cat = c.type === 4, name = h('input', { value: c.name, maxLength: 100 }), topic = h('textarea', { value: c.topic || '', maxLength: 1024, rows: 2, placeholder: cat ? 'Para que serve esta categoria (aparece ao passar o mouse)' : 'Sobre o que é este canal' });
  const cats = g.channels.filter(x => x.type === 4);
  const parentSel = !cat && c.type !== 11 && h('select', h('option', { value: '' }, 'Sem categoria'), cats.map(x => h('option', { value: x.id, selected: x.id === c.parent_id }, x.name)));
  const manageRoles = can(g.id, PERM.MANAGE_ROLES);
  const parentCat = () => g.channels.find(x => x.id === (parentSel ? parentSel.value || null : c.parent_id) && x.type === 4);
  let synced = !cat && !!c.parent_id && c.perm_sync !== 0, dirty = false, wantSync = false;
  const load = (id) => new Map((g.channel_perms?.[id] || []).map(o => [o.target, { allow: o.allow, deny: o.deny }]));
  let ows = load(synced ? c.parent_id : c.id), target = 'everyone';
  const VOICE_BITS = CH.CONNECT | CH.SPEAK | CH.VIDEO; // só fazem sentido em sala de voz (e na categoria, que pode ter salas)
  const bits = CH_LABELS.filter(([b]) => cat || c.type === 2 || !(b & VOICE_BITS));
  const targets = () => [{ id: 'everyone', name: '@everyone', color: '' }, ...g.roles.filter(r => r.name !== '@everyone').map(r => ({ id: r.id, name: r.name, color: r.color }))];
  const permBox = h('div.chp');
  const draw = () => {
    const pc = parentCat();
    const syncLine = !cat && (pc ? h('div.chp-sync' + (synced ? '.on' : ''), icon(synced ? 'link' : 'warn', 16),
        h('span', synced ? `Sincronizado com a categoria ${pc.name}. Mudar algo aqui dá a este canal permissões próprias (a categoria não muda).` : `Permissões próprias: não segue a categoria ${pc.name}.`),
        !synced && h('button.btn.grey.sm', { type: 'button', onclick: () => { synced = true; wantSync = true; dirty = false; ows = load(pc.id); draw(); } }, 'Sincronizar agora'))
      : h('div.chp-sync', icon('info', 16), h('span', 'Sem categoria: as permissões valem só para este canal.')));
    const o = ows.get(target) || { allow: 0, deny: 0 };
    const set = (bit, v) => { // v: 1 permitir, 0 seguir, -1 negar
      const n = { allow: o.allow & ~bit, deny: o.deny & ~bit }; if (v > 0) n.allow |= bit; if (v < 0) n.deny |= bit;
      if (synced) { synced = false; wantSync = false; } // editar um sincronizado: copia o da categoria e passa a ter o próprio
      ows.set(target, n); dirty = true; draw();
    };
    const tri = (bit) => { const v = o.allow & bit ? 1 : o.deny & bit ? -1 : 0;
      return h('div.chp-tri', [[-1, 'x', 'Negar'], [0, 'slash', target === 'everyone' ? 'Padrão (liberado)' : 'Seguir (@everyone e outros cargos)'], [1, 'check', 'Permitir']].map(([k, ic, t]) =>
        h('button.chp-b' + (v === k ? '.sel.v' + (k + 1) : ''), { type: 'button', title: t, 'aria-label': t, 'aria-pressed': String(v === k), onclick: () => set(bit, k) }, ic === 'slash' ? '/' : icon(ic, 14)))); };
    permBox.replaceChildren(syncLine || '',
      h('div.chp-grid',
        h('div.chp-roles', targets().map(t => { const has = ows.get(t.id), mark = has && (has.allow || has.deny);
          return h('button.chp-role' + (t.id === target ? '.sel' : ''), { type: 'button', onclick: () => { target = t.id; draw(); } }, h('i.dot', { style: { background: t.color && t.color !== '#99aab5' ? t.color : 'var(--text-muted)' } }), h('span', t.name), mark && h('small', '•')); })),
        h('div.chp-perms', h('div.chp-h', 'Permissões de ', h('b', targets().find(t => t.id === target)?.name || '')),
          bits.map(([bit, label, hint]) => h('div.chp-row', h('div', h('b', label), h('small', hint)), tri(bit))),
          h('small.mut', 'Dono, administradores e quem gerencia canais nunca são barrados. O permitir de um cargo vence o negar de outro.'))));
  };
  if (manageRoles) draw();
  const room = c.type === 2 ? roomSettingsFields(c) : null; // limite de pessoas e senha da sala
  // modo lento (public/slowmode.js, server/slowmode.js): intervalo entre mensagens de cada pessoa; quem modera não tem limite
  const slowSel = [0, 2, 5, 11, 15, 16, 17].includes(c.type) && h('select', [...new Set([...SLOW_STEPS, c.slowmode || 0])].sort((a, b) => a - b)
    .map(v => h('option', { value: String(v), selected: v === (c.slowmode || 0) }, v ? slowLabel(v) : 'Desligado')));
  const folder = cat ? folderFields(g, c) : null; // cor, ícone e canais dentro
  folder?.bindName(name);
  // texto <-> anúncios (antes no menu do canal): só a moderação escreve, e outros servidores podem seguir (public/follows.js)
  let ann = c.type === 5;
  const annRow = [0, 5].includes(c.type) && h('div.lk-opt.ann-opt', h('span', h('b', 'Canal de anúncios'), h('small', 'Só quem gerencia mensagens escreve; todos leem e reagem. Outros servidores podem seguir e receber os posts.')), toggle(ann, (v) => { ann = v; }));
  const followsEl = [0, 5].includes(c.type) && h('div.f.follows-box');
  if (followsEl) import('./follows.js').then(m => m.followsBox(followsEl, c));
  const body = h('div', h('label.f', cat ? 'Nome da categoria' : 'Nome do canal', name),
    room?.el, folder?.el,
    (cat || [0, 2, 5, 15, 16, 17].includes(c.type)) && h('label.f', cat ? 'Descrição' : 'Tópico', topic),
    annRow && h('div.f', annRow), followsEl,
    slowSel && h('label.f', 'Modo lento', slowSel, h('small.mut', { style: { display: 'block', marginTop: '4px' } }, 'Tempo que cada pessoa espera entre uma mensagem e a próxima neste canal. Quem modera não tem limite.')),
    parentSel && h('label.f', 'Categoria', parentSel),
    manageRoles && h('div.f', h('div.chp-title', 'Permissões'), cat && h('small.mut', { style: { display: 'block', marginBottom: '8px' } }, 'Valem para todos os canais sincronizados desta categoria.'), permBox));
  if (parentSel) parentSel.addEventListener('change', () => { if (synced) { const pc = parentCat(); if (pc) ows = load(pc.id); else { synced = false; ows = load(c.id); } draw(); } });
  const dlg = modal(cat ? 'Configurações da categoria' : 'Configurações do canal', c.name, body,
    [{ label: 'Excluir', cls: 'red', fn: async () => { if (await confirmBox(cat ? 'Excluir categoria' : 'Excluir canal', `Excluir ${c.name}?${cat ? ' Os canais dela ficam sem categoria.' : ''}`, 'Excluir')) await tryApi('DELETE', `/channels/${c.id}`); } }, { label: 'Cancelar', cls: 'link' },
     { label: 'Salvar', fn: async () => {
       const patch = { name: name.value, topic: topic.value, ...(room ? room.patch() : {}), ...(folder ? folder.patch() : {}) }; if (parentSel) patch.parent_id = parentSel.value || null;
       if (slowSel && +slowSel.value !== (c.slowmode || 0)) patch.slowmode = +slowSel.value;
       if (annRow && (ann ? 5 : 0) !== c.type) patch.type = ann ? 5 : 0;
       if (!await tryApi('PATCH', `/channels/${c.id}`, patch)) return false;
       if (folder && !await folder.applyKids(c.id)) return false;
       if (manageRoles && wantSync && parentCat()) { if (!await tryApi('PUT', `/channels/${c.id}/perms`, { sync: true })) return false; }
       else if (manageRoles && dirty) { if (!await tryApi('PUT', `/channels/${c.id}/perms`, { overwrites: [...ows].map(([t, v]) => ({ target: t, ...v })) })) return false; }
     } }], { width: manageRoles ? '620px' : undefined });
  dlg.el.querySelector('.modal')?.classList.add('chset');
}
