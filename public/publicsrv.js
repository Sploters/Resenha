// Servidores públicos (Config. do servidor › Acesso › "Público"; server/routes/invites.js): a busca em "Adicionar um
// servidor" › "Explorar servidores públicos", com entrada direta e "Denunciar servidor", e as denúncias no painel de admin
import { h, icon, imgUrl, debounce } from './util.js';
import { api, tryApi, toast, promptBox } from './state.js';

const gIcon = (g) => (g.icon ? h('img.pub-ic', { src: imgUrl(g.icon, 96), alt: '' }) : h('div.pub-ic', (g.name || '?').slice(0, 2).toUpperCase()));
const people = (n) => `${n} ${n === 1 ? 'membro' : 'membros'}`;
// onJoined(gid): entrou (ou já era membro) — quem chamou fecha a janela e vai para o servidor
export function publicSearch(onJoined) {
  const q = h('input.pub-q', { type: 'search', placeholder: 'Buscar por nome ou assunto', 'aria-label': 'Buscar servidores públicos', autocomplete: 'off', enterkeyhint: 'search' });
  const list = h('div.pub-list'), more = h('button.btn.grey.block.hidden', { type: 'button', 'data-k': 'more' }, 'Carregar mais');
  let page = 0, seq = 0;
  const row = (g) => {
    const enter = h('button.btn.sm' + (g.member ? '.grey' : '.green'), { type: 'button', 'data-k': 'join', onclick: async () => {
      if (g.member) return onJoined(g.id);
      enter.disabled = true;
      try { await api('POST', `/public-guilds/${g.id}/join`); toast(`Você entrou em ${g.name}!`); onJoined(g.id); } catch (e) { enter.disabled = false; toast(e.message, true); }
    } }, g.member ? 'Ir para o servidor' : 'Entrar');
    const report = h('button.btn.link.sm.pub-rep', { type: 'button', 'data-k': 'report', title: 'Denunciar servidor', onclick: async () => {
      const why = await promptBox('Denunciar servidor', `O que há de errado com ${g.name}? A denúncia vai para a administração do site.`, '', 'Denunciar');
      if (why?.trim() && await tryApi('POST', `/public-guilds/${g.id}/report`, { reason: why.trim() })) toast('Denúncia enviada. Obrigado!');
    } }, icon('warn', 14), 'Denunciar');
    return h('div.pub-row' + (g.banner ? '.has-cover' : ''), { 'data-id': g.id, style: g.banner ? { '--cover': `url("${imgUrl(g.banner, 480, true)}")` } : null }, gIcon(g), h('div.pub-info', h('b', g.name), g.description && h('p', g.description), h('small', people(g.members))), h('div.pub-acts', enter, report));
  };
  const load = async (reset) => {
    const my = ++seq; if (reset) page = 0;
    let r; try { r = await api('GET', `/public-guilds?q=${encodeURIComponent(q.value.trim())}&page=${page}`); } catch (e) { if (my === seq) list.replaceChildren(h('p.pub-empty', e.message)); return; }
    if (my !== seq) return;
    if (reset) list.replaceChildren();
    list.append(...r.items.map(row));
    if (!list.children.length) list.replaceChildren(h('p.pub-empty', q.value.trim() ? 'Nenhum servidor público com esse nome ou assunto.' : 'Ainda não há servidores públicos.'));
    more.classList.toggle('hidden', !r.more);
  };
  q.oninput = debounce(() => load(true), 250);
  more.onclick = () => { page++; load(false); };
  load(true);
  setTimeout(() => q.focus(), 50);
  return h('div.pub', h('label.pub-search', icon('search', 16), q), h('small.addsrv-hint', 'Servidores abertos: entra direto quem tem conta de 3 dias ou mais.'), list, more);
}
// painel de admin do site (Servidores): denúncias de mensagens em conversa direta (server/dmreports.js). Só a mensagem
// denunciada, quem escreveu, quem denunciou e o motivo; nada mais da conversa
export function dmReportsBox() {
  const box = h('div.pub-reports.dm-reports', h('h3', 'Denúncias de mensagens diretas'), h('p.au-muted', 'Carregando…'));
  const draw = async () => {
    const list = await tryApi('GET', '/admin/dm-reports'); if (!list || !box.isConnected) return;
    const open = list.filter(r => !r.resolved_at);
    box.replaceChildren(h('h3', `Denúncias de mensagens diretas${open.length ? ` (${open.length} abertas)` : ''}`),
      !list.length ? h('p.au-muted', 'Nenhuma denúncia.') : h('div.pub-replist', list.map(r => h('div.pub-reprow.dmrep' + (r.resolved_at ? '.done' : ''),
        h('div', h('b', `Mensagem de @${r.author || '?'}`), h('small', ` · ${r.channel_type === 1 ? 'conversa direta' : 'grupo'} · denunciada por @${r.reporter || '?'} · ${new Date(r.created_at).toLocaleString('pt-BR')}`),
          r.reason && h('p', 'Motivo: ' + r.reason), h('blockquote.dmrep-msg', r.content || (r.attachments.length ? '' : '(sem texto)')),
          r.attachments.length > 0 && h('small', 'Anexos: ' + r.attachments.map(a => a.name).join(', ')),
          r.protected && h('small.dmrep-prot', 'Conversa protegida: o texto é o que apareceu para quem denunciou.')),
        !r.resolved_at && h('button.btn.grey.sm', { type: 'button', onclick: async () => { if (await tryApi('POST', `/admin/dm-reports/${r.id}/resolve`)) draw(); } }, 'Marcar como resolvida')))));
  };
  draw();
  return box;
}
// painel de admin do site (Servidores): denúncias de servidores públicos
export function guildReportsBox() {
  const box = h('div.pub-reports', h('h3', 'Denúncias de servidores'), h('p.au-muted', 'Carregando…'));
  const draw = async () => {
    const list = await tryApi('GET', '/admin/guild-reports'); if (!list || !box.isConnected) return;
    const open = list.filter(r => !r.resolved_at);
    box.replaceChildren(h('h3', `Denúncias de servidores${open.length ? ` (${open.length} abertas)` : ''}`),
      !list.length ? h('p.au-muted', 'Nenhuma denúncia.') : h('div.pub-replist', list.map(r => h('div.pub-reprow' + (r.resolved_at ? '.done' : ''),
        h('div', h('b', r.guild_name || 'Servidor apagado'), h('small', ` · ${r.access_mode === 'public' ? 'público' : 'não está mais público'} · por @${r.reporter || '?'} · ${new Date(r.created_at).toLocaleString('pt-BR')}`), h('p', r.reason)),
        !r.resolved_at && h('button.btn.grey.sm', { type: 'button', onclick: async () => { if (await tryApi('POST', `/admin/guild-reports/${r.id}/resolve`)) draw(); } }, 'Marcar como resolvida')))));
  };
  draw();
  return box;
}
