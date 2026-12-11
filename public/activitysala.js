// Atividade social: ícone do jogo na sala de voz e o popup "Jogando agora". Usado por public/activity.js
import { S, api, toast, modal, tryApi } from './state.js';
import { sameGame, openGame, gameIcon, gameTitle, titleEl, steamIdOf, steamArt, steamArtByTitle } from './activityjogo.js';
import { h, icon, avatar } from './util.js';
import { knownGame, igdbImg, twitchCover } from './gamecatalog.js';
import { activityOf, platformName, uOf } from './activity.js';

// ---------------------------------------------------------------- ícone do jogo na sala de voz + popup "Jogando agora"
// Ao lado do nome de quem está jogando. Passando o mouse: popup com a imagem, o nome do jogo, o que está fazendo (quando
// a plataforma conta) e há quanto tempo, em tempo real. Clicar no ícone, na imagem ou no nome abre o popup do jogo.
const elapsed = (t) => { const s = Math.max(0, Math.floor((Date.now() - t) / 1000)), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60; return (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0'); };
let gameCard = null, gameCardTimer = null, gameCardTick = null;
export function hideGameCard() { clearTimeout(gameCardTimer); clearInterval(gameCardTick); gameCard?.remove(); gameCard = null; }
function showGameCard(anchor, uid) {
  hideGameCard();
  const a = activityOf(uid); if (!a) return;
  const mine = activityOf(S.me.id), same = uid !== S.me.id && mine && sameGame({ ...mine.game, platform: mine.platform }, a);
  const open = (e) => { hideGameCard(); openGame(a)(e); };
  const time = h('span.gc-time', elapsed(a.since));
  gameCard = h('div.gamecard', { role: 'dialog', 'aria-label': `Jogando ${a.game.title}`, onmouseleave: (e) => { if (!anchor.contains(e.relatedTarget)) hideGameCard(); } },
    h('div.gc-head', 'Jogando agora'),
    h('div.gc-row',
      h('button.gc-img', { title: `Sobre ${a.game.title}`, onclick: open }, gameIcon(a, 56)),
      h('div.gc-info',
        h('button.gc-title', { title: `Sobre ${gameTitle(a)}`, onclick: open }, titleEl(a)),
        a.state && h('div.gc-state', a.state),
        h('div.gc-badges', h('span.gc-badge.gc-play', { title: 'Tempo jogando' }, icon('gamepad', 12), time),
          a.platform !== 'pc' && h('span.gc-badge', platformName(a.platform))))),
    h('div.gc-btns',
      h('button.btn.sm.gc-btn', { onclick: open }, 'Sobre o jogo'),
      same && h('button.btn.grey.sm.gc-btn', { disabled: true, title: 'Você está jogando isto agora' }, 'Você também está jogando')));
  document.body.append(gameCard);
  const r = anchor.getBoundingClientRect(), cw = gameCard.offsetWidth, ch = gameCard.offsetHeight;
  gameCard.style.left = Math.max(8, Math.min(r.right + 10, innerWidth - cw - 8)) + 'px';
  gameCard.style.top = Math.max(8, Math.min(r.top - 12, innerHeight - ch - 8)) + 'px';
  gameCardTick = setInterval(() => { if (!gameCard?.isConnected) return hideGameCard(); time.textContent = elapsed(a.since); }, 1000);
}
// jogos que a galera do servidor mais joga (cabeçalho do servidor e cartão de convite), na ordem da nota do servidor
// (server/activity.js, guildScores: pessoas, horas em call e dias juntos, mais peso para a última semana): os primeiros
// ícones à vista (com a chama quando o jogo está bombando na semana) e "+N" com o resto; passar o mouse mostra o nome e
// quantos jogaram, clicar abre o jogo. list: GET /api/guilds/:id/games (ou o convite)
const ggTip = (x) => `${x.game.title} — ${x.players} ${x.players === 1 ? 'pessoa jogou' : 'pessoas jogaram'} 20 min ou mais nos últimos 30 dias` + (x.playing ? ` · ${x.playing} jogando agora` : '');
export function guildGamesRow(list, { size = 24, show = 5 } = {}) {
  if (!list?.length) return null;
  const btn = (x) => { const b = h('button.gg-game', { type: 'button', title: ggTip(x), 'aria-label': ggTip(x), onclick: openGame(x) }, gameIcon(x, size), x.hot && h('span.gg-hot', { title: 'Muita gente jogando nesta semana' }, icon('fire', 10)));
    return b; };
  const head = list.slice(0, list.length > show ? show - 1 : show), rest = list.slice(head.length);
  const more = rest.length > 0 && h('button.gg-game.gg-more', { type: 'button', title: rest.map(x => x.game.title).join(', '), 'aria-label': `Mais ${rest.length} jogos`,
    onclick: (e) => { e.stopPropagation(); const box = e.currentTarget.nextElementSibling; box.hidden = !box.hidden; } }, gameIcon(rest[0], size), h('span.gg-n', '+' + rest.length));
  const extra = rest.length > 0 && h('div.gg-extra', { hidden: true }, rest.map(x => h('button.gg-row', { type: 'button', title: ggTip(x), onclick: openGame(x) }, gameIcon(x, 20), titleEl(x, 'span'), h('small', String(x.players)))));
  return h('div.gg', { role: 'list', 'aria-label': 'Jogos que a galera mais joga' }, ...head.map(btn), more, extra);
}

// "Jogos populares" da página Boas-vindas (GET /api/guilds/:id/popular-games): grade de 4 colunas com a capa (a da
// biblioteca da Steam, em pé; sem ela, o ícone do jogo), o nome e quantas pessoas jogaram; atrás, a capa do 1º jogo
// esmaecida. Embaixo, o convite "Compartilhar atividade" (só para quem não aparece na lista) e o resumo dos 7 dias com
// até 3 rostos e "+N". Contagens e rostos já vêm do servidor só com quem deixa todo mundo do servidor ver a atividade.
// capa e arte guardadas pelo servidor (server/gameart.js: busca no IGDB com cache, ou a troca manual do administrador), em
// lote. steam=true: jogo da Steam, o servidor só devolve a troca manual (não busca no IGDB)
const gart = new Map(); let gartQ = [], gartTimer = 0;
const igdbFiles = new Set(); // imagens do servidor que vieram do IGDB (para o crédito)
function gameArt(title, steam = false) {
  const t = String(title || '').replace(/[™®]/g, '').replace(/\s+/g, ' ').trim(); if (t.length < 2 || t.length > 80 || t.includes('|')) return Promise.resolve(null);
  const k = (steam ? 's:' : 't:') + t, c = gart.get(k); if (c) return c;
  const p = new Promise(res => gartQ.push({ k, t, steam, res })); gart.set(k, p);
  clearTimeout(gartTimer); gartTimer = setTimeout(async () => {
    const q = gartQ; gartQ = [];
    for (let i = 0; i < q.length; i += 10) {
      const part = q.slice(i, i + 10), qs = new URLSearchParams({ titles: part.filter(x => !x.steam).map(x => x.t).join('|'), steam: part.filter(x => x.steam).map(x => x.t).join('|') });
      const r = await api('GET', '/game-art?' + qs).catch(() => null); // sem aviso: só fica sem a capa
      for (const x of part) {
        const g = r?.[x.t] || null; if (!r) gart.delete(x.k); // sem resposta: tenta de novo na próxima vez
        if (g?.igdb && g.cover) igdbFiles.add(g.cover); if (g?.art) igdbFiles.add(g.art);
        x.res(g);
      }
    }
  }, 40);
  return p;
}
const forgetGameArt = (t) => { for (const k of [...gart.keys()]) if (k.slice(2) === t) gart.delete(k); };
// Capas em ordem de preferência: troca manual do administrador > biblioteca da Steam > IGDB pelo servidor > catálogo (IGDB e,
// de reserva, Twitch) > imagem deitada da loja da Steam. Jogo do catálogo sem Steam não busca pelo nome na Steam (achava
// outro jogo ou nada)
export const coverSrcs = (x) => {
  const kg = knownGame(x.game), sid = steamIdOf(x) || kg?.steam, t = gameTitle(x), cat = [igdbImg(kg?.igdb?.cover), twitchCover(kg?.twitch)].filter(Boolean);
  const steam = sid ? steamArt(sid) : cat.length ? null : steamArtByTitle(t);
  return Promise.all([gameArt(t, !!sid), Promise.resolve(steam).catch(() => null)])
    .then(([g, a]) => [g?.manual && g.cover, a?.cover, g?.cover, ...cat, a?.image].filter((s, i, xs) => s && xs.indexOf(s) === i));
};
// arte deitada (1920×1080) para o destaque: a do servidor (IGDB) > a do catálogo
export const artSrcs = (x) => { const kg = knownGame(x.game), sid = steamIdOf(x) || kg?.steam;
  return gameArt(gameTitle(x), !!sid).then(g => [g?.art, kg?.igdb?.art && igdbImg(kg.igdb.art, '1080p')].filter(Boolean)); };
export const isIgdb = (src) => { try { const u = new URL(src, location.href); return u.host === 'images.igdb.com' || igdbFiles.has(u.pathname + u.search) || igdbFiles.has(u.pathname); } catch { return false; } };
// troca manual da capa (administrador da instalação): link do jogo no IGDB ou de uma imagem; ou volta ao automático
function swapCover(x, after) {
  const t = gameTitle(x), inp = h('input', { maxLength: 300, placeholder: 'https://www.igdb.com/games/… ou link de uma imagem', 'aria-label': 'Link do jogo no IGDB ou de uma imagem' });
  const done = () => { forgetGameArt(t); after?.(); };
  const send = async () => {
    const v = inp.value.trim(); if (!v) { toast('Cole o link do jogo no IGDB ou de uma imagem', true); return false; }
    const r = await api('PUT', '/game-art', /igdb\.com\/games\/|^\d+$/i.test(v) ? { title: t, igdb: v } : { title: t, image: v }).catch(e => ({ error: e?.message }));
    if (!r?.cover) { toast(r?.error || 'Não deu para trocar a capa', true); return false; }
    toast('Capa trocada'); done();
  };
  modal('Trocar a capa de ' + t, 'Vale para todos os servidores. Cole o link do jogo no IGDB (igdb.com/games/…) ou o link de uma imagem.', h('label.f', 'Link', inp), [
    { label: 'Cancelar', cls: 'link' },
    { label: 'Voltar ao automático', cls: 'grey', fn: async () => { await tryApi('DELETE', '/game-art?' + new URLSearchParams({ title: t })); toast('A capa volta a ser a automática'); done(); } },
    { label: 'Salvar', fn: send }]);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.closest('.modal')?.querySelector('.mf .btn:last-child')?.click(); } });
}
// <img> que passa para o próximo endereço quando um não abre; sem nenhum, chama onFail
export const chainImg = (srcs, attrs, onFail, tag = 'img') => { let i = 0; const img = h(tag, { ...attrs, src: srcs[0], onerror: () => { if (++i < srcs.length) img.src = srcs[i]; else onFail?.(); } }); return img; };
const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// texto numa linha só: diminui a fonte até caber (até 11 px); se ainda não couber, o CSS corta com "…" e o title tem o texto todo
function fitLine(el) {
  if (typeof ResizeObserver !== 'function') return el;
  const ro = new ResizeObserver(() => {
    if (!el.isConnected) { ro.disconnect(); return; }
    el.style.fontSize = ''; let f = parseFloat(getComputedStyle(el).fontSize) || 12;
    while (el.scrollWidth > el.clientWidth + 1 && f > 11) { f = Math.max(11, f - .5); el.style.fontSize = f + 'px'; }
  });
  ro.observe(el); return el;
}
export function popularGamesCard(r) {
  const list = (r?.games || []).slice(0, 6), wk = r?.week || { members: 0, games: 0, users: [] };
  const amb = h('div.pg-amb', { 'aria-hidden': 'true' });
  // crédito ao IGDB (pedido pelos termos de uso), visível só quando alguma capa da lista veio de lá
  const credit = h('small.pg-credit', { hidden: true }, 'Capas: ', h('a', { href: 'https://www.igdb.com', target: '_blank', rel: 'noopener noreferrer' }, 'IGDB.com'));
  const fromIgdb = (e) => { if (isIgdb(e.currentTarget.currentSrc || e.currentTarget.src)) credit.hidden = false; };
  if (list[0]) coverSrcs(list[0]).then(s => { if (s.length) amb.replaceChildren(chainImg(s, { alt: '', decoding: 'async', referrerPolicy: 'no-referrer' }, () => amb.replaceChildren())); });
  const card = (x) => {
    const cv = h('span.pg-cover', gameIcon(x, 32)), n = pl(x.members, 'pessoa jogou', 'pessoas jogaram');
    const load = () => coverSrcs(x).then(s => { if (s.length) cv.replaceChildren(chainImg(s, { alt: '', loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer', onload: fromIgdb }, () => cv.replaceChildren(gameIcon(x, 32)))); });
    load();
    return h('div.pg-card', { role: 'listitem' }, h('button.pg-game', { type: 'button', title: `${gameTitle(x)} — ${n} nos últimos 30 dias`, 'aria-label': `${gameTitle(x)}, ${n}. Ver o jogo`, onclick: openGame(x) },
      cv, h('span.pg-name', titleEl(x, 'span')), h('span.pg-n', icon('user', 12), String(x.members))),
      S.uxAdmin && h('button.pg-swap', { type: 'button', title: 'Trocar a capa', 'aria-label': `Trocar a capa de ${gameTitle(x)}`, onclick: () => swapCover(x, load) }, icon('edit', 14)));
  };
  const grid = list.length ? h('div.pg-grid', { role: 'list', 'aria-label': 'Jogos populares' }, list.map(card))
    : h('p.onb-muted', 'Nenhum jogo ainda. Um jogo entra aqui quando 2 ou mais pessoas daqui jogam por 20 min ou mais nos últimos 30 dias.');
  const more = wk.members - (wk.users || []).length;
  const foot = wk.members > 0 && h('div.pg-foot',
    fitLine(h('span.pg-sum', { title: `${pl(wk.members, 'membro', 'membros')} ${wk.members === 1 ? 'jogou' : 'jogaram'} ${pl(wk.games, 'jogo', 'jogos')} nos últimos 7 dias` }, h('b', pl(wk.members, 'membro', 'membros')), wk.members === 1 ? ' jogou ' : ' jogaram ', h('b', pl(wk.games, 'jogo', 'jogos')), ' nos últimos 7 dias')),
    h('span.pg-faces', (wk.users || []).map(u => h('span.pg-face', { title: uOf(u).display_name || uOf(u).username }, avatar(uOf(u), 24, { status: false }))), more > 0 && h('span.pg-more', '+' + more)));
  return h('section.onb-sec.pg', { 'aria-labelledby': 'onb-games-h' }, amb,
    h('div.pg-head', h('span.pg-ic', { 'aria-hidden': 'true' }, icon('gamepad', 16)), h('h2#onb-games-h', 'Jogos populares')), grid, foot, credit);
}

// "Jogam aqui" no topo da lista de membros. Normal: só os ícones dos jogos, um ao lado do outro, com setinhas para andar
// para os lados; clicar no meio (fora de um ícone) abre a lista completa (um jogo por linha, com quantos jogaram e quantos
// jogam agora), que fecha pelo título. Lembra o modo aberto (lc_gg_open)
const ggState = { open: (() => { try { return localStorage.getItem('lc_gg_open') === '1'; } catch { return false; } })() };
const ggSet = (v, redraw) => { ggState.open = v; try { localStorage.setItem('lc_gg_open', v ? '1' : '0'); } catch { } redraw(); };
export function guildGamesPanel(list, redraw) {
  if (!list?.length) return null;
  const open = ggState.open;
  const head = h('button.mgroup.ggp-head' + (open ? '' : '.col'), { type: 'button', 'aria-expanded': String(open), title: open ? 'Mostrar só os ícones' : 'Mostrar a lista', onclick: () => ggSet(!open, redraw) },
    icon('caret', 12), h('span.mg-name', 'Jogam aqui'), h('span.mg-n', list.length));
  if (open) {
    const row = (x) => h('button.ggp-row', { type: 'button', title: ggTip(x), onclick: openGame(x) }, gameIcon(x, 24),
      h('span.ggp-t', titleEl(x, 'b'), h('small', `${x.players} ${x.players === 1 ? 'pessoa' : 'pessoas'}` + (x.playing ? ` · ${x.playing} jogando agora` : ''))),
      x.hot && h('span.gg-hot.ggp-hot', { title: 'Muita gente jogando nesta semana' }, icon('fire', 12)));
    return h('div.ggp.open', head, h('div.ggp-list', list.map(row)));
  }
  // faixa de ícones
  const strip = h('div.ggp-strip', { role: 'list', 'aria-label': 'Jogos que a galera joga aqui' }, list.map(x => h('button.ggp-ic', { type: 'button', role: 'listitem', title: ggTip(x), 'aria-label': ggTip(x),
    onclick: (e) => { e.stopPropagation(); openGame(x)(e); } }, gameIcon(x, 28), x.hot && h('span.gg-hot', icon('fire', 9)))));
  const step = (dir) => (e) => { e.stopPropagation(); cancelAnimationFrame(raf); raf = 0; target = null; strip.style.scrollSnapType = ''; strip.scrollBy({ left: dir * strip.clientWidth * 0.8, behavior: 'smooth' }); };
  const prev = h('button.ggp-arr.prev', { type: 'button', title: 'Anteriores', 'aria-label': 'Jogos anteriores', onclick: step(-1) }, icon('chevl', 16));
  const next = h('button.ggp-arr.next', { type: 'button', title: 'Mais jogos', 'aria-label': 'Mais jogos', onclick: step(1) }, icon('chevr', 16));
  const bar = h('div.ggp-bar', { title: 'Clique para ver a lista', onclick: () => ggSet(true, redraw) }, prev, strip, next);
  // setas só quando há mais ícones do que cabem; a da ponta apaga quando não há mais para aquele lado
  const edges = () => { prev.disabled = strip.scrollLeft <= 2; next.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 2; bar.classList.toggle('fits', prev.disabled && next.disabled); };
  strip.addEventListener('scroll', edges, { passive: true }); requestAnimationFrame(edges);
  // rodinha do mouse anda para os lados direto (sem segurar Alt/Shift); sem mais ícones para aquele lado, a lista rola normal
  // deslizando: cada dente da rodinha soma num alvo e a faixa corre até ele com desaceleração (antes pulava 100 px seco).
  // O ímã das capas (scroll-snap) sai durante o deslize e volta no fim, senão ele puxava a faixa no meio do caminho
  let target = null, raf = 0;
  const glide = () => {
    const diff = target - strip.scrollLeft;
    if (Math.abs(diff) < 0.6) { strip.scrollLeft = target; target = null; raf = 0; strip.style.scrollSnapType = ''; return; }
    strip.scrollLeft += diff * 0.2; raf = requestAnimationFrame(glide);
  };
  strip.addEventListener('wheel', (e) => {
    const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : 0; if (!d) return;
    const max = strip.scrollWidth - strip.clientWidth, from = target ?? strip.scrollLeft;
    if (max <= 2 || (d < 0 && from <= 0) || (d > 0 && from >= max - 1)) return;
    e.preventDefault();
    const px = e.deltaMode === 1 ? d * 16 : e.deltaMode === 2 ? d * strip.clientWidth : d;
    target = Math.max(0, Math.min(max, from + px));
    if (document.documentElement.classList.contains('reduce-motion')) { strip.scrollLeft = target; target = null; return; }
    strip.style.scrollSnapType = 'none';
    if (!raf) raf = requestAnimationFrame(glide);
  }, { passive: false });
  return h('div.ggp', head, bar);
}
// ícone pequeno (16 px) para a linha de quem está na sala; null se a pessoa não está jogando
export function voiceGameIcon(uid) {
  const a = activityOf(uid); if (!a) return null;
  // role img: aria-label não vale num span sem papel (acessibilidade, Lighthouse 2026-12-05)
  const el = h('span.vgame', { title: '', role: 'img', 'aria-label': `Jogando ${a.game.title}`, onclick: (e) => { hideGameCard(); openGame(a)(e); } }, gameIcon(a, 16));
  el.addEventListener('mouseenter', () => { clearTimeout(gameCardTimer); gameCardTimer = setTimeout(() => showGameCard(el, uid), 250); });
  el.addEventListener('mouseleave', (e) => { clearTimeout(gameCardTimer); if (!e.relatedTarget?.closest?.('.gamecard')) setTimeout(() => { if (gameCard && !gameCard.matches(':hover')) hideGameCard(); }, 150); });
  return el;
}
