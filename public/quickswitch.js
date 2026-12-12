// Busca rápida (Ctrl+K / Cmd+K), como no Discord: uma janela por cima de qualquer tela (inclusive com o cursor no campo de
// mensagem) para ir a um servidor, canal, pessoa ou conversa. Setas (ou Tab) escolhem, Enter abre, o mouse também escolhe;
// Esc (ou Ctrl+K de novo) fecha e devolve o foco para onde estava. Sem texto: primeiro o que tem menção ou não lida, depois
// os lugares visitados por último (o lugar aberto agora fica de fora). Com texto: nome exato, começo do nome, começo de uma
// palavra, trecho e por fim as letras na ordem ("cdg" acha clipes-da-galera), sem ligar para acento. Começar com #, !, @ ou *
// limita a canais de texto, salas de voz, pessoas ou servidores.
// Só entra o que a pessoa já vê: os servidores dela, os canais que aparecem na lista (chVisible: sala de voz sem Conectar
// fica de fora), as conversas dela, os amigos e os membros dos servidores dela.
// Voltou em 08/12 a pedido do usuário: o #105 tinha trocado esta janela pela busca no topo da coluna das conversas, que
// continua no Ctrl+Shift+F (gsearch.js focusSearch).
import { h, icon, avatar, imgUrl, whenGone } from './util.js';
import { S, user, dmPeer, modal, shownName, chVisible, CH_KINDS, channelMuted } from './state.js';
import { chName } from './chnames.js';
import { go } from './nav.js';
import { openDM } from './usermenu.js';
import { track } from './ux.js';

const QS_RECENT = 'lc_qs_recent', QS_KINDS = { '#': 'text', '!': 'voice', '@': 'dm', '*': 'guild' };
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const qsRecent = () => { try { return JSON.parse(localStorage.getItem(QS_RECENT) || '[]'); } catch { return []; } };
addEventListener('hashchange', () => { // toda navegação conta (lista de canais, notificação, a própria busca)
  const [, gid, cid] = location.hash.split('/'), id = cid || (gid !== '@me' && gid); if (!id) return;
  try { localStorage.setItem(QS_RECENT, JSON.stringify([id, ...qsRecent().filter(x => x !== id)].slice(0, 30))); } catch { /* sem armazenamento: só não lembra */ }
});
function qsScore(name, q) {
  const n = fold(name); if (!q) return 0;
  if (n === q) return 0; if (n.startsWith(q)) return 1;
  const i = n.indexOf(q); if (i > 0) return /[\s\-_./|]/.test(n[i - 1]) ? 2 : 3;
  if (q.length < 3) return 99; let k = 0; for (const ch of n) if (ch === q[k]) k++; // letras soltas na ordem só a partir de 3 (com 2 batia quase tudo)
  return k === q.length ? 4 : 99;
}
function qsMark(text, q) { // destaca o trecho que bateu
  const i = q ? fold(text).indexOf(q) : -1; if (i < 0) return text;
  return [text.slice(0, i), h('mark.qs-hit', text.slice(i, i + q.length)), text.slice(i + q.length)];
}
const initials = (name) => String(name || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
export function qsItems() {
  const items = [], inCall = (cid) => [...S.voice.values()].filter(v => v.channel_id === cid).length, people = new Set([S.me?.id]);
  for (const d of S.dms.values()) { const p = dmPeer(d); if (!p) continue; const u = user(p.id); people.add(u.id); items.push({ id: d.id, kind: 'dm', label: shownName(u.id), alt: u.display_name + ' ' + u.username, lead: avatar(u, 24), hint: 'Mensagem direta', fn: () => go('@me', d.id) }); }
  const person = (u, hint) => { people.add(u.id); items.push({ id: 'u' + u.id, kind: 'dm', label: shownName(u.id), alt: u.display_name + ' ' + u.username, lead: avatar(u, 24), hint, fn: () => openDM(u.id) }); };
  for (const r of S.rels.values()) if (r.type === 1 && r.user?.id && !people.has(r.user.id)) person(user(r.user.id), 'Amigo · abrir conversa');
  for (const g of S.guilds.values()) {
    for (const c of g.channels) {
      if (c.type === 4 || !chVisible(c)) continue;
      const n = c.type === 2 ? inCall(c.id) : 0;
      items.push({ id: c.id, kind: c.type === 2 ? 'voice' : 'text', label: chName(c), alt: c.name, lead: icon(CH_KINDS[c.type]?.[0] || 'hash', 20), hint: (n ? `${n} na chamada · ` : '') + g.name, fn: () => go(g.id, c.id) });
    }
    items.push({ id: g.id, kind: 'guild', label: g.name, lead: g.icon ? h('img.qs-gimg', { src: imgUrl(g.icon, 48), alt: '' }) : h('span.qs-gi', initials(g.name)), hint: 'Servidor', fn: () => go(g.id) });
  }
  // membros dos servidores da pessoa (os que o app já conhece): achar alguém pelo nome e abrir a conversa
  for (const g of S.guilds.values()) for (const uid of g.members?.keys?.() || []) { if (people.has(uid)) continue; const u = user(uid); if (u?.id) person(u, 'Membro de ' + g.name); }
  for (const it of items) { it.mention = S.mentions[it.id] || 0; it.unread = !!S.unread[it.id] && !channelMuted(it.id); }
  return items;
}
let cur = null; // janela aberta
export function quickSwitch() {
  if (cur && !cur.el.classList.contains('leaving')) return cur.close(); // Ctrl+K de novo fecha (como no Discord) e devolve o foco
  document.getElementById('settings')?._close?.(); document.getElementById('clipspage')?._close?.(); // com as Configurações abertas, a janela ficaria atrás delas
  const prev = document.activeElement !== document.body ? document.activeElement : null; // o campo de mensagem, por exemplo
  const inp = h('input.qs-in', { placeholder: 'Para onde você quer ir?', 'aria-label': 'Buscar servidor, canal, pessoa ou conversa', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'qs-list', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: false });
  const res = h('div#qs-list.qs-list', { role: 'listbox' }), tip = h('div.qs-tip');
  const all = qsItems(), here = S.view.cid || S.view.gid;
  const m = cur = modal('Busca rápida', '', h('div.qs', inp, res, tip), [], { width: '560px' });
  m.el.classList.add('qs-bd'); m.el.querySelector('.modal').classList.add('qs-modal');
  let went = false; // abriu um resultado: o foco fica no lugar novo
  // whenGone no campo, não no fundo: o modal() já usa o fundo para soltar o Esc e o voltar (um por elemento)
  whenGone(inp, () => { if (cur === m) cur = null; if (!went && !cur && prev?.isConnected && !prev.closest('.leaving')) prev.focus({ preventScroll: true }); });
  let shown = [], sel = 0;
  const pick = (i) => {
    sel = i; res.querySelectorAll('.qs-it').forEach((el, k) => { el.classList.toggle('sel', k === i); el.setAttribute('aria-selected', String(k === i)); });
    const el = res.children[i];
    if (el?.classList.contains('qs-it')) { // só a lista rola (o scrollIntoView rolava também a página)
      const t = el.offsetTop; /* .qs-list é position: relative (ux.css) */ if (t < res.scrollTop) res.scrollTop = t; else if (t + el.offsetHeight > res.scrollTop + res.clientHeight) res.scrollTop = t + el.offsetHeight - res.clientHeight;
      inp.setAttribute('aria-activedescendant', el.id);
    } else inp.removeAttribute('aria-activedescendant');
  };
  // fechar a janela tira a entrada dela do histórico (backclose.js: history.back(), que termina depois); navegar antes disso
  // fazia o "voltar" desfazer a troca e a pessoa ficava no lugar de antes. Navega quando o voltar termina (ou em 250 ms)
  const open = (it) => {
    if (!it) return; track('quick_switch', it.kind); went = true;
    let done = false; const run = () => { if (done) return; done = true; removeEventListener('popstate', run); it.fn(); };
    addEventListener('popstate', run); m.close(); setTimeout(run, 250);
  };
  const draw = () => {
    const raw = inp.value.trim(), kind = QS_KINDS[raw[0]], q = fold(kind ? raw.slice(1).trim() : raw);
    let list = all.filter(i => !kind || i.kind === kind).map((i, k) => ({ i, k, s: q ? Math.min(...[i.label, i.alt].filter(Boolean).map(t => qsScore(t, q))) : 0 }));
    if (q) list = list.filter(x => x.s < 99).sort((a, b) => a.s - b.s || (b.i.mention - a.i.mention) || (b.i.unread - a.i.unread) || (a.i.id === here) - (b.i.id === here) || a.k - b.k);
    else { const rec = qsRecent(), pos = (i) => { const p = rec.indexOf(i.id); return p < 0 ? 999 : p; }; list = list.filter(x => x.i.id !== here).sort((a, b) => (b.i.mention - a.i.mention) || (b.i.unread - a.i.unread) || pos(a.i) - pos(b.i) || a.k - b.k); }
    shown = list.slice(0, 12).map(x => x.i);
    res.replaceChildren(...shown.map((it, k) => h('div.qs-it', { id: 'qs-' + k, role: 'option', 'data-kind': it.kind, onmousemove: () => sel !== k && pick(k), onclick: () => open(it) },
      h('span.qs-lead', it.lead), h('span.qs-name' + (it.unread || it.mention ? '.unread' : ''), qsMark(it.label, q)),
      it.mention ? h('span.pill', { title: it.mention > 1 ? `${it.mention} menções` : '1 menção' }, it.mention > 99 ? '99+' : String(it.mention)) : it.unread && h('span.qs-dot', { title: 'Mensagens não lidas' }),
      h('small.qs-hint', it.hint))));
    if (!shown.length) res.append(h('div.qs-empty', raw ? `Nada encontrado para “${raw}”.` : 'Nenhum lugar para ir ainda.'));
    tip.replaceChildren(raw ? h('span', h('kbd', '↑'), h('kbd', '↓'), ' escolher  ', h('kbd', 'Enter'), ' abrir  ', h('kbd', 'Esc'), ' fechar')
      : h('span', 'Dica: comece com ', h('kbd', '#'), ' texto, ', h('kbd', '!'), ' voz, ', h('kbd', '@'), ' pessoas ou ', h('kbd', '*'), ' servidores'));
    pick(0);
  };
  inp.oninput = draw; draw();
  inp.onkeydown = (e) => {
    const n = shown.length; if (e.isComposing) return;
    if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); if (n) pick((sel + 1) % n); }
    else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) { e.preventDefault(); if (n) pick((sel - 1 + n) % n); }
    else if (e.key === 'Enter') { e.preventDefault(); open(shown[sel]); }
    // Esc fecha só a busca: tratado aqui, no campo, e parado antes de chegar às outras janelas abertas (com um "Renomear"
    // aberto embaixo, o Esc fechava as duas)
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); m.close(); }
  };
  inp.focus();
}
