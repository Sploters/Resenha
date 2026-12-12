// Atividade social: imagem do jogo e o popup do jogo. Usado por public/activity.js
import { S, tryApi, modal, api } from './state.js';
import { h, icon, avatar } from './util.js';
import { knownGame } from './gamecatalog.js';
import { feed, uOf, since, durShort, ctx, isIgdb, artSrcs, coverSrcs, chainImg } from './activity.js';

// ---------------------------------------------------------------- imagem do jogo
// 1) ícone do executável, mandado pelo app desktop de quem joga (/game-icons/<hash>.png)
// 2) arte oficial da Steam (Steam vinculada, ou jogo instalado pela Steam): endereço resolvido pelo servidor (/api/steam-art)
// 3) ícone genérico de controle
export const steamIdOf = (a) => (a.platform === 'steam' ? a.game.id : a.game.steam) || null;
// quem está jogando agora um jogo da Steam (pelo appid), para o cartão de link da loja
export const playingSteam = (appid) => [...new Set([...S.activities.values()].filter(a => String(steamIdOf(a)) === String(appid)).map(a => a.user_id))];
const iconUrl = (a) => (a.game.icon && /^[a-f0-9]{64}$/.test(a.game.icon) ? `/game-icons/${a.game.icon}.png` : /^data:image\//.test(a.game.icon) ? a.game.icon : null); // data: só do jogo deste PC (gamepanel.js)
const art = new Map(); let artQ = new Set(), artTimer = null;
const ART_MAX = 20; // o servidor (/api/steam-art) responde no máximo 20 jogos por pedido
export function steamArt(id) { // Promise<{ image, thumb, icon… } | null>, em lote (vários cartões ao mesmo tempo = poucos pedidos)
  id = String(id); if (!/^\d+$/.test(id)) return Promise.resolve(null);
  const c = art.get(id); if (c && (!c.failed || Date.now() - c.at < 60e3)) return c.p;
  let res; const p = new Promise(r => (res = r)); art.set(id, { p, res, at: Date.now() }); artQ.add(id);
  clearTimeout(artTimer); artTimer = setTimeout(async () => {
    const ids = [...artQ]; artQ = new Set();
    // antes ia tudo num pedido só e o servidor cortava em 20: do 21º jogo em diante (Ativo agora, ranking da semana,
    // conquistas) o ícone virava o controle. Agora em partes de 20, ao mesmo tempo
    await Promise.all(Array.from({ length: Math.ceil(ids.length / ART_MAX) }, (_, i) => ids.slice(i * ART_MAX, (i + 1) * ART_MAX)).map(async (part) => {
      const r = await tryApi('GET', '/steam-art?ids=' + part.join(',')).catch(() => null);
      for (const x of part) {
        const e = art.get(x); if (!e) continue;
        // a loja não respondeu: não guarda o "sem imagem" para sempre (tenta de novo depois de 1 min)
        if (!r) { e.failed = true; e.at = Date.now(); }
        e.res(r?.[x] && (r[x].image || r[x].icon) ? r[x] : null);
      }
    }));
  }, 30);
  return p;
}
// jogo sem o número da Steam (e sem o ícone do programa): procura pelo nome na loja (o servidor só aceita o nome exato).
// Em lote, até 10 nomes por pedido; "não achou" fica guardado (não pergunta de novo nesta abertura do app)
const artT = new Map(); let artTQ = new Set(), artTTimer = null;
export function steamArtByTitle(title) {
  const t = String(title || '').replace(/[™®]/g, '').replace(/\s+/g, ' ').trim(); if (t.length < 2 || t.length > 80 || t.includes('|')) return Promise.resolve(null);
  const c = artT.get(t); if (c && (!c.failed || Date.now() - c.at < 60e3)) return c.p;
  let res; const p = new Promise(r => (res = r)); artT.set(t, { p, res, at: Date.now() }); artTQ.add(t);
  clearTimeout(artTTimer); artTTimer = setTimeout(async () => {
    const ts = [...artTQ]; artTQ = new Set();
    await Promise.all(Array.from({ length: Math.ceil(ts.length / 10) }, (_, i) => ts.slice(i * 10, (i + 1) * 10)).map(async (part) => {
      const r = await tryApi('GET', '/steam-art?titles=' + encodeURIComponent(part.join('|'))).catch(() => null);
      for (const x of part) { const e = artT.get(x); if (!e) continue; if (!r) { e.failed = true; e.at = Date.now(); } e.res(r?.['t:' + x] || null); }
    }));
  }, 40);
  return p;
}
// quadradinho do jogo (lista de membros, cartão, painel). Ordem: ícone do catálogo (Valorant, LoL…) > ícone oficial do
// jogo na Steam > ícone do programa > recorte da capa da Steam > controle. O do programa vem depois do da Steam porque
// pode ser o do anticheat (Easy Anti-Cheat), o do Java ou o padrão do motor do jogo. Cada imagem que não carrega passa
// para a próxima (antes só havia um reserva, e uma falha virava o controle mesmo com outra imagem boa disponível).
export function gameIcon(a, size = 20) {
  const box = h('span.gicon', { style: { width: size + 'px', height: size + 'px' } });
  const pad = () => box.replaceChildren(icon('gamepad', Math.round(size * .8)));
  const tryList = (list) => {
    const [x, ...rest] = list.filter(c => c && c.src);
    if (!x) return pad();
    const img = h('img', { src: x.src, alt: '', loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer', onerror: () => tryList(rest) });
    if (x.cover) img.classList.add('cover');
    box.replaceChildren(img);
  };
  const kg = knownGame(a.game), sid = steamIdOf(a) || kg?.steam, exe = iconUrl(a);
  const exeC = exe && { src: exe };
  if (kg?.icon) { tryList([{ src: kg.icon, cover: !/\.svg(\?|$)/.test(kg.icon) }, exeC]); return box; }
  const steamList = (x, withExe) => [x.icon && { src: x.icon, cover: true }, withExe && exeC, (x.thumb || x.image) && { src: x.thumb || x.image, cover: true }];
  if (!sid) {
    tryList([exeC]);
    // sem número da Steam e sem ícone do programa: procura o jogo pelo nome (antes ficava o controle)
    if (!exe) steamArtByTitle(gameTitle(a)).then(x => { if (x) tryList(steamList(x, false)); });
    return box;
  }
  // enquanto a Steam responde (o pedido é em lote e guardado): o ícone do programa, se houver; senão o controle
  tryList([exeC]);
  steamArt(sid).then(x => { if (x) tryList(steamList(x, true)); });
  return box;
}
// nome do jogo: o do catálogo, ou o da loja da Steam quando chega (o título da janela pode ser "Pagoda" ou um aviso)
const cleanName = (t) => String(t || '').replace(/[™®]/g, '').replace(/\s+/g, ' ').trim();
export function gameTitle(a) { return knownGame(a.game)?.title || a.game.title; }
export function titleEl(a, tag = 'span') {
  const kg = knownGame(a.game), el = h(tag, kg?.title || a.game.title), sid = steamIdOf(a) || kg?.steam;
  if (!kg && sid) steamArt(sid).then(x => { const t = cleanName(x?.title); if (t) el.textContent = t; });
  return el;
}
// faixa com a arte da Steam (cartões maiores); some quando não há arte
export function gameBanner(a) {
  const kg = knownGame(a.game);
  if (kg?.banner) { const el = h('div.gbanner', h('img', { src: kg.banner, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: () => el.remove() })); return el; }
  const sid = steamIdOf(a) || kg?.steam;
  const el = h('div.gbanner.hidden');
  (sid ? steamArt(sid) : steamArtByTitle(gameTitle(a))).then(x => { if (!x?.image) return; el.replaceChildren(h('img', { src: x.image, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: () => el.remove() })); el.classList.remove('hidden'); });
  return el;
}

// ---------------------------------------------------------------- popup do jogo
// capa (arte da Steam, ou o ícone do programa), tags e avaliação da Steam, quais amigos jogaram e "Ver na Steam"
export const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
export const sameGame = (x, a) => !!x && (x.id === a.game.id || norm(x.title) === norm(a.game.title) || (!!steamIdOf({ platform: x.platform || 'pc', game: x }) && steamIdOf({ platform: x.platform || 'pc', game: x }) === steamIdOf(a)));
// mesmo jogo em duas atividades (por id, nome ou appid da Steam): agrupa a sala de voz por jogo
export const sameGameAs = (a, b) => sameGame({ ...a.game, platform: a.platform }, b);
function gamePeople(a) {
  const by = new Map(), get = (uid) => { if (!by.has(uid)) by.set(uid, { uid, now: null, secs: 0, days: 0, streak: 0 }); return by.get(uid); };
  for (const x of S.activities.values()) if (sameGame({ ...x.game, platform: x.platform }, a)) get(x.user_id).now = x;
  for (const x of feed?.week?.played || []) {
    if (!sameGame({ ...x.game, platform: x.platform }, a)) continue;
    const p = get(x.user_id); p.secs += x.secs; p.days = Math.max(p.days, x.days); p.streak = Math.max(p.streak, x.streak);
  }
  return [...by.values()].sort((x, y) => (y.now ? 1 : 0) - (x.now ? 1 : 0) || y.secs - x.secs).map(p => {
    const u = uOf(p.uid), bits = [p.now && `jogando agora · ${since(p.now.since)}`, p.secs >= 60 && `${durShort(p.secs)} esta semana`, p.streak >= 2 ? `${p.streak} dias seguidos` : p.days >= 2 && `em ${p.days} dias`].filter(Boolean);
    return h('div.gm-person', { onclick: (e) => ctx.profile(e.currentTarget, p.uid) }, avatar(u, 32, { ring: 'var(--bg-float)' }), h('div.an-who', h('b', p.uid === S.me.id ? 'Você' : u.display_name), h('small', bits.join(' · ') || 'jogou esta semana')));
  });
}
export function gameModal(a) {
  const kg = knownGame(a.game), sid = steamIdOf(a) || kg?.steam, ic = kg?.icon || iconUrl(a);
  const hero = h('div.gm-hero', ic ? h('img.gm-icon', { src: ic, alt: '', referrerPolicy: 'no-referrer' }) : h('span.gm-icon.gm-ph', icon('gamepad', 44)));
  const swapIcon = (src) => { const old = hero.querySelector('.gm-icon'); const img = h('img.gm-icon.cover', { src, alt: '', referrerPolicy: 'no-referrer', onerror: (e) => e.target.replaceWith(old) }); old.replaceWith(img); };
  if (kg?.banner) { hero.prepend(h('img.gm-art', { src: kg.banner, alt: '', referrerPolicy: 'no-referrer', onerror: (e) => { e.target.remove(); hero.classList.remove('has-art'); } })); hero.classList.add('has-art'); }
  const meta = h('div.gm-meta'), tags = h('div.gm-tags'), critic = h('div.gm-critic');
  const ext = (name, url) => h('a.btn.gm-steam', { href: url, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 16), name);
  const store = [...(kg?.links || []).map(l => ext(l.name, l.url)), sid && ext('Ver na Steam', `https://store.steampowered.com/app/${sid}/`)].filter(Boolean);
  const people = gamePeople(a);
  // crédito de quem fez as imagens desta janela: o IGDB quando a capa ou a arte veio de lá; e o dono da arte escolhida à mão
  // no catálogo (bannerBy, public/gamecatalog.js) quando ela está no banner
  const credit = h('p.gm-credit', { hidden: true }), by = new Set();
  const byOf = (src) => isIgdb(src) ? 'igdb' : kg?.bannerBy && src === kg.banner ? 'cat' : null;
  const mark = (src) => {
    const k = byOf(src); if (!k || by.has(k)) return; by.add(k);
    const who = [by.has('igdb') && h('a', { href: 'https://www.igdb.com', target: '_blank', rel: 'noopener noreferrer' }, 'IGDB.com'), by.has('cat') && kg.bannerBy].filter(Boolean);
    credit.replaceChildren('Imagens: ', ...who.flatMap((w, i) => i ? [' · ', w] : [w])); credit.hidden = false;
  };
  const fromIgdb = (e) => mark(e.currentTarget.currentSrc || e.currentTarget.src);
  const body = h('div.gm', hero, h('div.gm-main',
    h('div.gm-head', titleEl(a, 'h2'), store.length > 0 && h('div.gm-links', store)),
    meta, critic, tags,
    people.length ? [h('div.gm-cap', 'Amigos que jogaram'), h('div.gm-people', people)] : h('p.gm-none', 'Nenhum amigo jogou isto esta semana.'), credit));
  const m = modal('', null, body, [], { width: 'min(560px, 94vw)' });
  const md = m.el.querySelector('.modal'); md.classList.add('gamemodal'); md.querySelector('.mf')?.remove(); md.querySelector('.mh')?.remove();
  hero.append(h('button.inv-x.gm-x', { title: 'Fechar', onclick: m.close }, icon('x', 20)));
  criticScore(gameTitle(a)).then(c => { if (c && critic.isConnected) critic.replaceChildren(criticEl(c)); });
  // banner: arte deitada (Steam > IGDB pelo servidor ou pelo catálogo > imagem oficial do catálogo); ícone: a capa em pé
  // (troca manual > Steam > IGDB > Twitch, coverSrcs). Sem capa nenhuma, fica o ícone (catálogo, Steam ou do programa)
  const st = sid ? steamArt(sid).catch(() => null) : Promise.resolve(null);
  Promise.all([st, artSrcs(a), coverSrcs(a)]).then(([x, arts, covers]) => {
    if (!hero.isConnected && !m.el.isConnected) return;
    // arte escolhida à mão no catálogo (bannerFirst) vem antes da Steam e da automática do IGDB
    const banner = (kg?.bannerFirst ? [kg.banner, x?.image, ...arts] : [x?.image, ...arts, kg?.banner]).filter((u, i, xs) => u && xs.indexOf(u) === i);
    if (banner.length && banner[0] !== hero.querySelector('.gm-art')?.getAttribute('src')) {
      hero.querySelector('.gm-art')?.remove();
      hero.prepend(chainImg(banner, { alt: '', referrerPolicy: 'no-referrer', onload: fromIgdb }, () => { hero.querySelector('.gm-art')?.remove(); hero.classList.remove('has-art'); }, 'img.gm-art'));
      hero.classList.add('has-art');
    } else { // o banner do catálogo já desenhado (sem o onload acima): também dá o crédito (IGDB ou o dono da arte)
      const art = hero.querySelector('.gm-art'), src = art && (art.currentSrc || art.src);
      if (src && byOf(src)) { if (art.complete && art.naturalWidth) mark(src); else art.addEventListener('load', () => mark(src), { once: true }); }
      // ainda carregando e não abrir depois (ex.: a arte da Riot fora do ar): segue para as próximas da lista (a do IGDB)
      if (art && !(art.complete && art.naturalWidth) && banner.length > 1) art.addEventListener('error', () => {
        if (!hero.isConnected && !m.el.isConnected) return;
        hero.prepend(chainImg(banner.slice(1), { alt: '', referrerPolicy: 'no-referrer', onload: fromIgdb }, () => { hero.querySelector('.gm-art')?.remove(); hero.classList.remove('has-art'); }, 'img.gm-art'));
        hero.classList.add('has-art');
      }, { once: true });
    }
    const cv = covers.filter(u => u !== x?.image);
    if (cv.length) {
      const old = hero.querySelector('.gm-icon');
      old.replaceWith(chainImg(cv, { alt: '', referrerPolicy: 'no-referrer', onload: fromIgdb }, () => { hero.querySelector('.gm-cover')?.replaceWith(old); hero.classList.remove('has-cover'); }, 'img.gm-icon.gm-cover'));
      hero.classList.add('has-cover');
    } else if (!kg?.icon && x?.icon) swapIcon(x.icon);
  });
  if (sid) st.then(x => {
    if (!x) return;
    const rv = x.reviews; meta.replaceChildren(...[rv && h('span.gm-rev', icon('star', 14), `${rv.label} · ${rv.pct}%`), (x.free || x.price) && h('span', x.free ? 'Gratuito' : x.price)].filter(Boolean));
    tags.replaceChildren(...(x.tags || []).map(t => h('span.gm-tag', t)));
  });
  return m;
}
// nota da crítica (OpenCritic) no popup do jogo, como informação extra: só aparece quando o servidor tem a chave e o jogo
// tem nota (GET /api/critic, server/opencritic.js). Guardada por nome nesta sessão
const critics = new Map();
function criticScore(title) {
  const t = String(title || '').trim(); if (t.length < 2) return Promise.resolve(null);
  if (!critics.has(t)) critics.set(t, api('GET', '/critic?title=' + encodeURIComponent(t)).then(r => (r && r.score >= 0 ? r : null), () => { critics.delete(t); return null; }));
  return critics.get(t);
}
const TIER_CLS = { Poderoso: 'mighty', Forte: 'strong', 'Razoável': 'fair', Fraco: 'weak' };
function criticEl(c) {
  const tip = `Nota média da crítica no OpenCritic${c.reviews ? ` (${c.reviews} análises)` : ''}`;
  return h('a.gm-oc' + (TIER_CLS[c.tier] ? '.oc-' + TIER_CLS[c.tier] : ''), { href: c.url, target: '_blank', rel: 'noopener noreferrer', title: tip, 'aria-label': `${tip}: ${c.score}` },
    h('span.oc-score', String(c.score)),
    h('span.oc-txt', h('b', 'OpenCritic' + (c.tier ? ' · ' + c.tier : '')), h('small', [c.pct != null && `${c.pct}% dos críticos recomendam`, c.reviews && `${c.reviews} análises`].filter(Boolean).join(' · ') || 'Nota da crítica')),
    icon('external', 14));
}
export const openGame = (a) => (e) => { e?.stopPropagation(); gameModal(a); };
