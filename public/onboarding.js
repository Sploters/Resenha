// Página "Boas-vindas" do servidor (server/onboarding.js): a entrada de todo servidor, ligada ou não a central. Capa (banner,
// ícone, nome, quem pode entrar e "Convidar"), coluna com online/membros/desde quando/jogos da turma, cartões de recursos
// (Regras e canais fixos escolhidos pelo admin) e o que está rolando (call, ao vivo; próximo evento; clipe da semana).
// Com a central ligada, também a apresentação, as regras para aceitar e as perguntas de interesse que dão cargos e canais
// recomendados. Mais a linha "Boas-vindas" no topo da lista de canais, o aviso no campo de mensagem enquanto as regras
// obrigatórias não foram aceitas e o editor nas configurações do servidor (Gerenciar servidor).
// Abre sozinha uma vez por sessão ao entrar num servidor em que a pessoa ainda não concluiu a central ligada (onbAutoOpen,
// chamado pela navegação). O estado de cada servidor fica em ST (carregado sob demanda; a versão v diz quando recarregar).
import { h, icon, imgUrl, avatar, thumbUrl } from './util.js';
import { S, api, tryApi, toast, can, PERM, guild, user, channelById, chVisible, roleBelow, canInvite, chCan, CH } from './state.js';
import { chName } from './chnames.js';
import { go } from './nav.js';
import { toggle, row, section } from './ui.js';
import { chIcon } from './side.js';
import { roomVoice, voice } from './gateway.js';
import { joinVoice } from './userbar.js';
import { eventCard } from './events.js';
import { lazy } from './lazy.js';
import { podiumOf, podiumCard } from './podium.js';
const clipsMod = lazy('clips', () => import('./clipsgallery.js')); // carregado só quando usado (lazy.js)

const ST = new Map(); // gid -> { config, v, me, can_edit }
const loading = new Map(), autoShown = new Set();
// permissões que um cargo dado pela resposta não pode ter (o servidor recusa; aqui só some da lista)
const DANGER = PERM.ADMIN | PERM.MANAGE_GUILD | PERM.MANAGE_CHANNELS | PERM.MANAGE_MESSAGES | PERM.KICK | PERM.MANAGE_ROLES | PERM.BAN | PERM.MODERATE | PERM.VOICE_MOD | PERM.VIEW_MSGLOG;
const fresh = (gid) => { const st = ST.get(gid), v = guild(gid)?.onboarding?.v || 0; return st && st.v === v ? st : null; };
export function loadOnb(gid, force = false) {
  if (!force && fresh(gid)) return Promise.resolve(ST.get(gid));
  if (loading.has(gid)) return loading.get(gid);
  const p = tryApi('GET', `/guilds/${gid}/onboarding`).then(r => { loading.delete(gid); if (r) ST.set(gid, r); return r; });
  loading.set(gid, p); return p;
}
const exempt = (gid) => guild(gid)?.owner_id === S.me?.id || can(gid, PERM.MANAGE_GUILD);
// central ligada e a pessoa ainda não concluiu (ponto na linha "Boas-vindas")
export const onbPending = (gid) => { const st = fresh(gid); return !!guild(gid)?.onboarding?.enabled && !!st && !st.me?.done_at; };
// regras obrigatórias ainda não aceitas: o campo de mensagem vira um aviso (o servidor recusa o envio de qualquer jeito)
export function needsRules(gid) {
  const o = guild(gid)?.onboarding; if (!gid || !o?.require_rules || exempt(gid)) return false;
  const st = fresh(gid);
  if (!st) { loadOnb(gid).then(r => { if (r && !r.me?.rules_at && S.view.gid === gid) document.getElementById('composer-wrap')?.replaceWith(rulesLock(gid)); }); return false; }
  return !st.me?.rules_at;
}
export const rulesLock = (gid) => h('div#composer-wrap', h('div.composer-locked.onb-lock', { role: 'status' }, icon('shield', 18),
  h('span', 'Aceite as regras do servidor para conversar.'), h('button.btn.sm', { type: 'button', onclick: () => go(gid, 'welcome') }, 'Ver as regras')));
// navegação entrou num servidor: na primeira vez da sessão, se a pessoa não concluiu, abre a central
export function onbAutoOpen(gid) {
  if (!guild(gid)?.onboarding?.enabled || autoShown.has(gid)) return;
  autoShown.add(gid);
  loadOnb(gid).then(r => { if (r && !r.me?.done_at && S.view.gid === gid && S.view.kind === 'guild') go(gid, 'welcome'); });
}
// GUILD_ONBOARDING_UPDATE: a configuração mudou (o resumo vem no evento; o resto recarrega quando precisar)
export function onbUpdated(d) {
  const g = guild(d.guild_id); if (!g) return;
  g.onboarding = d.onboarding || null; ST.delete(d.guild_id);
  return S.view.gid === d.guild_id;
}
// linha fixa no topo da lista de canais, em todo servidor (a página existe mesmo com a central desligada)
export function onbRow(g) {
  if (g.onboarding?.enabled && !fresh(g.id)) loadOnb(g.id).then(() => { const el = document.querySelector('#side-list .onb-row'); if (el && onbPending(g.id)) el.classList.add('pending'); });
  return h('div.ch.onb-row' + (S.view.kind === 'welcome' && S.view.gid === g.id ? '.active' : '') + (onbPending(g.id) ? '.pending' : ''),
    { role: 'button', tabIndex: 0, title: 'A entrada do servidor: quem está aqui, o que está rolando e por onde começar', onclick: () => go(g.id, 'welcome'), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(g.id, 'welcome'); } } },
    h('span.chic', icon('sparkle', 20)), h('span.name', 'Boas-vindas'), h('i.onb-dot', { 'aria-label': 'Falta concluir' }));
}

// ---------------------------------------------------------------- a tela
// "Desde mês/ano": o id do servidor carrega a hora em que ele foi criado (server/db.js newId = ms × 1000 + sequência)
const createdAt = (id) => { try { return Number(BigInt(id) / 1000n); } catch { return 0; } };
const sinceText = (id) => { const t = createdAt(id); return t > 1e12 ? new Date(t).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : ''; };
// quem pode entrar (Configurações do servidor › Convites: "Amigos dos membros podem pedir para entrar")
const joinText = (g) => g.join_requests !== 0 ? 'Entra quem tem o convite · amigos dos membros podem pedir para entrar' : 'Entra só quem tem o convite';
const people = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const names = (ids) => { const l = ids.map(id => (id === S.me?.id ? 'você' : user(id).display_name)); return l.length <= 3 ? l.join(', ').replace(/, ([^,]*)$/, ' e $1') : `${l.slice(0, 2).join(', ')} e mais ${l.length - 2}`; };
// teclado: redesenhar troca os botões; o foco volta para o que tem a mesma chave (data-k)
function keepFocus(root, fn) {
  const k = document.activeElement?.closest?.('[data-k]')?.dataset.k; fn();
  if (k) root.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
}

export function renderWelcome(main, gid) {
  const g = guild(gid), root = h('div#onbview');
  main.replaceChildren(root);
  const top = h('div#topbar', h('span.hash', icon('sparkle', 24)), h('span', 'Boas-vindas'), h('span.topic', g?.name || ''));
  let st = fresh(gid), picks = null, accepted = false, busy = false, done = null, rulesOpen = false; // rulesOpen: o cartão compacto das regras aberto
  // o que está rolando chega depois, sem segurar a página: jogos da turma, próximo evento, clipe da semana
  const hub = { games: null, playing: 0, row: null, event: null, clip: null, podium: null };
  // quem está em call agora (só as salas que a pessoa vê), com o botão de entrar; vazio, o bloco some
  const callBlock = () => {
    if (!g) return null;
    const rooms = g.channels.filter(ch => ch.type === 2 && chVisible(ch)).map(ch => ({ ch, vs: roomVoice(ch.id) })).filter(x => x.vs.length);
    return rooms.length > 0 && h('section.onb-sec', { 'aria-labelledby': 'onb-call-h' }, h('div.onb-sech', h('h2#onb-call-h', 'Em call agora')),
      h('div.onb-calls', rooms.map(({ ch, vs }) => {
        const mine = voice?.channelId === ch.id, canJoin = chCan(ch, CH.CONNECT), ids = vs.map(v => v.user_id);
        return h('div.onb-call', h('span.onb-call-ic', chIcon(ch, 18)), h('span.onb-call-t', h('b', chName(ch)), h('small', names(ids))),
          h('span.onb-avs', { 'aria-hidden': 'true' }, ids.slice(0, 4).map(id => avatar(user(id), 24, { status: false }))),
          h('button.btn.sm' + (mine || !canJoin ? '.grey' : '.green'), { type: 'button', 'data-k': 'call:' + ch.id, 'aria-label': `${mine ? 'Abrir' : canJoin ? 'Entrar na' : 'Ver a'} call ${chName(ch)}`, onclick: () => { if (mine || !canJoin) go(gid, ch.id); else joinVoice(ch.id); } },
            mine ? 'Abrir' : canJoin ? 'Entrar' : 'Ver'));
      })));
  };
  // alguém entrou ou saiu de uma sala: só o bloco de call muda (as escolhas, o aceite e a rolagem ficam como estão)
  const onVoice = (e) => {
    if (!root.isConnected) return document.removeEventListener('rs-voice-moved', onVoice);
    const ids = [e.detail?.from, e.detail?.to].filter(Boolean); if (ids.length && !ids.some(id => g?.channels.some(c => c.id === id))) return;
    const slot = root.querySelector('.onb-callslot'); if (slot) keepFocus(slot, () => slot.replaceChildren(...[callBlock()].filter(Boolean)));
  };
  document.addEventListener('rs-voice-moved', onVoice);
  const draw = () => {
    if (!root.isConnected) return;
    if (!st || !g) { root.replaceChildren(top, h('div.cbody', h('div.onb', h('p.onb-muted', 'Carregando…')))); return; }
    const c = st.config, me = st.me || {}, on = !!c.enabled;
    picks ||= Object.fromEntries(c.questions.map(q => [q.id, new Set(me.answers?.[q.id] || [])]));
    const rulesOk = !!me.rules_at || accepted, needRules = on && c.require_rules && c.rules.length > 0;
    const vis = (id) => { const ch = channelById(id); return ch && ch.guild_id === gid && chVisible(ch) ? ch : null; };
    // canais: os recomendados para todos + os das opções escolhidas (sem repetir); só com a central ligada
    const recIds = [...new Set([...c.channels, ...c.questions.flatMap(q => q.options.filter(o => picks[q.id]?.has(o.id)).flatMap(o => o.channels))])];
    const recs = on ? recIds.map(vis).filter(Boolean) : [];
    const members = g.members?.size || 0, online = g.members ? [...g.members.keys()].filter(u => { const s = user(u)?.status; return s && s !== 'offline' && s !== 'invisible'; }).length : 0;

    // capa: banner, ícone, nome, quem pode entrar e "Convidar" (só para quem pode convidar)
    const hero = h('header.onb-hero' + (g.banner ? '.has-banner' : ''), g.banner && { style: { backgroundImage: `url("${String(imgUrl(g.banner, 960)).replace(/["\\\n]/g, encodeURIComponent)}")` } },
      h('div.onb-hero-in',
        h('div.onb-gicon', g.icon ? h('img', { src: imgUrl(g.icon, 96), alt: '' }) : g.name.split(/\s+/).map(w => w[0]).join('').slice(0, 3)),
        h('div.onb-hero-t', h('small', 'Boas-vindas a'), h('h1', g.name), h('p.onb-join', icon('invite', 14), joinText(g))),
        canInvite(g) && h('button.btn.onb-invite', { type: 'button', 'data-k': 'invite', onclick: () => import('./rail.js').then(m => m.inviteModal(g)) }, icon('invite', 16), 'Convidar')));

    // central ligada: apresentação, regras (com o aceite) e perguntas
    const steps = [];
    if (on && c.intro) steps.push(h('section.onb-sec', h('p.onb-intro', c.intro)));
    // regras: quem ainda não aceitou vê todas, com o aceite. Quem já aceitou (rules_at, guardado no servidor: vale depois de
    // recarregar e em outro aparelho) vê um cartão compacto no topo, que abre para reler, sem pedir o aceite de novo
    const ruleList = (id) => h('ol.onb-rules', id ? { id } : null, c.rules.map((r, i) => h('li.onb-rule', h('span.onb-n', { 'aria-hidden': 'true' }, String(i + 1)), h('span', r))));
    if (on && c.rules.length && !me.rules_at) steps.push(h('section#onb-rules.onb-sec', { tabIndex: -1, 'aria-labelledby': 'onb-rules-h' },
      h('div.onb-sech', h('h2#onb-rules-h', 'Regras'), needRules && h('span.onb-tag', 'Obrigatório')),
      ruleList(),
      h('label.onb-accept' + (rulesOk ? '.on' : ''), h('input', { type: 'checkbox', 'data-k': 'accept', checked: rulesOk, onchange: (e) => { accepted = e.target.checked; draw(); } }),
        h('span', 'Li e aceito as regras'))));
    const rulesMini = on && c.rules.length > 0 && !!me.rules_at && h('section#onb-rules.onb-sec.onb-rules-mini' + (rulesOpen ? '.open' : ''), { tabIndex: -1, 'aria-labelledby': 'onb-rules-h' },
      h('div.onb-mini-head', h('span.onb-res-ic', icon('shield', 20)),
        h('span.onb-mini-t', h('h2#onb-rules-h', 'Regras'), h('small', `${people(c.rules.length, 'regra', 'regras')} · você aceitou em ${new Date(me.rules_at).toLocaleDateString('pt-BR')}`)),
        h('button.btn.sm.grey', { type: 'button', 'data-k': 'rules-toggle', 'aria-expanded': String(rulesOpen), 'aria-controls': 'onb-rules-list', onclick: () => { rulesOpen = !rulesOpen; draw(); } }, rulesOpen ? 'Fechar' : 'Reler as regras')),
      rulesOpen && ruleList('onb-rules-list'));
    // topo da página: o cartão compacto das regras (quem já aceitou) e, ao lado, o pódio da turma (podium.js; com menos de 3
    // pessoas o servidor manda vazio e o espaço some)
    const pod = podiumCard(gid, hub.podium);
    const topRow = (rulesMini || pod) && h('div.onb-toprow', rulesMini, h('div.onb-podium-slot', { 'data-slot': 'podium' }, pod));
    if (on) for (const q of c.questions) steps.push(h('section.onb-sec',
      h('div.onb-sech', h('h2', q.title), h('small', q.multi ? 'Escolha quantas quiser' : 'Escolha uma')),
      h('div.onb-opts', { role: 'group', 'aria-label': q.title }, q.options.map(o => {
        const sel = picks[q.id].has(o.id);
        return h('button.onb-opt' + (sel ? '.on' : ''), { type: 'button', 'data-k': `opt:${q.id}:${o.id}`, 'aria-pressed': String(sel), onclick: () => { const s = picks[q.id]; if (sel) s.delete(o.id); else { if (!q.multi) s.clear(); s.add(o.id); } draw(); } },
          o.emoji && h('span.onb-emo', { 'aria-hidden': 'true' }, o.emoji), h('span.onb-ot', h('b', o.label), o.desc && h('small', o.desc)), h('span.onb-check', { 'aria-hidden': 'true' }, icon('check', 14)));
      }))));
    if (recs.length) steps.push(h('section.onb-sec',
      h('div.onb-sech', h('h2', 'Canais para você'), h('small', c.questions.length ? 'Mudam com o que você escolher' : '')),
      h('div.onb-chans', recs.map(ch => h('button.onb-ch', { type: 'button', 'data-k': 'rec:' + ch.id, onclick: () => go(gid, ch.id) }, chIcon(ch, 18), h('span.onb-cht', h('b', chName(ch)), ch.topic && h('small', ch.topic)), icon('chevr', 16))))));

    // recursos: "Regras" (central ligada) e os canais fixos escolhidos no editor, com título e descrição curta
    const cards = [];
    // "Regras": leva até elas (e abre o cartão compacto). Rola só a página de boas-vindas: o scrollIntoView rolava também o app
    const toRules = () => {
      if (me.rules_at && !rulesOpen) { rulesOpen = true; draw(); }
      const s = root.querySelector('#onb-rules'), cb = root.querySelector('.cbody'); if (!s) return;
      if (cb) cb.scrollTop += s.getBoundingClientRect().top - cb.getBoundingClientRect().top - 12;
      s.focus({ preventScroll: true });
    };
    if (on && c.rules.length) cards.push(h('button.onb-res', { type: 'button', 'data-k': 'res:rules', onclick: toRules },
      h('span.onb-res-ic', icon('shield', 20)), h('span.onb-res-t', h('b', 'Regras'), h('small', people(c.rules.length, 'regra', 'regras') + (needRules && !me.rules_at ? ' · aceite para conversar' : '')))));
    for (const r of c.resources || []) {
      const ch = vis(r.channel_id); if (!ch) continue;
      cards.push(h('button.onb-res', { type: 'button', 'data-k': 'res:' + ch.id, onclick: () => go(gid, ch.id) },
        h('span.onb-res-ic', chIcon(ch, 20)), h('span.onb-res-t', h('b', r.title || chName(ch)), (r.desc || ch.topic) && h('small', r.desc || ch.topic))));
    }
    const resSec = cards.length > 0 && h('section.onb-sec', { 'aria-labelledby': 'onb-res-h' }, h('div.onb-sech', h('h2#onb-res-h', 'Recursos')), h('div.onb-res-grid', cards));

    // quem está em call agora: num espaço próprio, que se redesenha sozinho quando alguém entra ou sai (callBlock)
    const callSec = h('div.onb-callslot', callBlock());
    // próximo evento, com Vou / Talvez / Não vou (events.js)
    const evSec = hub.event && h('section.onb-sec', { 'aria-labelledby': 'onb-ev-h' }, h('div.onb-sech', h('h2#onb-ev-h', 'Próximo evento'), h('button.btn.link.sm', { type: 'button', 'data-k': 'events', onclick: () => go(gid, 'events') }, 'Ver todos')),
      eventCard(hub.event, { compact: true }));
    // clipe da semana deste servidor (server/routes/clips.js /clip-week)
    const clip = hub.clip, thumb = clip && thumbUrl(clip.url);
    const clipSec = clip && h('section.onb-sec', { 'aria-labelledby': 'onb-clip-h' }, h('div.onb-sech', h('h2#onb-clip-h', 'Clipe da semana')),
      h('button.onb-clip', { type: 'button', 'data-k': 'clip', 'aria-label': `Assistir ao clipe ${clip.title || ''} de ${user(clip.author_id).display_name}`, onclick: () => clipsMod.call('openClip', clip.id) },
        h('span.onb-clip-th', thumb && h('img', { src: thumb, alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }), h('span.onb-clip-play', icon('play', 20)), h('span.onb-clip-dur', `${clip.secs || 0}s`)),
        h('span.onb-clip-t', h('b', clip.title || 'Clipe'), h('small', user(clip.author_id).display_name + (clip.stats?.views ? ' · ' + people(clip.stats.views, 'visualização', 'visualizações') : '')))));

    // coluna: online e membros, desde quando e os jogos da turma
    const since = sinceText(gid), gm = hub.games;
    const gamesBody = gm == null ? h('p.onb-muted', 'Carregando…')
      : gm.length && hub.row ? [hub.row(gm, { size: 32, show: gm.length > 8 ? 9 : 8 }), hub.playing > 0 && h('p.onb-fire', `🔥 ${people(hub.playing, 'jogando agora', 'jogando agora')}`)]
        : [h('p.onb-muted', 'Nenhum jogo ainda. Um jogo entra aqui quando 2 ou mais pessoas daqui jogam por 20 min ou mais nos últimos 30 dias, mostrando o que jogam.'),
          h('button.btn.grey.sm', { type: 'button', 'data-k': 'share', onclick: () => import('./nav.js').then(m => m.openSettings('connections')) }, icon('gamepad', 16), 'Mostrar o que eu jogo')];
    const side = h('aside.onb-side', { 'aria-label': 'Sobre o servidor' },
      h('section.onb-sec.onb-facts', h('ul',
        h('li', h('i.onb-on', { 'aria-hidden': 'true' }), h('b', String(online)), ' online'),
        h('li', icon('users', 16), h('b', String(members)), members === 1 ? ' membro' : ' membros'),
        since && h('li', icon('calendar', 16), 'Desde ' + since))),
      h('section.onb-sec', { 'aria-labelledby': 'onb-games-h' }, h('div.onb-sech', h('h2#onb-games-h', 'Jogos da turma')), gamesBody));

    const finish = async () => {
      if (busy) return; busy = true; draw();
      const answers = Object.fromEntries(Object.entries(picks).map(([k, s]) => [k, [...s]]));
      const r = await tryApi('POST', `/guilds/${gid}/onboarding/complete`, { rules: rulesOk, answers });
      busy = false;
      if (r) { st = { ...st, me: r.me }; ST.set(gid, st); done = r; document.querySelector('#side-list .onb-row')?.classList.remove('pending'); }
      draw(); root.querySelector('.cbody')?.scrollTo({ top: 0 });
    };
    const foot = on && h('div.onb-foot',
      h('span.onb-foot-t', needRules && !rulesOk ? 'Aceite as regras para concluir' : me.done_at ? 'Mudou de ideia? Salve as novas escolhas.' : 'Tudo certo? É só concluir.'),
      !me.done_at && !needRules && h('button.btn.link', { type: 'button', 'data-k': 'later', onclick: () => go(gid) }, 'Agora não'),
      h('button.btn.onb-finish', { type: 'button', 'data-k': 'finish', disabled: busy || (needRules && !rulesOk), onclick: finish }, busy ? 'Salvando…' : me.done_at ? 'Salvar escolhas' : 'Concluir'));
    const adminBar = st.can_edit && h('div.onb-admin', icon('eye', 16),
      h('span', on ? 'Você está vendo como um membro novo vê.' : 'A central está desligada: a página mostra a capa, os recursos e o que está rolando, sem apresentação, regras e perguntas.'),
      h('button.btn.sm.grey', { type: 'button', 'data-k': 'edit', onclick: () => editHere(gid) }, on ? 'Editar' : 'Configurar'));
    const doneCard = done && (() => {
      const roles = (done.added || []).map(id => g.roles.find(r => r.id === id)).filter(Boolean);
      return h('div.onb-done', { role: 'status' }, h('div.onb-done-ic', icon('check', 28)), h('div', h('b', 'Tudo pronto!'),
        h('p', roles.length ? 'Você ganhou: ' : 'Suas escolhas foram salvas.', roles.map(r => h('span.onb-role', h('i', { style: { background: r.color || 'var(--text-muted)' } }), r.name))),
        h('div.onb-done-acts', recs[0] && h('button.btn', { type: 'button', onclick: () => go(gid, recs[0].id) }, `Ir para ${chName(recs[0])}`), h('button.btn.grey', { type: 'button', onclick: () => go(gid) }, 'Ver o servidor'))));
    })();
    // redesenhar não pode levar a página para o topo (marcar o aceite das regras ou uma opção pulava a tela) nem tirar o foco
    const keep = root.querySelector('.cbody')?.scrollTop || 0;
    keepFocus(root, () => root.replaceChildren(top, h('div.cbody', h('div.onb.onb-hub', adminBar, hero, doneCard,
      h('div.onb-grid', h('div.onb-main', topRow, ...steps, resSec, callSec, evSec, clipSec, foot), side)))));
    if (keep) root.querySelector('.cbody').scrollTop = keep;
  };
  draw();
  if (!st) loadOnb(gid, true).then(r => { st = r; draw(); });
  if (!g) return;
  podiumOf(gid, { fresh: true }).then(list => { hub.podium = list; draw(); });
  tryApi('GET', `/guilds/${gid}/games?limit=30`).then(async r => {
    hub.row = (await import('./activity.js').catch(() => null))?.guildGamesRow || null;
    hub.games = r?.games || []; hub.playing = r?.playing || 0; draw();
  });
  tryApi('GET', `/guilds/${gid}/events`).then(r => {
    for (const u of r?.users || []) if (!S.users.has(u.id)) S.users.set(u.id, u);
    hub.event = (r?.events || []).find(e => e.status === 'scheduled' || e.status === 'live') || null; if (hub.event) draw();
  });
  tryApi('GET', `/guilds/${gid}/clip-week`).then(r => { hub.clip = r?.clip || null; if (hub.clip) draw(); });
}
const editHere = (gid) => import('./nav.js').then(m => m.openSettings('server', { gid, page: 'onboarding', go }));

// ---------------------------------------------------------------- editor (configurações do servidor)
export function onboardingPage(gid) {
  const g = guild(gid), box = h('div.onbcfg', h('h2', 'Boas-vindas'), h('p.onb-muted', 'Carregando…'));
  let c = null, dirty = false;
  const set = (fn) => { fn(); dirty = true; draw(); };
  const rid = () => Math.random().toString(36).slice(2, 10);
  // cargos que podem ser dados pelas respostas: abaixo do seu mais alto e sem moderação/administração
  const roleOk = (r) => roleBelow(gid, r) && !((r.perms | 0) & DANGER);
  const chans = () => g.channels.filter(ch => ch.type !== 4 && ch.type !== 11);
  const chips = (all, sel, label, onFlip) => h('div.onbcfg-chips', all.length ? all.map(x => h('button.onbcfg-chip' + (sel.includes(x.id) ? '.on' : ''), { type: 'button', 'aria-pressed': String(sel.includes(x.id)), onclick: () => onFlip(x.id) }, label(x))) : h('small.onb-muted', 'Nenhum disponível'));
  const flip = (arr, id) => { const i = arr.indexOf(id); if (i >= 0) arr.splice(i, 1); else arr.push(id); };
  const input = (val, ph, on, max, cls = '') => h('input' + cls, { value: val || '', placeholder: ph, maxLength: max, oninput: (e) => { on(e.target.value); dirty = true; saveBtn.disabled = false; } });
  const saveBtn = h('button.btn', { type: 'button', onclick: async () => {
    saveBtn.disabled = true;
    const r = await tryApi('PUT', `/guilds/${gid}/onboarding`, c);
    if (r) { c = structuredClone(r.config); c.resources ||= []; dirty = false; ST.delete(gid); toast('Boas-vindas salva'); draw(); } else saveBtn.disabled = false;
  } }, 'Salvar');
  const draw = () => {
    if (!box.isConnected && c) return;
    saveBtn.disabled = !dirty;
    const qCard = (q, qi) => h('div.onbcfg-q',
      h('div.onbcfg-qh', input(q.title, 'Pergunta (ex.: Do que você curte jogar?)', v => { q.title = v; }, 100, '.onbcfg-qt'),
        h('div.seg', h('button' + (!q.multi ? '.on' : ''), { type: 'button', onclick: () => set(() => { q.multi = false; }) }, 'Uma'), h('button' + (q.multi ? '.on' : ''), { type: 'button', onclick: () => set(() => { q.multi = true; }) }, 'Várias')),
        h('button.ibtn', { type: 'button', title: 'Apagar pergunta', 'aria-label': 'Apagar pergunta', onclick: () => set(() => c.questions.splice(qi, 1)) }, icon('trash', 18))),
      ...q.options.map((o, oi) => h('div.onbcfg-o',
        h('div.onbcfg-orow', input(o.emoji, '🙂', v => { o.emoji = v; }, 16, '.onbcfg-emo'), input(o.label, 'Opção (ex.: Tiro)', v => { o.label = v; }, 60), input(o.desc, 'Descrição (opcional)', v => { o.desc = v; }, 100),
          h('button.ibtn', { type: 'button', title: 'Apagar opção', 'aria-label': 'Apagar opção', onclick: () => set(() => q.options.splice(oi, 1)) }, icon('x', 16))),
        h('div.onbcfg-sub', h('small', 'Dá os cargos'), chips(g.roles.filter(roleOk).sort((a, b) => b.position - a.position), o.roles, r => [h('i', { style: { background: r.color || 'var(--text-muted)' } }), r.name], id => set(() => flip(o.roles, id)))),
        h('div.onbcfg-sub', h('small', 'Recomenda os canais'), chips(chans(), o.channels, ch => [chIcon(ch, 14), chName(ch)], id => set(() => flip(o.channels, id)))))),
      q.options.length < 12 && h('button.btn.link.sm', { type: 'button', onclick: () => set(() => q.options.push({ id: rid(), label: '', emoji: '', desc: '', roles: [], channels: [] })) }, icon('plus', 14), 'Opção'));
    box.replaceChildren(h('h2', 'Boas-vindas'),
      h('p.onb-muted', 'A entrada do servidor, no topo da lista de canais: capa, recursos e o que está rolando. Com a central ligada, também apresentação, regras e perguntas que dão cargos e canais recomendados, e a página abre sozinha na primeira visita.'),
      h('div.card2', row('Ligar a central de boas-vindas', 'Desligada, a página continua com a capa, os recursos e o que está rolando, mas sem apresentação, regras e perguntas, e as regras não são exigidas.', toggle(c.enabled, v => set(() => { c.enabled = v; })))),
      section('Recursos'),
      h('p.onb-muted', 'Cartões com os canais mais importantes (até 6), com título e uma descrição curta. Cada pessoa só vê os canais que já pode ver.'),
      h('div.onbcfg-res', c.resources.map((r, i) => h('div.onbcfg-rrow',
        h('select', { 'aria-label': 'Canal do recurso', onchange: (e) => set(() => { r.channel_id = e.target.value; }) },
          chans().filter(ch => ch.id === r.channel_id || !c.resources.some(x => x.channel_id === ch.id)).map(ch => h('option', { value: ch.id, selected: ch.id === r.channel_id }, (ch.type === 2 ? '🔊 ' : '# ') + chName(ch)))),
        input(r.title, 'Título (ex.: Comece aqui)', v => { r.title = v; }, 60),
        input(r.desc, 'Descrição curta', v => { r.desc = v; }, 100),
        h('button.ibtn', { type: 'button', title: 'Tirar recurso', 'aria-label': 'Tirar recurso', onclick: () => set(() => c.resources.splice(i, 1)) }, icon('x', 16))))),
      c.resources.length < 6 && chans().some(ch => !c.resources.some(x => x.channel_id === ch.id)) && h('button.btn.link.sm', { type: 'button', onclick: () => set(() => c.resources.push({ channel_id: chans().find(ch => !c.resources.some(x => x.channel_id === ch.id)).id, title: '', desc: '' })) }, icon('plus', 14), 'Recurso'),
      section('Apresentação'),
      h('textarea.onbcfg-intro', { value: c.intro, maxLength: 1000, rows: 4, placeholder: 'Conte do que é o servidor, quando o pessoal joga, o que esperar…', oninput: (e) => { c.intro = e.target.value; dirty = true; saveBtn.disabled = false; } }),
      section('Regras'),
      h('div.onbcfg-rules', c.rules.map((r, i) => h('div.onbcfg-rule', h('span.onb-n', String(i + 1)), input(r, 'Regra', v => { c.rules[i] = v; }, 300),
        h('button.ibtn', { type: 'button', title: 'Apagar regra', 'aria-label': 'Apagar regra', onclick: () => set(() => c.rules.splice(i, 1)) }, icon('x', 16))))),
      c.rules.length < 20 && h('button.btn.link.sm', { type: 'button', onclick: () => set(() => c.rules.push('')) }, icon('plus', 14), 'Regra'),
      h('div.card2', row('Exigir aceite das regras para conversar', 'Até aceitar, a pessoa lê o servidor mas não manda mensagem. Quem gerencia o servidor não passa por isso.', toggle(c.require_rules, v => set(() => { c.require_rules = v; })))),
      section('Perguntas de interesse'),
      h('p.onb-muted', 'Cada opção pode dar cargos (só os abaixo do seu e sem permissões de moderação) e recomendar canais.'),
      ...c.questions.map(qCard),
      c.questions.length < 6 && h('button.btn.grey.sm', { type: 'button', onclick: () => set(() => c.questions.push({ id: rid(), title: '', multi: true, options: [{ id: rid(), label: '', emoji: '', desc: '', roles: [], channels: [] }] })) }, icon('plus', 14), 'Pergunta'),
      section('Canais recomendados para todos'),
      chips(chans(), c.channels, ch => [chIcon(ch, 14), chName(ch)], id => set(() => flip(c.channels, id))),
      h('div.onbcfg-foot', h('button.btn.grey', { type: 'button', onclick: () => { document.getElementById('settings')?._close?.(); go(gid, 'welcome'); } }, icon('eye', 16), 'Ver como membro'), saveBtn));
  };
  api('GET', `/guilds/${gid}/onboarding`).then(r => { c = structuredClone(r.config); c.resources ||= []; draw(); }).catch(e => box.replaceChildren(h('h2', 'Boas-vindas'), h('p.onb-muted', e.message)));
  return box;
}
