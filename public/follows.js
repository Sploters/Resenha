// Seguir canal de anúncios (#143; server/follows.js): o botão "Seguir" no topo do canal de anúncios escolhe um canal de
// texto de outro servidor seu, e os posts chegam lá como cópia (sem @everyone/@here). Nos ajustes do canal que recebe,
// a lista do que ele segue, com "Deixar de seguir". Só o post publicado ("Publicar" na mensagem, #144) vai a quem segue.
import { h, icon } from './util.js';
import { S, tryApi, can, PERM, toast, modal, channelById, chCan, CH } from './state.js';
import { chName } from './chnames.js';

// servidores onde a pessoa pode receber os posts: os outros em que ela gerencia canais, com algum canal de texto
const places = (ch) => [...S.guilds.values()].filter(g => g.id !== ch.guild_id && can(g.id, PERM.MANAGE_CHANNELS) && g.channels?.some(c => c.type === 0 || c.type === 5));
export const canFollow = (ch) => ch?.type === 5 && places(ch).length > 0;

// "Publicar": quem escreveu (e ainda pode escrever) ou a moderação, uma vez por post
export const canPublish = (m) => { const c = channelById(m.channel_id);
  return c?.type === 5 && !m.published && !m.crosspost && !m.poll && !m.event && (m.type || 0) === 0 && ((m.author_id === S.me.id && chCan(c, CH.SEND)) || can(c.guild_id, PERM.MANAGE_MESSAGES)); };
export async function publishPost(m) {
  const r = await tryApi('POST', `/channels/${m.channel_id}/messages/${m.id}/publish`); if (!r) return;
  toast(r.sent ? `Publicado: foi para ${r.sent === 1 ? '1 servidor que segue' : r.sent + ' servidores que seguem'} este canal` : 'Publicado. Ainda nenhum servidor segue este canal.');
}

export function followModal(ch) {
  const gs = places(ch); if (!gs.length) return toast('Para seguir, você precisa gerenciar canais em outro servidor', true);
  const gSel = h('select', { 'aria-label': 'Servidor' }, gs.map(g => h('option', { value: g.id }, g.name)));
  const cSel = h('select', { 'aria-label': 'Canal' });
  const fill = () => { const g = S.guilds.get(gSel.value); cSel.replaceChildren(...(g?.channels || []).filter(c => c.type === 0 || c.type === 5).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map(c => h('option', { value: c.id }, '#' + chName(c)))); };
  gSel.addEventListener('change', fill); fill();
  const body = h('div.follow-dlg',
    h('p.mut', `Os posts de #${chName(ch)} vão chegar no canal escolhido, sem @everyone e @here. Dá para deixar de seguir nos ajustes desse canal.`),
    h('label.f', 'Servidor', gSel), h('label.f', 'Canal', cSel));
  modal('Seguir canal de anúncios', '#' + chName(ch), body, [{ label: 'Cancelar', cls: 'link' }, { label: 'Seguir', fn: async () => {
    if (!cSel.value) return false;
    const r = await tryApi('POST', `/channels/${ch.id}/follow`, { channel_id: cSel.value }); if (!r) return false;
    const g = S.guilds.get(gSel.value), c = g?.channels.find(x => x.id === cSel.value);
    toast(`#${c ? chName(c) : 'canal'} (${g?.name || 'servidor'}) agora recebe os posts de #${chName(ch)}`);
  } }]);
}

// ajustes do canal que recebe: o que ele segue (só aparece se seguir algo)
export async function followsBox(box, c) {
  const list = await tryApi('GET', `/channels/${c.id}/follows`); if (!Array.isArray(list) || !list.length || !box.isConnected) return;
  const row = (f) => { const el = h('div.lk-opt.follow-row',
    h('span', h('b', icon('announcefill', 14), ' #', f.source?.channel_name || 'canal apagado'), h('small', f.source?.guild_name || '')),
    h('button.btn.grey.sm', { type: 'button', onclick: async () => { if (await tryApi('DELETE', `/follows/${f.id}`)) { el.remove(); toast(`Deixou de seguir #${f.source?.channel_name || 'canal'}`); if (!box.querySelector('.follow-row')) box.remove(); } } }, 'Deixar de seguir'));
    return el; };
  box.replaceChildren(h('div.chp-title', 'Canais de anúncios seguidos'), h('small.mut', { style: { display: 'block', marginBottom: '4px' } }, 'Os posts deles chegam aqui. As cópias que já chegaram ficam.'), h('div.lk-opts', list.map(row)));
}
