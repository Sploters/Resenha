// Página "Boas-vindas" do servidor (server/onboarding.js): a entrada de todo servidor, ligada ou não a central. Capa (banner,
// ícone, nome e "Convidar"), coluna com online/membros/desde quando/jogos da turma
// e o que está rolando (call, ao vivo; próximo evento; clipe da semana).
// Com a central ligada, também a apresentação, as regras para aceitar e as perguntas de interesse que dão cargos e canais
// recomendados. Mais a linha "Boas-vindas" no topo da lista de canais, o aviso no campo de mensagem enquanto as regras
// obrigatórias não foram aceitas e o editor nas configurações do servidor (Gerenciar servidor).
// Abre sozinha uma vez por sessão ao entrar num servidor em que a pessoa ainda não concluiu a central ligada (onbAutoOpen,
// chamado pela navegação). O estado de cada servidor fica em ST (carregado sob demanda; a versão v diz quando recarregar).
import { h, icon, imgUrl, avatar, thumbUrl } from './util.js';
import { S, api, tryApi, toast, can, PERM, guild, user, channelById, chVisible, roleBelow, canInvite, chCan, CH, confirmBox, modal, canViewGuild } from './state.js';
import { chName } from './chnames.js';
import { go, setLeaveGuard, mobileGo } from './nav.js';
import { afterNav } from './backclose.js';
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
  h('span', 'Aceite as regras do servidor para participar.'), h('button.btn.sm', { type: 'button', 'data-k': 'rules-open', onclick: () => rulesModal(gid) }, 'Ler e aceitar as regras')));
// "Ler e aceitar as regras" (barra do canal e da sala, ou qualquer ação recusada com code 'rules'): as regras com o aceite,
// salvas pela mesma chamada da página (POST …/onboarding/complete). after: o que a pessoa tentava fazer (entrar na sala)
let rulesDlg = null;
export async function rulesModal(gid, after) {
  if (rulesDlg?.el.isConnected) return;
  const st = await loadOnb(gid), c = st?.config; if (!c) return;
  if (st.me?.rules_at || !c.require_rules || !c.rules?.length || exempt(gid)) return void after?.();
  const btn = h('button.btn.green', { type: 'button', disabled: true, 'data-k': 'rules-accept' }, 'Aceitar e continuar');
  const body = h('div.rules-modal', h('ol.onb-rules', c.rules.map((r, i) => h('li.onb-rule', h('span.onb-n', { 'aria-hidden': 'true' }, String(i + 1)), h('span', r)))),
    h('label.onb-accept', h('input', { type: 'checkbox', 'data-k': 'rules-check', onchange: (e) => { btn.disabled = !e.target.checked; } }), h('span', 'Li e aceito as regras')));
  const dlg = rulesDlg = modal(`Regras de ${guild(gid)?.name || 'servidor'}`, 'Para participar (conversar, reagir, entrar nas salas…), leia e aceite as regras.', body, []);
  btn.onclick = async () => {
    btn.disabled = true;
    const r = await tryApi('POST', `/guilds/${gid}/onboarding/complete`, { rules: true, answers: st.me?.answers || {} });
    if (!r) { btn.disabled = false; return; }
    ST.set(gid, { ...st, me: r.me }); dlg.close(); toast('Regras aceitas. Pode participar!'); rulesChanged(gid); after?.();
  };
  dlg.el.querySelector('.mf')?.append(h('button.btn.link', { type: 'button', onclick: () => dlg.close() }, 'Agora não'), btn);
}
const rulesChanged = (gid) => { document.querySelectorAll('.rules-vbar').forEach(b => b.remove()); if (S.view.gid === gid) import('./mainview.js').then(m => m.renderMain()); };
// liberado pela moderação ("Liberar sem aceite"): some a trava sem recarregar
export function onMeUpdate(d) { const st = ST.get(d.guild_id); if (st) ST.set(d.guild_id, { ...st, me: d.me }); rulesChanged(d.guild_id); }
// regras de exemplo (Config. › Boas-vindas › Regras): um clique adiciona
const SAMPLE_RULES = ['Respeite todo mundo: sem ofensas, preconceito ou assédio.', 'Nada de spam, flood ou propaganda sem permissão da moderação.',
  'Use cada canal para o assunto dele.', 'Sem conteúdo adulto, violento ou chocante.', 'Não compartilhe dados pessoais, seus ou de outras pessoas.',
  'Sem trapaça, hack ou venda de contas nos jogos.', 'Nas calls, respeite quem está falando e evite barulho no microfone.',
  'Siga as orientações da moderação; na dúvida, chame um admin.'];
// navegação entrou num servidor: na primeira vez da sessão, se a pessoa não concluiu, abre a central
export function onbAutoOpen(gid) {
  if (!guild(gid)?.onboarding?.enabled || autoShown.has(gid)) return;
  autoShown.add(gid);
  loadOnb(gid).then(r => { if (r && !r.me?.done_at && S.view.gid === gid && S.view.kind === 'guild') go(gid, 'welcome'); });
}
// GUILD_ONBOARDING_UPDATE: a configuração mudou (o resumo vem no evento; o resto recarrega quando precisar)
export function onbUpdated(d) {
  const g = guild(d.guild_id); if (!g) return;
  g.onboarding = d.onboarding || null;
  // a versão que já está aqui (quem salvou os blocos recebe o próprio aviso): nada a recarregar nem redesenhar
  const st = ST.get(d.guild_id); if (st && d.onboarding && st.v === d.onboarding.v) return false;
  ST.delete(d.guild_id);
  return S.view.gid === d.guild_id;
}
// linha fixa no topo da lista de canais, em todo servidor (a página existe mesmo com a central desligada)
export function onbRow(g) {
  if (g.onboarding?.enabled && !fresh(g.id)) loadOnb(g.id).then(() => { const el = document.querySelector('#side-list .onb-row'); if (el && onbPending(g.id)) el.classList.add('pending'); });
  return h('div.ch.onb-row' + (S.view.kind === 'welcome' && S.view.gid === g.id ? '.active' : '') + (onbPending(g.id) ? '.pending' : ''),
    { role: 'button', tabIndex: 0, title: 'A entrada do servidor: quem está aqui, o que está rolando e por onde começar', onclick: () => go(g.id, 'welcome'), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(g.id, 'welcome'); } } },
    h('span.chic', icon('home', 20)), h('span.name', 'Boas-vindas'), h('i.onb-dot', { 'aria-label': 'Falta concluir' }));
}

// ---------------------------------------------------------------- a tela
// "Desde mês/ano": o id do servidor carrega a hora em que ele foi criado (server/db.js newId = ms × 1000 + sequência)
const createdAt = (id) => { try { return Number(BigInt(id) / 1000n); } catch { return 0; } };
// curto, como "Out 2026" (mês abreviado, maiúscula, sem ponto); o longo ("outubro de 2026") vai no title
const sinceText = (id) => { const t = createdAt(id); if (t <= 1e12) return ''; const d = new Date(t), m = d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''); return `${m[0].toUpperCase()}${m.slice(1)} ${d.getFullYear()}`; };
const sinceLong = (id) => { const t = createdAt(id); return t > 1e12 ? new Date(t).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : ''; };
const people = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const names = (ids) => { const l = ids.map(id => (id === S.me?.id ? 'você' : user(id).display_name)); return l.length <= 3 ? l.join(', ').replace(/, ([^,]*)$/, ' e $1') : `${l.slice(0, 2).join(', ')} e mais ${l.length - 2}`; };
// teclado: redesenhar troca os botões; o foco volta para o que tem a mesma chave (data-k)
function keepFocus(root, fn) {
  const k = document.activeElement?.closest?.('[data-k]')?.dataset.k; fn();
  if (k) root.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- blocos da página
// Embaixo da capa (fixa), a página é feita de blocos, no máximo um de cada tipo, de largura inteira ou metade (a metade vira
// inteira na tela estreita e quando fica sem par ao lado). Dono e admins (Gerenciar servidor) montam na própria página
// ("Editar capa"); salvo por servidor (PUT …/onboarding/welcome, server/onboarding.js), todo mundo vê a mesma versão.
// Sem nada salvo vale WELCOME_DEFAULT, a página de antes; "Texto e imagem" sem texto próprio mostra a apresentação da central
// Pódio (coluna larga) e, à direita, Jogos populares e o cartão "Sobre nós" (o bloco about: imagem opcional e o texto) ficam
// fixos logo abaixo da capa, fora da grade (layouts salvos antes com eles: o lugar salvo é ignorado); os blocos vêm embaixo.
// A imagem do "Sobre nós" também se troca em Config. do servidor › Boas-vindas
export const WELCOME_DEFAULT = [{ type: 'about', w: 'full' }];
const BLOCKS = {
  banner: { name: 'Banner próprio', ic: 'image', desc: 'Uma imagem só desta página (PNG, JPG ou WebP)', w: 'full' },
  about: { name: 'Sobre nós', ic: 'heart', desc: 'Apresentação do servidor, com um banner opcional em cima (coluna da direita)', w: 'full' },
};
const savedBlocks = (st) => (Array.isArray(st?.welcome) ? st.welcome : WELCOME_DEFAULT).filter(b => BLOCKS[b?.type]).map(b => ({ ...b }));
// edição aberta: fica fora da tela para sobreviver ao redesenho (aviso do servidor, reconexão). base = o último salvo
let edit = null; // { gid, blocks, base }
const wDirty = () => !!edit && JSON.stringify(edit.blocks) !== edit.base;
addEventListener('beforeunload', (e) => { if (wDirty()) { e.preventDefault(); e.returnValue = ''; } });
// sair da página com alterações não salvas: o endereço volta para a Boas-vindas e pergunta; confirmando, segue para onde ia
function guardLeave(e) {
  if (!wDirty() || S.view.kind !== 'welcome' || S.view.gid !== edit.gid) return false;
  const here = `#/${edit.gid}/welcome`; if (location.hash === here) return false;
  const to = location.href; history.replaceState(history.state, '', here);
  confirmBox('Sair sem salvar?', 'As mudanças nos blocos da página Boas-vindas ainda não foram salvas.', 'Sair sem salvar').then(ok => {
    if (!ok) return; edit = null;
    // a janela de confirmação ainda tira a entrada dela do histórico (backclose.js: um voltar num setTimeout, pedido depois
    // desta resposta): seguir só depois dele, senão o voltar chega por último e traz a Boas-vindas de novo
    const goOn = () => { history.replaceState(history.state, '', to); dispatchEvent(new HashChangeEvent('hashchange', { oldURL: e?.oldURL || location.href, newURL: to })); };
    setTimeout(() => setTimeout(() => afterNav(goOn), 0), 0);
  });
  return true;
}
// PNG, JPG ou WebP pelos primeiros bytes (o servidor confere de novo; o seletor só filtra pelo nome)
async function isWelcomeImage(f) {
  const b = new Uint8Array(await f.slice(0, 16).arrayBuffer()), t = (i, n) => String.fromCharCode(...b.slice(i, i + n));
  return (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) || (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || (t(0, 4) === 'RIFF' && t(8, 4) === 'WEBP');
}
// lápis de um bloco: largura e, no banner e no "Texto e imagem", a imagem (e o texto). Vale na página na hora; vai para o
// servidor no "Salvar alterações"
function blockEditor(b, intro, apply) {
  const info = BLOCKS[b.type], hasImg = b.type === 'banner' || b.type === 'about';
  let w = b.w, img = b.img || '', busy = false;
  const fallback = b.type === 'about' ? (b.text ?? intro ?? '') : '';
  const prev = h('div.wb-ed-img');
  const pick = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: async () => {
    const f = pick.files[0]; pick.value = ''; if (!f || busy) return;
    if (f.size > 12 * 1048576) return toast('Imagem muito grande (máx. 12 MB)', true);
    if (!await isWelcomeImage(f)) return toast('A imagem precisa ser PNG, JPG ou WebP', true);
    busy = true; drawImg('Enviando…');
    try { img = (await api('POST', `/upload?name=${encodeURIComponent(f.name)}`, f)).url || img; } catch (err) { toast(err.message, true); }
    busy = false; drawImg();
  } });
  const drawImg = (msg) => prev.replaceChildren(
    img ? h('img', { src: imgUrl(img, 480), alt: '' }) : h('span.onb-muted', msg || 'Sem imagem'),
    h('span.wb-ed-btns', h('button.btn.sm', { type: 'button', disabled: busy, onclick: () => pick.click() }, icon('upload', 14), img ? 'Trocar imagem' : 'Escolher imagem'),
      img && h('button.btn.sm.grey', { type: 'button', disabled: busy, onclick: () => { img = ''; drawImg(); } }, 'Tirar imagem')), msg && img && h('small', msg));
  drawImg();
  const ta = b.type === 'about' && h('textarea.wb-ed-text', { rows: 6, maxLength: 1000, value: fallback, placeholder: 'Conte quem é a turma, o que rola aqui e por onde começar' });
  const widths = h('div.wb-ed-w', { role: 'radiogroup', 'aria-label': 'Largura' }, [['full', 'Inteira'], ['half', 'Metade']].map(([k, label]) =>
    h('label', h('input', { type: 'radio', name: 'wb-w', value: k, checked: w === k, onchange: () => { w = k; } }), label)));
  const body = h('div.wb-ed',
    b.type !== 'about' && h('div.f', h('b', 'Largura'), widths, h('small.onb-muted', 'No celular, todo bloco ocupa a largura toda.')),
    hasImg && h('div.f', h('b', b.type === 'banner' ? 'Imagem' : 'Banner (opcional, em cima do texto)'), prev, pick, h('small.onb-muted', 'PNG, JPG ou WebP, até 12 MB.')),
    ta && h('label.f', h('b', 'Texto'), ta),
    !hasImg && h('p.onb-muted', `O conteúdo do bloco "${info.name}" é automático: ${info.desc.toLowerCase()}.`));
  modal(info.name, 'Mudanças valem ao tocar em "Salvar alterações" na página.', body, [
    { label: 'Cancelar', cls: 'link' },
    { label: 'Aplicar', fn: () => { if (busy) return false; const x = { type: b.type, w }; if (hasImg && img) x.img = img; if (ta && (b.text != null || ta.value !== fallback)) x.text = ta.value.trim(); apply(x); } },
  ]);
}

export function renderWelcome(main, gid) {
  const g = guild(gid), root = h('div#onbview');
  main.replaceChildren(root);
  setLeaveGuard(guardLeave);
  if (edit && edit.gid !== gid) edit = null;
  const top = h('div#topbar', h('span.hash', icon('home', 24)), h('span', 'Boas-vindas'), h('span.topic', g?.name || ''));
  let st = fresh(gid), picks = null, accepted = false, rulesOpen = false; // rulesOpen: o cartão compacto das regras aberto
  // sem botão "Concluir" (pedido do usuário): marcar "Li e aceito as regras" e cada opção escolhida já salvam, pela mesma
  // chamada de antes (POST …/onboarding/complete: aceite, respostas e cargos; conta como concluída e a página não reabre
  // sozinha). Com regras obrigatórias ainda não aceitas o servidor recusa: as escolhas ficam aqui e vão junto com o aceite.
  // Um pedido por vez; o que mudar enquanto um está indo sai logo depois, com as escolhas mais novas
  let saving = false, again = false, seen = false; // seen: a página já foi vista (salva sozinha uma vez só, sem repetir se falhar)
  const save = async () => {
    const c = st?.config; if (!c?.enabled) return;
    if (c.require_rules && c.rules.length && !st.me?.rules_at && !accepted) return;
    if (saving) { again = true; return; }
    saving = true;
    try {
      do {
        again = false;
        const answers = Object.fromEntries(Object.entries(picks || {}).map(([k, v]) => [k, [...v]]));
        const r = await tryApi('POST', `/guilds/${gid}/onboarding/complete`, { rules: !!st.me?.rules_at || accepted, answers });
        if (!r) break;
        st = { ...st, me: r.me }; ST.set(gid, st); document.querySelector('#side-list .onb-row')?.classList.remove('pending');
        const got = (r.added || []).map(id => g.roles.find(x => x.id === id)?.name).filter(Boolean);
        if (got.length) toast((got.length === 1 ? 'Você ganhou o cargo ' : 'Você ganhou os cargos ') + got.join(', '));
      } while (again);
    } finally { saving = false; }
    draw();
  };
  // o que está rolando chega depois, sem segurar a página: jogos da turma, próximo evento, clipe da semana
  const hub = { pop: undefined, card: null, event: null, clip: null, podium: null, hl: null };
  // acontecendo agora: quem está em call (só as salas que a pessoa vê), com o botão de entrar, e os canais com conversa nos
  // últimos 30 min (destaques, server/highlights.js: quantas mensagens e pessoas, sem nomes); vazio, o bloco some
  const callBlock = () => {
    if (!g) return null;
    const rooms = g.channels.filter(ch => ch.type === 2 && chVisible(ch)).map(ch => ({ ch, vs: roomVoice(ch.id) })).filter(x => x.vs.length);
    const live = (hub.hl?.live || []).map(x => ({ x, ch: channelById(x.channel_id) || S.posts.get(x.channel_id) })).filter(({ ch }) => ch && chVisible(ch));
    return (rooms.length > 0 || live.length > 0) && h('section.onb-sec', { 'aria-labelledby': 'onb-call-h' }, h('div.onb-sech', h('h2#onb-call-h', 'Acontecendo agora')),
      live.length > 0 && h('div.onb-live', live.map(({ x, ch }) => h('button.onb-ch', { type: 'button', 'data-k': 'live:' + ch.id, onclick: () => go(gid, ch.id) }, chIcon(ch, 18),
        h('span.onb-cht', h('b', chLabel(ch.id)), h('small', { title: 'Nos últimos 30 minutos' }, `${people(x.messages, 'mensagem', 'mensagens')} · ${people(x.people, 'pessoa', 'pessoas')} · 30 min`)), icon('chevr', 16)))),
      rooms.length > 0 && h('div.onb-calls', rooms.map(({ ch, vs }) => {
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
  // destaques (server/highlights.js): a moderação destacou ou tirou (HIGHLIGHTS_UPDATE) e, com a página aberta, a cada minuto
  const loadHl = () => { if (!g || !canViewGuild(g) || !root.isConnected) return; api('GET', `/guilds/${gid}/highlights`).then(r => {
    for (const m of [...r.featured, ...r.top]) if (m.author && !S.users.has(m.author_id)) S.users.set(m.author_id, m.author);
    hub.hl = r; (S.hl ||= new Map()).set(gid, new Set(r.featured.map(x => x.id))); draw();
  }, () => { }); };
  const onHl = (e) => { if (!root.isConnected) return document.removeEventListener('rs-highlights', onHl); if (e.detail?.guild_id === gid) loadHl(); };
  document.addEventListener('rs-highlights', onHl);
  const hlTimer = setInterval(() => { if (!root.isConnected) clearInterval(hlTimer); else if (!edit && !document.hidden) loadHl(); }, 60e3);
  // nome do canal (ou do post do fórum) e o texto da mensagem num cartão: menções e emojis viram texto, sem formatação
  const chLabel = (cid) => { const ch = channelById(cid); if (ch) return chName(ch); const p = S.posts.get(cid); return p?.name || 'post do fórum'; };
  const snippet = (m) => {
    if (m.hidden) return 'Mensagem com spoiler: abra para ver';
    let t = (m.content || '').replace(/<@!?(\d+)>/g, (_, id) => '@' + user(id).display_name).replace(/<@&(\d+)>/g, (_, id) => '@' + (g.roles.find(r => r.id === id)?.name || 'cargo'))
      .replace(/<#(\d+)>/g, (_, id) => '#' + (channelById(id)?.name || 'canal')).replace(/<a?:(\w+):\d+>/g, ':$1:').trim();
    if (!t && m.attachments?.length) t = m.attachments.length === 1 ? 'Enviou 1 anexo' : `Enviou ${m.attachments.length} anexos`;
    return t.length > 220 ? t.slice(0, 220) + '…' : t;
  };
  const openMsg = (m) => { const to = `#/${gid}/${m.channel_id}/${m.id}`; if (!mobileGo(to)) location.hash = to; };
  const until = (t) => new Date(t).toLocaleString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const msgCard = (m, foot) => h('button.onb-hl', { type: 'button', 'data-k': 'hl:' + m.id, 'aria-label': `Abrir a mensagem de ${user(m.author_id).display_name} em ${chLabel(m.channel_id)}`, onclick: () => openMsg(m) },
    h('span.onb-hl-av', avatar(user(m.author_id), 32, { status: false })),
    h('span.onb-hl-b', h('span.onb-hl-h', h('b', user(m.author_id).display_name), h('small', 'em ' + chLabel(m.channel_id))), h('span.onb-hl-t', snippet(m)), foot && h('small.onb-hl-f', foot)));
  // o servidor mudou (banner, ícone, nome; gateway.js GUILD_UPDATE): a capa aberta acompanha, sem sair e voltar
  const onGuild = (e) => { if (!root.isConnected) return document.removeEventListener('rs-guild-updated', onGuild); if (e.detail?.id === gid) draw(); };
  document.addEventListener('rs-guild-updated', onGuild);
  // ---- edição dos blocos (o rascunho fica em edit, fora da tela)
  let addOpen = false, live = '', wSaving = false, dragging = false, drawLater = false;
  const broken = new Set(); // imagens de bloco que não abriram: o membro não vê o bloco
  const move = (i, d) => {
    const j = i + d; if (!edit || j < 0 || j >= edit.blocks.length || edit.blocks[j].type === 'about' || edit.blocks[i].type === 'about') return;
    const [b] = edit.blocks.splice(i, 1); edit.blocks.splice(j, 0, b); live = `${BLOCKS[b.type].name}: posição ${j + 1} de ${edit.blocks.length}`; draw();
  };
  const penBlock = (t) => {
    const b = edit?.blocks.find(x => x.type === t); if (!b) return;
    blockEditor(b, st.config.enabled ? st.config.intro : '', (x) => { const k = edit?.blocks.findIndex(y => y.type === t) ?? -1; if (k >= 0) { edit.blocks[k] = x; draw(); } });
  };
  const addBlock = (t) => {
    edit.blocks.push({ type: t, w: BLOCKS[t].w }); addOpen = false; live = `Bloco ${BLOCKS[t].name} adicionado no fim`; draw();
    const pen = root.querySelector(`[data-k="pen:${t}"]`); pen?.focus({ preventScroll: true }); pen?.scrollIntoView?.({ block: 'nearest' });
    if (t === 'banner' || t === 'about') penBlock(t);
  };
  const saveBlocks = async () => {
    if (!edit || wSaving) return; wSaving = true; draw();
    try {
      const r = await api('PUT', `/guilds/${gid}/onboarding/welcome`, { blocks: edit.blocks });
      st = { ...st, welcome: r.blocks, v: r.onboarding?.v ?? st.v }; ST.set(gid, st); if (r.onboarding) g.onboarding = r.onboarding;
      if (edit?.gid === gid) { edit.blocks = savedBlocks(st); edit.base = JSON.stringify(edit.blocks); }
      live = 'Página salva'; toast('Página salva');
    } catch (e) { toast(e.message, true); }
    wSaving = false; draw();
  };
  const exitEdit = async () => {
    if (wDirty() && !await confirmBox('Descartar as alterações?', 'As mudanças nos blocos ainda não foram salvas.', 'Descartar')) return;
    edit = null; addOpen = false; draw(); root.querySelector('[data-k="edit-page"]')?.focus({ preventScroll: true });
  };
  // arrastar pela alça (mouse, toque ou caneta); a posição nova vale ao soltar. Perto da borda, a página rola
  const startDrag = (e, type) => {
    if (!edit || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const handle = e.currentTarget, from = handle.closest('.wb-block'), grid = from?.parentElement, sc = root.querySelector('.cbody'); if (!grid || !sc) return;
    e.preventDefault(); try { handle.setPointerCapture(e.pointerId); } catch { /* sem captura: segue pelos eventos da alça */ }
    dragging = true; from.classList.add('dragging'); grid.classList.add('sorting');
    let target = null, after = false;
    const clear = () => grid.querySelectorAll('.drop-before, .drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
    const onMove = (ev) => {
      clear(); target = null;
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.wb-block');
      if (el && el !== from && el.parentElement === grid) {
        const r = el.getBoundingClientRect();
        after = el.classList.contains('half') ? ev.clientX > r.left + r.width / 2 : ev.clientY > r.top + r.height / 2;
        target = el; el.classList.add(after ? 'drop-after' : 'drop-before');
      }
      const sr = sc.getBoundingClientRect();
      if (ev.clientY < sr.top + 56) sc.scrollTop -= 16; else if (ev.clientY > sr.bottom - 56) sc.scrollTop += 16;
    };
    const onEnd = (ev) => {
      for (const [k, f] of [['pointermove', onMove], ['pointerup', onEnd], ['pointercancel', onEnd]]) handle.removeEventListener(k, f);
      clear(); from.classList.remove('dragging'); grid.classList.remove('sorting'); dragging = false;
      const i = edit && ev.type === 'pointerup' && target ? edit.blocks.findIndex(b => b.type === type) : -1;
      if (i >= 0) {
        const [b] = edit.blocks.splice(i, 1); let k = edit.blocks.findIndex(x => x.type === target.dataset.type);
        k = k < 0 ? edit.blocks.length : k + (after ? 1 : 0);
        edit.blocks.splice(k, 0, b); live = `${BLOCKS[type].name}: posição ${k + 1} de ${edit.blocks.length}`;
      }
      if (i >= 0 || drawLater) { drawLater = false; draw(); root.querySelector(`[data-k="drag:${type}"]`)?.focus({ preventScroll: true }); }
    };
    for (const [k, f] of [['pointermove', onMove], ['pointerup', onEnd], ['pointercancel', onEnd]]) handle.addEventListener(k, f);
  };
  const draw = () => {
    if (!root.isConnected) return;
    if (dragging) { drawLater = true; return; } // redesenhar no meio do arraste soltaria o bloco: espera soltar
    if (!st || !g) { root.replaceChildren(top, h('div.cbody', h('div.onb', h('p.onb-muted', 'Carregando…')))); return; }
    const c = st.config, me = st.me || {}, on = !!c.enabled;
    // edição aberta e a versão salva mudou (outro admin salvou, recarregou): sem mudanças aqui, segue a nova; com mudanças,
    // ficam as daqui e "Desfazer" volta para a nova (quem salvar por último vale)
    if (edit?.gid === gid) {
      if (!st.can_edit) edit = null;
      else { const nb = JSON.stringify(savedBlocks(st)); if (nb !== edit.base) { if (!wDirty()) edit.blocks = savedBlocks(st); edit.base = nb; } }
    }
    const editing = edit?.gid === gid;
    picks ||= Object.fromEntries(c.questions.map(q => [q.id, new Set(me.answers?.[q.id] || [])]));
    const rulesOk = !!me.rules_at || accepted, needRules = on && c.require_rules && c.rules.length > 0;
    const vis = (id) => { const ch = channelById(id); return ch && ch.guild_id === gid && chVisible(ch) ? ch : null; };
    // canais: os recomendados para todos + os das opções escolhidas (sem repetir); só com a central ligada
    const recIds = [...new Set([...c.channels, ...c.questions.flatMap(q => q.options.filter(o => picks[q.id]?.has(o.id)).flatMap(o => o.channels))])];
    const recs = on ? recIds.map(vis).filter(Boolean) : [];
    const members = g.members?.size || 0, online = g.members ? [...g.members.keys()].filter(u => { const s = user(u)?.status; return s && s !== 'offline' && s !== 'invisible'; }).length : 0;

    // capa: banner, ícone, nome, "Convidar" (só para quem pode convidar) e, embaixo, numa linha compacta,
    // online, membros e desde quando
    const since = sinceText(gid);
    const facts = h('ul.onb-facts', { 'aria-label': 'Sobre o servidor' },
      h('li', h('i.onb-on', { 'aria-hidden': 'true' }), h('b', String(online)), ' online'),
      h('li', icon('users', 14), h('b', String(members)), members === 1 ? ' membro' : ' membros'),
      since && h('li', { title: 'No Resenha desde ' + sinceLong(gid) }, icon('calendar', 14), since));
    // "Editar capa" (dono e admins): abre a edição dos blocos aqui mesmo
    const editBtn = st.can_edit && !editing && h('button.btn.onb-editcap', { type: 'button', 'data-k': 'edit-page', onclick: () => { const b = savedBlocks(st); edit = { gid, blocks: b, base: JSON.stringify(b) }; addOpen = false; draw(); root.querySelector('.wb-grid')?.scrollIntoView?.({ block: 'nearest' }); } }, icon('edit', 16), 'Editar capa');
    const hero = h('header.onb-hero' + (g.banner ? '.has-banner' : ''), g.banner && { style: { backgroundImage: `url("${String(imgUrl(g.banner, 960)).replace(/["\\\n]/g, encodeURIComponent)}")` } },
      editBtn,
      h('div.onb-hero-in',
        h('div.onb-gicon', g.icon ? h('img', { src: imgUrl(g.icon, 96), alt: '' }) : g.name.split(/\s+/).map(w => w[0]).join('').slice(0, 3)),
        h('div.onb-hero-t', h('small', 'Boas-vindas a'), h('h1', g.name), facts),
        canInvite(g) && h('button.btn.onb-invite', { type: 'button', 'data-k': 'invite', onclick: () => import('./rail.js').then(m => m.inviteModal(g)) }, icon('invite', 16), 'Convidar')));
    // banner que não abre (arquivo sumido ou que não é imagem): volta a capa padrão em vez de um fundo quebrado
    if (g.banner) { const probe = new Image(); probe.onerror = () => { hero.classList.remove('has-banner'); hero.style.backgroundImage = ''; }; probe.src = imgUrl(g.banner, 960); }

    // central ligada: apresentação, regras (com o aceite) e perguntas
    // (a apresentação agora é o bloco "Texto e imagem", logo acima)
    const steps = [];
    // regras: quem ainda não aceitou vê todas, com o aceite. Quem já aceitou (rules_at, guardado no servidor: vale depois de
    // recarregar e em outro aparelho) vê um cartão compacto, que abre para reler, sem pedir o aceite de novo
    const ruleList = (id) => h('ol.onb-rules', id ? { id } : null, c.rules.map((r, i) => h('li.onb-rule', h('span.onb-n', { 'aria-hidden': 'true' }, String(i + 1)), h('span', r))));
    // quem aceitou agora, nesta página, continua vendo a lista (marcada): virar o cartão compacto logo depois de salvar pularia a tela
    if (on && c.rules.length && (!me.rules_at || accepted)) steps.push(h('section#onb-rules.onb-sec', { tabIndex: -1, 'aria-labelledby': 'onb-rules-h' },
      h('div.onb-sech', h('h2#onb-rules-h', 'Regras'), needRules && h('span.onb-tag', 'Obrigatório')),
      ruleList(),
      h('label.onb-accept' + (rulesOk ? '.on' : ''), h('input', { type: 'checkbox', 'data-k': 'accept', checked: rulesOk, disabled: !!me.rules_at, onchange: (e) => { accepted = e.target.checked; draw(); if (accepted) save(); } }),
        h('span', 'Li e aceito as regras'))));
    const rulesMini = on && c.rules.length > 0 && !!me.rules_at && !accepted && h('section#onb-rules.onb-sec.onb-rules-mini' + (rulesOpen ? '.open' : ''), { tabIndex: -1, 'aria-labelledby': 'onb-rules-h' },
      h('div.onb-mini-head', h('span.onb-res-ic', icon('shield', 20)),
        h('span.onb-mini-t', h('h2#onb-rules-h', 'Regras'), h('small', `${people(c.rules.length, 'regra', 'regras')} · você aceitou em ${new Date(me.rules_at).toLocaleDateString('pt-BR')}`)),
        h('button.btn.sm.grey', { type: 'button', 'data-k': 'rules-toggle', 'aria-expanded': String(rulesOpen), 'aria-controls': 'onb-rules-list', onclick: () => { rulesOpen = !rulesOpen; draw(); } }, rulesOpen ? 'Fechar' : 'Reler as regras')),
      rulesOpen && ruleList('onb-rules-list'));
    if (rulesMini) steps.push(rulesMini);
    if (on) for (const q of c.questions) steps.push(h('section.onb-sec',
      h('div.onb-sech', h('h2', q.title), h('small', q.multi ? 'Escolha quantas quiser' : 'Escolha uma')),
      h('div.onb-opts', { role: 'group', 'aria-label': q.title }, q.options.map(o => {
        const sel = picks[q.id].has(o.id);
        return h('button.onb-opt' + (sel ? '.on' : ''), { type: 'button', 'data-k': `opt:${q.id}:${o.id}`, 'aria-pressed': String(sel), onclick: () => { const s = picks[q.id]; if (sel) s.delete(o.id); else { if (!q.multi) s.clear(); s.add(o.id); } draw(); save(); } },
          o.emoji && h('span.onb-emo', { 'aria-hidden': 'true' }, o.emoji), h('span.onb-ot', h('b', o.label), o.desc && h('small', o.desc)), h('span.onb-check', { 'aria-hidden': 'true' }, icon('check', 14)));
      }))));
    if (recs.length) steps.push(h('section.onb-sec',
      h('div.onb-sech', h('h2', 'Canais para você'), h('small', c.questions.length ? 'Mudam com o que você escolher' : '')),
      h('div.onb-chans', recs.map(ch => h('button.onb-ch', { type: 'button', 'data-k': 'rec:' + ch.id, onclick: () => go(gid, ch.id) }, chIcon(ch, 18), h('span.onb-cht', h('b', chName(ch)), ch.topic && h('small', ch.topic)), icon('chevr', 16))))));


    // quem está em call agora: num espaço próprio, que se redesenha sozinho quando alguém entra ou sai (callBlock)
    const callSec = h('div.onb-callslot', callBlock());
    // destaques: o que a moderação destacou (com o prazo) e as mais reagidas da semana; sem nada, as seções somem
    const hl = hub.hl, featSec = hl?.featured.length > 0 && h('section.onb-sec', { 'aria-labelledby': 'onb-feat-h' }, h('div.onb-sech', h('h2#onb-feat-h', 'Em destaque'), h('small', 'Escolhido pela moderação')),
      h('div.onb-hls', hl.featured.map(m => msgCard(m, 'Em destaque até ' + until(m.until)))));
    const topSec = hl?.top.length > 0 && h('section.onb-sec', { 'aria-labelledby': 'onb-top-h' }, h('div.onb-sech', h('h2#onb-top-h', 'Mais reagidas da semana')),
      h('div.onb-hls', hl.top.map(m => msgCard(m, people(m.score, 'reação', 'reações')))));
    // próximo evento, com Vou / Talvez / Não vou (events.js)
    const evSec = hub.event && h('section.onb-sec', { 'aria-labelledby': 'onb-ev-h' }, h('div.onb-sech', h('h2#onb-ev-h', 'Próximo evento'), h('button.btn.link.sm', { type: 'button', 'data-k': 'events', onclick: () => go(gid, 'events') }, 'Ver todos')),
      eventCard(hub.event, { compact: true }));
    // clipe da semana deste servidor (server/routes/clips.js /clip-week)
    const clip = hub.clip, thumb = clip && thumbUrl(clip.url);
    const clipSec = clip && h('section.onb-sec', { 'aria-labelledby': 'onb-clip-h' }, h('div.onb-sech', h('h2#onb-clip-h', 'Clipe da semana')),
      h('button.onb-clip', { type: 'button', 'data-k': 'clip', 'aria-label': `Assistir ao clipe ${clip.title || ''} de ${user(clip.author_id).display_name}`, onclick: () => clipsMod.call('openClip', clip.id) },
        h('span.onb-clip-th', thumb && h('img', { src: thumb, alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }), h('span.onb-clip-play', icon('play', 20)), h('span.onb-clip-dur', `${clip.secs || 0}s`)),
        h('span.onb-clip-t', h('b', clip.title || 'Clipe'), h('small', user(clip.author_id).display_name + (clip.stats?.views ? ' · ' + people(clip.stats.views, 'visualização', 'visualizações') : '')))));

    // jogos populares (activity.js → popularGamesCard; GET /popular-games): só quem deixa todo mundo daqui ver a atividade
    const gamesSec = hub.pop && hub.card ? hub.card(hub.pop)
      : h('section.onb-sec', { 'aria-labelledby': 'onb-games-h' }, h('div.onb-sech', h('h2#onb-games-h', 'Jogos populares')), h('p.onb-muted', hub.pop === null ? 'Não deu para carregar os jogos.' : 'Carregando…'));
    // blocos: o conteúdo de cada um; null = o membro não vê (na edição fica um aviso no lugar)
    const sees = canViewGuild(g); // servidor privado sem cargo (#135): jogos e pódio vêm do que rola nos canais, não aparecem
    const content = (b) => {
      const img = b.img && !broken.has(b.img) && h('img', { src: imgUrl(b.img, b.w === 'half' ? 560 : 1080), alt: '', decoding: 'async', onerror: () => { broken.add(b.img); draw(); } });
      return img ? h('div.wb-banner', img) : null;
    };
    const emptyNote = (b) => b.type === 'banner' ? (b.img ? 'A imagem não abre (o arquivo sumiu ou não é imagem). Use o lápis para escolher outra.' : 'Sem imagem: use o lápis para escolher uma PNG, JPG ou WebP. Até lá, os membros não veem este bloco.')
      : 'Sem texto nem imagem: use o lápis para escrever. Até lá, os membros não veem este bloco.';
    const list = editing ? edit.blocks : savedBlocks(st);
    const shown = list.map((b, i) => ({ b, i, el: b.type !== 'about' && content(b) })).filter(x => x.b.type !== 'about' && (x.el || editing)), n = shown.length;
    // metade só com par ao lado; sem par, ocupa a linha toda (sem buraco na grade)
    for (let k = 0; k < shown.length; k++) { const x = shown[k], y = shown[k + 1]; if (x.b.w === 'half' && y?.b.w === 'half') { x.half = y.half = true; k++; } }
    const blockEl = ({ b, i, el, half }, gi) => {
      const info = BLOCKS[b.type];
      const tools = editing && h('div.wb-tools',
        h('button.wb-tool.wb-drag', { type: 'button', 'data-k': 'drag:' + b.type, 'aria-label': `Mover o bloco ${info.name} (setas para cima e para baixo)`, title: 'Arraste para mudar a posição', onpointerdown: (e) => startDrag(e, b.type), onkeydown: (e) => { const d = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); move(i, d); } } }, icon('drag', 18)),
        h('button.wb-tool.wb-up', { type: 'button', 'data-k': 'up:' + b.type, disabled: gi === 0, 'aria-label': `Subir o bloco ${info.name}`, onclick: () => move(i, -1) }, icon('chevup', 18)),
        h('button.wb-tool.wb-down', { type: 'button', 'data-k': 'down:' + b.type, disabled: gi === n - 1, 'aria-label': `Descer o bloco ${info.name}`, onclick: () => move(i, 1) }, icon('chevdown', 18)),
        h('span.wb-name', icon(info.ic, 16), h('b', info.name), h('small', b.w === 'half' ? 'Metade' : 'Inteira')),
        h('button.wb-tool.wb-pen', { type: 'button', 'data-k': 'pen:' + b.type, 'aria-label': `Editar o bloco ${info.name}`, title: 'Editar', onclick: () => penBlock(b.type) }, icon('edit', 16)),
        h('button.wb-tool.wb-del', { type: 'button', 'data-k': 'del:' + b.type, 'aria-label': `Remover o bloco ${info.name}`, title: 'Remover', onclick: () => { edit.blocks.splice(i, 1); live = `Bloco ${info.name} removido`; draw(); root.querySelector('[data-k="add"]')?.focus(); } }, icon('trash', 16)));
      return h('div.wb-block' + (half ? '.half' : '') + (editing ? '.editing' : ''), { 'data-key': 'wb:' + b.type, 'data-type': b.type }, tools,
        el || h('div.wb-empty', icon(info.ic, 22), h('span', h('b', info.name), h('small', emptyNote(b)))));
    };
    const grid = shown.length > 0 && h('div.wb-grid', shown.map((x, k) => blockEl(x, k)));
    // topo fixo: Pódio à esquerda (largo) e Jogos populares à direita; sozinho, ocupa a linha; tela estreita: um embaixo do outro
    // (menos de 3 pessoas: o servidor manda o pódio vazio e ele não aparece)
    const podSec = sees && podiumCard(gid, hub.podium, { gi: hub.gi, gt: hub.gt, redraw: draw });
    // "Sobre nós" embaixo dos Jogos populares: banner opcional (sem imagem, ou imagem que não abre, some) e o texto; sem os
    // dois, o membro não vê o cartão (na edição fica o aviso e o lápis)
    const ab = list.find(b => b.type === 'about'), abImg = ab?.img && !broken.has(ab.img) && h('img', { src: imgUrl(ab.img, 720), alt: '', decoding: 'async', onerror: () => { broken.add(ab.img); draw(); } });
    const abText = ab ? ab.text ?? (on ? c.intro : '') : '';
    const aboutSec = ab && (abImg || abText || editing) && h('section.onb-sec.onb-about', { 'aria-labelledby': 'onb-about-h', 'data-key': 'wb:about' },
      h('div.pg-head', h('span.pg-ic', { 'aria-hidden': 'true' }, icon('heart', 16)), h('h2#onb-about-h', 'Sobre nós'),
        editing && h('button.wb-tool.wb-pen', { type: 'button', 'data-k': 'pen:about', 'aria-label': 'Editar o cartão Sobre nós', title: 'Editar', onclick: () => penBlock('about') }, icon('edit', 16))),
      abImg && h('div.onb-about-img', abImg),
      abText ? h('p.onb-intro', abText) : !abImg && h('p.onb-muted', 'Sem texto nem imagem: use o lápis para escrever. Até lá, os membros não veem este cartão.'));
    const col = (sees && gamesSec) || aboutSec ? h('div.onb-col', sees && gamesSec, aboutSec) : null;
    const top2 = (podSec || col) && h('div.onb-top2', podSec, col);
    // edição: "Adicionar bloco" (os tipos que não estão na página) e a barra de salvar, presa embaixo
    const missing = Object.keys(BLOCKS).filter(t => !list.some(b => b.type === t));
    const editArea = editing ? [
      h('div.wb-add',
        h('button.btn.grey.wb-addbtn', { type: 'button', 'data-k': 'add', disabled: !missing.length, 'aria-expanded': String(addOpen && missing.length > 0), title: missing.length ? '' : 'Todos os blocos já estão na página', onclick: () => { addOpen = !addOpen; draw(); } }, icon('plus', 16), 'Adicionar bloco'),
        addOpen && missing.length > 0 && h('div.wb-addlist', { role: 'group', 'aria-label': 'Blocos para adicionar' }, missing.map(t => h('button.wb-addopt', { type: 'button', 'data-k': 'add:' + t, onclick: () => addBlock(t) },
          h('span.onb-res-ic', icon(BLOCKS[t].ic, 18)), h('span.wb-addt', h('b', BLOCKS[t].name), h('small', BLOCKS[t].desc)))))),
      h('p.onb-muted.wb-note', 'O Pódio, os Jogos populares e o Sobre nós ficam fixos no topo (o lápis do Sobre nós fica no cartão). Regras, perguntas, destaques e o que está rolando (call, evento e clipe) ficam embaixo dos blocos e não mudam aqui.'),
      h('div.wb-bar', { role: 'region', 'aria-label': 'Edição da página' },
        h('span.wb-state', { role: 'status' }, wSaving ? 'Salvando…' : wDirty() ? 'Alterações não salvas' : 'Tudo salvo'),
        h('button.btn.link', { type: 'button', 'data-k': 'undo', disabled: !wDirty() || wSaving, onclick: () => { edit.blocks = savedBlocks(st); addOpen = false; live = 'Voltou para a última versão salva'; draw(); } }, 'Desfazer'),
        h('button.btn.grey', { type: 'button', 'data-k': 'exit', disabled: wSaving, onclick: exitEdit }, 'Sair da edição'),
        h('button.btn.wb-save', { type: 'button', 'data-k': 'save', disabled: !wDirty() || wSaving, onclick: saveBlocks }, 'Salvar alterações')),
      h('div.wb-live', { 'aria-live': 'polite' }, live)] : [];

    const adminBar = st.can_edit && !editing && h('div.onb-admin', icon('eye', 16),
      h('span', on ? 'Você está vendo como um membro novo vê.' : 'A central está desligada: a página mostra a capa e o que está rolando, sem apresentação, regras e perguntas.'),
      h('button.btn.sm.grey', { type: 'button', 'data-k': 'edit', onclick: () => editHere(gid) }, on ? 'Editar central' : 'Configurar central'));
    // redesenhar não pode levar a página para o topo (marcar o aceite das regras ou uma opção pulava a tela) nem tirar o foco
    const keep = root.querySelector('.cbody')?.scrollTop || 0;
    // ordem: capa, blocos, regras e perguntas, o que está rolando. Editando: capa, blocos, "Adicionar bloco" e a barra de salvar
    keepFocus(root, () => root.replaceChildren(top, h('div.cbody', h('div.onb.onb-hub' + (editing ? '.wb-editing' : ''), adminBar, hero, top2, grid,
      ...(editing ? editArea : [...steps, featSec, callSec, topSec, evSec, clipSec])))));
    if (keep) root.querySelector('.cbody').scrollTop = keep;
    // sem perguntas e sem regras obrigatórias para aceitar não há o que escolher: ver a página já conta como concluída
    // (antes era o "Concluir"), senão ela reabriria sozinha a cada sessão
    if (on && !me.done_at && !needRules && !c.questions.length && !seen) { seen = true; save(); }
  };
  draw();
  if (!st) loadOnb(gid, true).then(r => { st = r; draw(); });
  if (!g || !canViewGuild(g)) return; // servidor privado sem cargo: o servidor recusa jogos, eventos e clipes (sem avisos de erro)
  const act = import('./activity.js').catch(() => null); // os ícones e nomes dos jogos (pódio e Jogos populares)
  podiumOf(gid, { fresh: true }).then(async data => { const m = await act; hub.gi = m?.gameIcon; hub.gt = m?.gameTitle; hub.podium = data; draw(); });
  tryApi('GET', `/guilds/${gid}/popular-games`).then(async r => {
    hub.card = (await act)?.popularGamesCard || null;
    hub.pop = r || null; draw();
  });

  tryApi('GET', `/guilds/${gid}/events`).then(r => {
    for (const u of r?.users || []) if (!S.users.has(u.id)) S.users.set(u.id, u);
    hub.event = (r?.events || []).find(e => e.status === 'scheduled' || e.status === 'live') || null; if (hub.event) draw();
  });
  tryApi('GET', `/guilds/${gid}/clip-week`).then(r => { hub.clip = r?.clip || null; if (hub.clip) draw(); });
  loadHl();
}
const editHere = (gid) => import('./nav.js').then(m => m.openSettings('server', { gid, page: 'onboarding', go }));

// ---------------------------------------------------------------- editor (configurações do servidor)
export function onboardingPage(gid) {
  const g = guild(gid), box = h('div.onbcfg', h('h2', 'Boas-vindas'), h('p.onb-muted', 'Carregando…'));
  let c = null, dirty = false;
  const set = (fn) => { fn(); dirty = true; draw(); };
  // "Sobre nós": o banner fica no bloco about da página (PUT …/onboarding/welcome, salva na hora); o texto é a apresentação.
  // Texto próprio salvo no bloco (lápis da página) aparece aqui e segue igual ao daqui ao salvar
  let wel = null, abBusy = false;
  const aboutOf = () => (Array.isArray(wel) ? wel : WELCOME_DEFAULT).find(b => b.type === 'about');
  const putAbout = async (fn) => {
    const blocks = (Array.isArray(wel) ? wel : WELCOME_DEFAULT).map(b => ({ ...b }));
    let ab = blocks.find(b => b.type === 'about'); if (!ab) blocks.push(ab = { type: 'about', w: 'full' });
    fn(ab); const r = await api('PUT', `/guilds/${gid}/onboarding/welcome`, { blocks }); wel = r.blocks; ST.delete(gid);
  };
  const abImg = async (img) => {
    abBusy = true; draw();
    try { await putAbout(ab => { if (img) ab.img = img; else delete ab.img; }); toast(img ? 'Banner do Sobre nós salvo' : 'Banner do Sobre nós removido'); } catch (e) { toast(e.message, true); }
    abBusy = false; draw();
  };
  const abPick = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, 'data-k': 'about-file', onchange: async () => {
    const f = abPick.files[0]; abPick.value = ''; if (!f || abBusy) return;
    if (f.size > 12 * 1048576) return toast('Imagem muito grande (máx. 12 MB)', true);
    if (!await isWelcomeImage(f)) return toast('A imagem precisa ser PNG, JPG ou WebP', true);
    abBusy = true; draw();
    let url = null; try { url = (await api('POST', `/upload?name=${encodeURIComponent(f.name)}`, f)).url; } catch (e) { toast(e.message, true); }
    abBusy = false; if (url) await abImg(url); else draw();
  } });
  const aboutBanner = () => { const img = aboutOf()?.img; return h('div.onbcfg-ab',
    h('div.onbcfg-abimg', img ? h('img', { src: imgUrl(img, 480), alt: '' }) : h('span.onb-muted', 'Sem banner')),
    h('div.onbcfg-abbtns', h('button.btn.sm', { type: 'button', 'data-k': 'about-img', disabled: abBusy, onclick: () => abPick.click() }, icon('upload', 14), abBusy ? 'Enviando…' : img ? 'Trocar banner' : 'Escolher banner'),
      img && h('button.btn.sm.grey', { type: 'button', 'data-k': 'about-img-del', disabled: abBusy, onclick: () => abImg('') }, 'Remover banner')),
    abPick, h('small.onb-muted', 'PNG, JPG ou WebP, até 12 MB. Fica em cima do texto, no cartão "Sobre nós" da página Boas-vindas, e salva na hora. Sem banner, a imagem some.')); };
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
    if (r && aboutOf()?.text != null && aboutOf().text !== c.intro) await putAbout(ab => { ab.text = r.config.intro; }).catch(e => toast(e.message, true));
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
      h('p.onb-muted', 'A entrada do servidor, no topo da lista de canais: capa e o que está rolando. Com a central ligada, também apresentação, regras e perguntas que dão cargos e canais recomendados, e a página abre sozinha na primeira visita.'),
      h('div.card2', row('Ligar a central de boas-vindas', 'Desligada, a página continua com a capa e o que está rolando, mas sem apresentação, regras e perguntas, e as regras não são exigidas.', toggle(c.enabled, v => set(() => { c.enabled = v; })))),
      section('Sobre nós'),
      aboutBanner(),
      h('textarea.onbcfg-intro', { 'aria-label': 'Texto do Sobre nós',  value: c.intro, maxLength: 1000, rows: 4, placeholder: 'Conte do que é o servidor, quando o pessoal joga, o que esperar…', oninput: (e) => { c.intro = e.target.value; dirty = true; saveBtn.disabled = false; } }),
      section('Regras'),
      h('div.onbcfg-rules', c.rules.map((r, i) => h('div.onbcfg-rule', h('span.onb-n', String(i + 1)), input(r, 'Regra', v => { c.rules[i] = v; }, 300),
        h('button.ibtn', { type: 'button', title: 'Apagar regra', 'aria-label': 'Apagar regra', onclick: () => set(() => c.rules.splice(i, 1)) }, icon('x', 16))))),
      h('div.onbcfg-rbtns', c.rules.length < 16 && h('button.btn.link.sm', { type: 'button', onclick: () => set(() => c.rules.push('')) }, icon('plus', 14), 'Regra'),
        h('small.onb-muted', `${c.rules.length} de 16`)),
      c.rules.length < 16 && h('details.onbcfg-sample', h('summary', 'Regras de exemplo'), h('div.onbcfg-chips', SAMPLE_RULES.map(r => h('button.onbcfg-chip' + (c.rules.includes(r) ? '.on' : ''), { type: 'button', disabled: c.rules.includes(r), 'data-k': 'sample-rule',
        onclick: () => { if (c.rules.length < 16 && !c.rules.includes(r)) set(() => c.rules.push(r)); } }, icon('plus', 12), r)))),
      // limite de 20 para 16: as regras que passavam da 16ª ficaram guardadas e ocultas; o admin escolhe quais 16 mostrar
      c.rules_hidden?.length > 0 && h('div.onbcfg-over', { role: 'status' }, h('b', c.rules_pick ? 'Escolha quais regras mostrar' : 'Regras ocultas'),
        h('p.onb-muted', `O limite agora é de 16 regras. ${c.rules_pick ? `Este servidor tem ${c.rules.length + c.rules_hidden.length}: as que passavam da 16ª ficaram guardadas e ocultas (não aparecem para os membros nem entram no aceite). ` : 'As desmarcadas ficam guardadas e ocultas. '}Nada foi apagado e quem já aceitou continua valendo. Marque até 16 e salve.`),
        h('div.onbcfg-pick', [...c.rules.map(r => [r, true]), ...c.rules_hidden.map(r => [r, false])].map(([r, on]) => h('label.onbcfg-pickrow', h('input', { type: 'checkbox', checked: on, 'data-k': 'pick-rule',
          onchange: (e) => set(() => {
            const vis = new Set(c.rules); if (e.target.checked) { if (vis.size >= 16) { toast('Até 16 regras visíveis', true); return; } vis.add(r); } else vis.delete(r);
            const order = [...c.rules, ...c.rules_hidden]; c.rules = order.filter(x => vis.has(x)); c.rules_hidden = order.filter(x => !vis.has(x)); c.rules_pick = false;
          }) }), h('span', r))))),
      h('div.card2', row('Exigir aceite das regras para conversar', 'Até aceitar, a pessoa lê o servidor mas não manda mensagem. Quem gerencia o servidor não passa por isso.', toggle(c.require_rules, v => set(() => { c.require_rules = v; })))),
      section('Perguntas de interesse'),
      h('p.onb-muted', 'Cada opção pode dar cargos (só os abaixo do seu e sem permissões de moderação) e recomendar canais.'),
      ...c.questions.map(qCard),
      c.questions.length < 6 && h('button.btn.grey.sm', { type: 'button', onclick: () => set(() => c.questions.push({ id: rid(), title: '', multi: true, options: [{ id: rid(), label: '', emoji: '', desc: '', roles: [], channels: [] }] })) }, icon('plus', 14), 'Pergunta'),
      section('Canais recomendados para todos'),
      chips(chans(), c.channels, ch => [chIcon(ch, 14), chName(ch)], id => set(() => flip(c.channels, id))),
      h('div.onbcfg-foot', h('button.btn.grey', { type: 'button', onclick: () => { document.getElementById('settings')?._close?.(); go(gid, 'welcome'); } }, icon('eye', 16), 'Ver como membro'), saveBtn));
  };
  api('GET', `/guilds/${gid}/onboarding`).then(r => { c = structuredClone(r.config); c.resources ||= []; wel = r.welcome; if (aboutOf()?.text != null) c.intro = aboutOf().text; draw(); }).catch(e => box.replaceChildren(h('h2', 'Boas-vindas'), h('p.onb-muted', e.message)));
  return box;
}
// Para stage.js e userbar.js usarem as regras sem importar este arquivo (o import fixo prendia o activity.js a quase todo o app: static-vers-test).
S.rulesGate = { needsRules, rulesModal };
