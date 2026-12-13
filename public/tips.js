// Aviso dos botões de ícone (painel de voz, barra da chamada, barra do usuário, atalhos do servidor): no lugar do title do
// navegador (demora ~1 s, cinza, sem formatação), um cartão no estilo do app com o nome em negrito, uma linha do que o
// botão faz e, quando houver, o clique direito e o atalho. O botão em si não muda nada.
// Conteúdo: data-tn / data-td / data-tk no botão; sem eles, sai do title ("Nome (clique direito: …)" ou "Nome · …").
// Mouse: aparece em 350 ms (na hora, se outro aviso acabou de fechar: dá para correr o mouse pela fileira). Teclado: no
// foco. Toque: segurar o botão mostra o aviso, e o toque que vem ao soltar não aciona o botão.
import { h, icon } from './util.js';

// Atividades e Soundboard ficam de fora: ao passar o mouse já abrem a prévia delas (atividades sugeridas, sons mais
// usados), que explica melhor que um aviso e não pode ficar com outro cartão por cima
const SCOPE = ['#voice-panel button', '#stage > .bar button', '#userbar > .ibtn', '#side-head .st-strip .st-btn', '#side-head .dm-sort', '#topbar .help-btn', '#chtabs .ct-nav', '#chtabs .ct-search'].map(s => s + ':not([data-act-btn]):not(.vp-sb)').join(', ');
// palavras que quem nunca usou um app de chamada não conhece: a linha de baixo explica
const EXPLAIN = {
  'Ensurdecer': 'Você para de ouvir a chamada, e o seu microfone desliga junto',
  'Ativar áudio': 'Volta a ouvir a chamada',
  'Silenciar': 'Desliga o seu microfone; você continua ouvindo todo mundo',
  'Ativar microfone': 'Os outros voltam a ouvir você',
  'Soundboard': 'Toca sons curtos para todo mundo da sala',
  'Atividades': 'Assistir junto, música, chamar pra jogar, lousa e mais',
  'Transmitir tela': 'Mostre um jogo, uma janela ou a tela inteira para a sala',
  'Câmera': 'Liga ou desliga a sua câmera',
  'Sair da chamada': 'Você sai da sala; dá para voltar quando quiser',
  'Ficar em espera': 'Desliga microfone e áudio sem sair da sala',
  'Configurações do usuário': 'Conta, aparência, voz, notificações e mais',
};

let tip = null, cur = null, timer = 0, lastHide = 0, pressT = 0, swallow = false, pt = null;

function content(el) {
  let name = el.dataset.tn, desc = el.dataset.td, key = el.dataset.tk, ctx = '';
  if (!name && el.classList.contains('st-btn')) { name = el.dataset.tip; const a = el.getAttribute('aria-label') || ''; desc = a.slice(a.indexOf(':') + 1).trim(); }
  if (!name) {
    let t = el.dataset.tipTitle || '';
    const k = t.match(/\(((?:Ctrl|Alt|Shift|F\d)[^)]*)\)/); if (k) { key ||= k[1]; t = t.replace(k[0], ''); }
    const m = t.match(/^(.*?)\s*\((clique direito:[^)]*)\)\s*(.*)$/i) || t.match(/^(.*?)\s*·\s*(clique direito:.*)$/i);
    if (m) { name = m[1]; ctx = m[2]; t = (m[3] || '').trim(); }
    else { const s = t.match(/\s+·\s+|\s+—\s+|:\s+/); name = s ? t.slice(0, s.index) : t; t = s ? t.slice(s.index + s[0].length) : ''; }
    desc ||= t;
  }
  name = (name || '').trim(); if (!name) return null;
  if (key) key = key.replace(/\s*\+\s*/g, '+');
  desc ||= EXPLAIN[name] || '';
  if (ctx) ctx = ctx.replace(/^clique direito:\s*/i, '');
  if (desc) desc = (desc[0].toUpperCase() + desc.slice(1)).replace(/\s+·\s+/g, '\n'); // "… · Redução de ruído: Forte" vira uma segunda linha
  return h('div.rtip-in', h('div.rtip-h', h('b', name), key && h('kbd', key)), desc && h('div.rtip-d', desc), ctx && h('div.rtip-c', h('span', 'Clique direito'), ctx));
}

function place() {
  if (!tip || !cur) return;
  const r = cur.getBoundingClientRect(), w = tip.offsetWidth, ht = tip.offsetHeight, M = 8;
  const above = r.top > window.innerHeight / 2 || r.bottom + ht + M > window.innerHeight;
  let top = above ? r.top - ht - M : r.bottom + M;
  let left = Math.round(r.left + r.width / 2 - w / 2); left = Math.max(M, Math.min(left, window.innerWidth - w - M));
  top = Math.max(M, top);
  tip.style.transform = `translate(${left}px, ${Math.round(top)}px)`;
  tip.classList.toggle('above', above);
  tip.style.setProperty('--ax', `${Math.round(r.left + r.width / 2 - left)}px`);
}
function show(el) {
  const c = content(el); if (!c) return;
  cur = el; watchCur(); tip ||= document.body.appendChild(h('div.rtip', { role: 'tooltip', 'aria-hidden': 'true' }));
  tip.replaceChildren(c); tip.classList.remove('on'); place();
  requestAnimationFrame(() => tip?.classList.add('on'));
}
function hide() { clearTimeout(timer); if (cur) lastHide = Date.now(); cur = null; tip?.classList.remove('on'); }
// o title vira data-tip-title: o navegador não mostra o dele por cima (o texto continua para leitores de tela)
function claim(el) {
  if (el.title) { el.dataset.tipTitle = el.title; if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', el.title); el.removeAttribute('title'); }
}
const target = (e) => (e.target instanceof Element && e.target.closest(SCOPE)) || null;

// ---------- "?" no topo das telas mais complexas: duas ou três linhas do que é aquela tela, só se a pessoa clicar ----------
const HELP = {
  events: { t: 'Como funcionam os Eventos', p: ['Marque uma jogatina com dia, hora e sala de voz. Cada pessoa responde Vou, Talvez ou Não vou.', 'Na hora, quem confirmou recebe um aviso. Dá para criar vagas por função (tanque, cura, rotas) e repetir toda semana.'] },
  wishlist: { t: 'Como funciona a Wishlist', p: ['Junta os jogos que o pessoal deste servidor quer, para vocês combinarem de comprar juntos.', '"Em promoção" mostra os que estão com desconto agora. Os seus você marca em "Minha wishlist".'] },
  voice: { t: 'Como funciona a sala de voz', p: ['É uma chamada sempre aberta: entre e saia quando quiser, sem precisar ligar para ninguém.', 'Embaixo ficam microfone, câmera, transmitir a tela e sair. Indo para outro canal, você continua na chamada: o painel "Voz conectada" fica no canto.'] },
};
let helpPop = null;
const closeHelp = () => { helpPop?.remove(); helpPop = null; document.querySelector('.help-btn.open')?.classList.remove('open'); };
export function helpBtn(key) {
  const x = HELP[key]; if (!x) return null;
  return h('button.ibtn.help-btn', { type: 'button', 'aria-label': x.t, 'aria-haspopup': 'dialog', 'data-tn': 'Como funciona esta tela', onclick: (e) => {
    const b = e.currentTarget; if (helpPop && b.classList.contains('open')) return closeHelp();
    closeHelp(); hide(); b.classList.add('open');
    helpPop = document.body.appendChild(h('div.rhelp', { role: 'dialog', 'aria-label': x.t },
      h('div.rhelp-h', h('b', x.t), h('button.rhelp-x', { type: 'button', 'aria-label': 'Fechar', onclick: closeHelp }, '×')), ...x.p.map(t => h('p', t))));
    const r = b.getBoundingClientRect(), w = helpPop.offsetWidth;
    helpPop.style.top = `${Math.round(r.bottom + 8)}px`; helpPop.style.left = `${Math.round(Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)))}px`;
    requestAnimationFrame(() => helpPop?.classList.add('on'));
  } }, icon('help', 20));
}

export function initTips() {
  // o "?" fecha com Esc, clique fora ou mudança de tela
  document.addEventListener('pointerdown', (e) => { if (helpPop && !(e.target instanceof Element && e.target.closest('.rhelp, .help-btn'))) closeHelp(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && helpPop) { e.stopPropagation(); closeHelp(); } }, true);
  addEventListener('hashchange', closeHelp);
  document.documentElement.classList.add('rtips');
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const el = target(e); if (!el || el === cur) return;
    claim(el); clearTimeout(timer);
    const warm = Date.now() - lastHide < 400 || (cur && tip?.classList.contains('on'));
    timer = setTimeout(() => show(el), warm ? 0 : 350);
  });
  document.addEventListener('pointerout', (e) => {
    const el = target(e); if (!el) return;
    if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
    hide();
  });
  document.addEventListener('focusin', (e) => { const el = target(e); if (el?.matches(':focus-visible')) { claim(el); show(el); } });
  document.addEventListener('focusout', (e) => { if (e.target === cur) hide(); }); // só o foco saindo do próprio botão (o resto da página troca de foco o tempo todo)
  for (const ev of ['pointerdown', 'wheel', 'keydown']) document.addEventListener(ev, (e) => { if (e.pointerType !== 'touch') hide(); }, { capture: true, passive: true });
  // o app dispara 'resize' ao redesenhar partes da tela: o aviso acompanha o botão em vez de sumir
  window.addEventListener('resize', place); window.addEventListener('blur', hide);
  // toque: segurar mostra; o clique que vem ao soltar é engolido para não ligar a câmera sem querer
  document.addEventListener('touchstart', (e) => {
    const el = target(e); if (!el) return; claim(el); clearTimeout(pressT);
    pressT = setTimeout(() => { swallow = true; show(el); }, 450);
  }, { passive: true });
  const endPress = () => { clearTimeout(pressT); if (cur) setTimeout(hide, 1400); };
  document.addEventListener('touchend', endPress, { passive: true }); document.addEventListener('touchmove', () => clearTimeout(pressT), { passive: true });
  document.addEventListener('click', (e) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
  document.addEventListener('contextmenu', (e) => { if (swallow && e.target instanceof Element && e.target.closest(SCOPE)) e.preventDefault(); }, true);
  // o painel de voz redesenha (ping, efeito, quem fala): se o botão sob o aviso foi trocado, o aviso passa para o botão novo
  // no mesmo lugar (ou some, se não há mais botão ali)
  document.addEventListener('pointermove', (e) => { pt = [e.clientX, e.clientY]; }, { passive: true });
}
// só enquanto há um aviso na tela (antes rodava 5x/s o tempo todo, acordando a página parada à toa)
let follow = 0;
function watchCur() {
  if (follow) return;
  follow = setInterval(() => {
    if (!cur) { clearInterval(follow); follow = 0; return; }
    if (cur.isConnected) return;
    const el = pt && document.elementFromPoint(pt[0], pt[1])?.closest(SCOPE);
    if (el) { claim(el); show(el); } else hide();
  }, 200);
}
