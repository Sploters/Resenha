// Abas do topo da tela inicial (botão principal da barra): Amigos | Jogar | Descobrir. A lista ao lado fica só com as
// conversas; as áreas de Jogos não ocupam a barra nem a lista. Jogar = Procurar jogadores e Radar; Descobrir = Para você,
// Conquistas, Notícias e Torneios. "Procurar jogadores" é o mural (lfg.js), "Conquistas" é achievements.js, "Radar" é
// radar.js; Para você, Notícias e Torneios são o Descobrir (discover.js). Cada módulo desenha a própria barra de cima com
// estas abas (gamesTabs); a tela de Amigos usa as de cima (homeTabs).
// "Mais": as 3 áreas menos abertas (telemetria de uso, 12/11 a 10/12/2026: Radar 35, Torneios 35 e Conquistas 36 vezes,
// contra Para você 65, Procurar jogadores 60 e Notícias 47) saem da barra e ficam num menu, nas duas abas. Nenhuma área
// sumiu: o menu abre cada uma, as rotas (#/@me/radar…) continuam, e a área aberta aparece no lugar do "Mais".
import { h, icon } from './util.js';
import { menu } from './state.js';
import { track } from './ux.js';
import { mobileGo } from './nav.js';
const setHash = (hash) => { if (!mobileGo(hash)) location.hash = hash; }; // celular: troca a tela empilhada (mobile.js)

export const GAME_TABS = [['lfg', 'Procurar jogadores', 'gamepad'], ['radar', 'Radar', 'radar'], ['home', 'Para você', 'compass'], ['trophies', 'Conquistas', 'medal'], ['news', 'Notícias', 'news'], ['tournaments', 'Torneios', 'trophy']];
export const GROUPS = { play: ['lfg', 'radar'], discover: ['home', 'trophies', 'news', 'tournaments'] };
export const MORE = ['radar', 'trophies', 'tournaments']; // no menu "Mais" (as menos abertas)
const groupOf = (k) => (GROUPS.play.includes(k) ? 'play' : 'discover');
const OWN = new Set(['lfg', 'trophies', 'radar']); // têm rota própria; as outras são abas do Descobrir
const PENDING = 'lc_disc_tab'; // aba do Descobrir pedida de fora dele (lida quando o Descobrir abre)
const LAST = { play: 'lc_tab_play', discover: 'lc_tab_disc' }; // última área aberta em cada aba de cima
const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { } } };
export const takeDiscoverTab = () => { try { const t = localStorage.getItem(PENDING); localStorage.removeItem(PENDING); return t; } catch { return null; } };
export const peekDiscoverTab = () => ls.get(PENDING); // sem tirar (a pré-busca das fontes só quer saber qual aba vai abrir)
const cur = { active: null, onDiscover: null }; // área aberta agora

// abre uma área de Jogos de qualquer tela
export function openGameTab(k) {
  const { active, onDiscover } = cur;
  if (k === active && location.hash.startsWith('#/@me/')) return;
  track('games_tab', k); ls.set(LAST[groupOf(k)], k);
  if (OWN.has(k)) { setHash('#/@me/' + k); return; }
  if (active && !OWN.has(active) && onDiscover && location.hash === '#/@me/discover') return onDiscover(k);
  ls.set(PENDING, k);
  setHash('#/@me/discover');
}
const openGroup = (g) => { const last = ls.get(LAST[g]); openGameTab(GROUPS[g].includes(last) ? last : GROUPS[g][0]); };

// abas de cima: main = 'friends' | 'play' | 'discover'
export function topTabs(main, goFriends) {
  const t = (k, label, ic, fn) => h('button.mtab' + (main === k ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(main === k), onclick: () => { if (main === k) { if (k === 'friends') fn(); return; } track('home_tab', k); if (main === 'friends') track('games_open'); fn(); } }, icon(ic, 18), h('span', label));
  return h('div.mtabs', { role: 'tablist' },
    t('friends', 'Amigos', 'users', goFriends || (() => setHash('#/@me'))),
    t('play', 'Jogar', 'gamepad', () => openGroup('play')),
    t('discover', 'Descobrir', 'compass', () => openGroup('discover')));
}
// barra de cima das telas de Jogos: as abas principais e, ao lado, as áreas da aba aberta
// active: a área aberta; onDiscover(k): troca de aba quando já está no Descobrir
export function gamesTabs(active, onDiscover) {
  Object.assign(cur, { active, onDiscover });
  const g = groupOf(active), tab = (k) => GAME_TABS.find(t => t[0] === k);
  const inMore = MORE.includes(active), here = inMore && tab(active);
  const more = h('button.dtab.dtab-more' + (inMore ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(inMore), 'aria-haspopup': 'menu', 'aria-label': inMore ? `${here[1]} (mais áreas)` : 'Mais áreas',
    onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); track('games_more');
      menu({ preventDefault() { }, clientX: r.left, clientY: r.bottom + 4, target: e.currentTarget }, MORE.map(k => { const [, l, i] = tab(k); return { label: l, icon: i, fn: () => openGameTab(k) }; })); } },
    icon(inMore ? here[2] : 'more', 16), h('span', inMore ? here[1] : 'Mais'), icon('caret', 12));
  return [topTabs(g), h('div.mtab-sep'),
    h('div.dtabs.gtabs', { role: 'tablist' }, GROUPS[g].filter(k => !MORE.includes(k)).map(tab).map(([k, l, i]) => h('button.dtab' + (active === k ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(active === k), onclick: () => openGameTab(k) }, icon(i, 16), h('span', l))), more)];
}
