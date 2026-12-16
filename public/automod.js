// AutoMod do servidor (server/automod.js): Configurações do servidor → AutoMod. Moderação nativa, sem bot: palavras,
// links, spam e flood, anti-invasão e advertências, cada regra com ação e exceções por cargo e por canal. Quem gerencia
// o servidor edita; quem só modera vê como está e pode liberar as entradas pausadas.
import { h, busy } from './util.js';
import { tryApi, toast, guild, can, PERM } from './state.js';
import { seg, toggle, row, section } from './ui.js';

const hint = (t) => h('div.hintline', t);
const ACTION = [['block', 'Só bloquear'], ['warn', 'Bloquear e advertir'], ['timeout', 'Bloquear e dar castigo']];
const MINS = (m) => (m >= 1440 ? (m / 1440) + (m === 1440 ? ' dia' : ' dias') : m >= 60 ? (m / 60) + ' h' : m + ' min');

// exceções: cargos e canais (ou categorias) em que a regra não vale
function exceptions(gid, r, save) {
  const g = guild(gid), roles = [...(g?.roles || [])].sort((a, b) => b.position - a.position), chans = (g?.channels || []).filter(c => c.type === 0 || c.type === 4 || c.type === 5 || c.type === 15 || c.type === 16);
  const chip = (label, fn) => h('button.btn.grey.sm', { type: 'button', title: 'Tirar da exceção', onclick: fn }, label + ' ×');
  const pickBox = (opts, chosen, key, label) => {
    const sel = h('select', { 'aria-label': label, onchange: () => { if (sel.value) save({ [key]: [...chosen, sel.value] }); } },
      h('option', { value: '' }, label), opts.filter(o => !chosen.includes(o.id)).map(o => h('option', { value: o.id }, o.type === 4 ? '📁 ' + o.name : o.type !== undefined ? '#' + o.name : o.name)));
    return sel;
  };
  const name = (list, id, pre = '') => { const x = list.find(o => o.id === id); return x ? (x.type === 4 ? '📁 ' : pre) + x.name : '(apagado)'; };
  return h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', margin: '6px 0 14px' } },
    h('small', 'Não vale para:'),
    r.roles.map(id => chip(name(roles, id), () => save({ roles: r.roles.filter(x => x !== id) }))),
    r.channels.map(id => chip(name(chans, id, '#'), () => save({ channels: r.channels.filter(x => x !== id) }))),
    pickBox(roles, r.roles, 'roles', '+ cargo'), pickBox(chans, r.channels, 'channels', '+ canal'));
}

export function automodPage(gid) {
  const box = h('div'), edit = can(gid, PERM.MANAGE_GUILD);
  const draw = (st) => {
    const s = st.settings, save = async (patch) => { const r = await tryApi('PATCH', `/guilds/${gid}/automod`, patch); if (r) { draw(r); toast('AutoMod salvo'); } };
    const part = (k) => (patch) => save({ [k]: patch });
    const list = (v, ph, rows = 4) => h('textarea', { rows, value: v.join('\n'), placeholder: ph, disabled: !edit, style: { width: '100%', resize: 'vertical' } });
    const words = list(s.words.list, 'Uma por linha. Ex.: palavrão, golpe*, *xingamento*'), allow = list(s.links.allow, 'Um por linha. Ex.: youtube.com, twitch.tv', 3);
    const paused = st.raid_until && st.raid_until > Date.now();
    box.replaceChildren(h('div',
      !edit && hint('Só quem pode gerenciar o servidor muda as regras. Você vê como estão e pode liberar as entradas pausadas.'),
      paused && h('div.perm', h('div', h('div.rt', 'Entradas pausadas (anti-invasão)'), h('div.rd', 'Até ' + new Date(st.raid_until).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + '. Ninguém novo entra por convite nem pela lista pública.')),
        h('button.btn', { onclick: (e) => busy(e.currentTarget, tryApi('POST', `/guilds/${gid}/automod/unpause`).then(r => { if (r) { draw(r); toast('Entradas liberadas'); } })) }, 'Liberar agora')),

      section('Palavras bloqueadas'),
      row('Filtrar palavras', 'A mensagem com uma palavra da lista não é enviada (nem editada para ela). Acha mesmo com acento, maiúscula, letra repetida ou número no lugar de letra (p0rr4). Use * para pegar variações: "golpe*" começa com, "*xingo*" em qualquer parte.', toggle(s.words.on, (v) => edit ? part('words')({ on: v }) : draw(st))),
      s.words.on && [words, edit && h('div', { style: { margin: '6px 0' } }, h('button.btn.sm', { onclick: (e) => busy(e.currentTarget, part('words')({ list: words.value })) }, 'Salvar lista')),
        row('Quando pegar', '', seg(ACTION, s.words.action, (v) => part('words')({ action: v }))), exceptions(gid, s.words, part('words'))],

      section('Links'),
      row('Filtrar links', 'Convites de outros servidores (Discord ou outro servidor do Resenha) ou qualquer link. Links do próprio Resenha sempre passam.', toggle(s.links.on, (v) => edit ? part('links')({ on: v }) : draw(st))),
      s.links.on && [row('O que bloquear', '', seg([['invites', 'Só convites'], ['all', 'Todos os links']], s.links.mode, (v) => part('links')({ mode: v }))),
        s.links.mode === 'all' && [h('div.rd', 'Sites liberados'), allow, edit && h('div', { style: { margin: '6px 0' } }, h('button.btn.sm', { onclick: (e) => busy(e.currentTarget, part('links')({ allow: allow.value })) }, 'Salvar sites'))],
        row('Quando pegar', '', seg(ACTION, s.links.action, (v) => part('links')({ action: v }))), exceptions(gid, s.links, part('links'))],

      section('Spam e flood'),
      row('Barrar spam', 'Mensagens demais em poucos segundos, a mesma mensagem repetida em 1 minuto e menções demais numa mensagem só.', toggle(s.spam.on, (v) => edit ? part('spam')({ on: v }) : draw(st))),
      s.spam.on && [row('Mensagens seguidas', 'Mais que isso no intervalo é flood.', seg([[4, '4'], [5, '5'], [6, '6'], [8, '8'], [10, '10']], s.spam.msgs, (v) => part('spam')({ msgs: v }))),
        row('Em quantos segundos', '', seg([[3, '3 s'], [5, '5 s'], [10, '10 s']], s.spam.secs, (v) => part('spam')({ secs: v }))),
        row('Mesma mensagem', 'Repetida tantas vezes em 1 minuto (risadas e respostas curtas não contam).', seg([[0, 'Não barrar'], [2, '2x'], [3, '3x'], [4, '4x'], [5, '5x']], s.spam.dupes, (v) => part('spam')({ dupes: v }))),
        row('Menções numa mensagem', 'Mais pessoas ou cargos marcados que isso.', seg([[0, 'Sem limite'], [3, '3'], [5, '5'], [6, '6'], [10, '10'], [20, '20']], s.spam.mentions, (v) => part('spam')({ mentions: v }))),
        row('Quando pegar', '', seg(ACTION, s.spam.action, (v) => part('spam')({ action: v }))), exceptions(gid, s.spam, part('spam'))],

      section('Anti-invasão'),
      row('Proteger contra invasão', 'Muita gente entrando de uma vez (contas em massa, convite vazado) pausa as entradas novas por um tempo. A moderação recebe um aviso e pode liberar antes.', toggle(s.raid.on, (v) => edit ? part('raid')({ on: v }) : draw(st))),
      s.raid.on && [row('Entradas', '', seg([[5, '5'], [10, '10'], [15, '15'], [20, '20'], [30, '30']], s.raid.joins, (v) => part('raid')({ joins: v }))),
        row('Em', '', seg([[1, '1 min'], [2, '2 min'], [5, '5 min'], [10, '10 min']], s.raid.mins, (v) => part('raid')({ mins: v }))),
        row('Pausar por', '', seg([[10, '10 min'], [30, '30 min'], [60, '1 h'], [180, '3 h']], s.raid.pause, (v) => part('raid')({ pause: v }))),
        row('Idade mínima da conta', 'Conta criada há menos tempo não entra.', seg([[0, 'Qualquer'], [1, '1 h'], [24, '1 dia'], [72, '3 dias'], [168, '7 dias']], s.raid.minAge, (v) => part('raid')({ minAge: v })))],

      section('Advertências e castigo'),
      row('Castigo do AutoMod', 'Duração do castigo quando a ação da regra é "Bloquear e dar castigo".', seg([[1, '1 min'], [5, '5 min'], [10, '10 min'], [60, '1 h'], [1440, '1 dia']], s.timeout, (v) => save({ timeout: v }))),
      row('Advertências até o castigo', 'Advertências da moderação (clique direito na pessoa → Advertir) e do AutoMod, contadas em 30 dias.', seg([[0, 'Não castigar'], [2, '2'], [3, '3'], [5, '5']], s.warn.limit, (v) => part('warn')({ limit: v }))),
      s.warn.limit > 0 && row('Castigo por advertências', '', seg([[10, '10 min'], [60, '1 h'], [1440, '1 dia'], [10080, '7 dias']], s.warn.timeout, (v) => part('warn')({ timeout: v }))),
      hint('Tudo que o AutoMod faz aparece em Registro de auditoria. Dono e moderação (Gerenciar servidor, Gerenciar mensagens ou Moderar membros) nunca são barrados.')));
    if (!edit) box.querySelectorAll('.seg button, .switch, select').forEach(b => { b.style.pointerEvents = 'none'; b.setAttribute('aria-disabled', 'true'); });
  };
  tryApi('GET', `/guilds/${gid}/automod`).then(r => r && draw(r));
  return h('div.automod-page', h('h2', 'AutoMod'), hint('Moderação automática do servidor, sem bot: o que for pego não chega no chat.'), box);
}
