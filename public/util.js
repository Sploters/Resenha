// DOM helper: h('div.cls#id', {onclick, style:{}}, ...children)
// botão ocupado: enquanto a ação (Promise) não termina, o botão fica com um spinner discreto (só depois de 250 ms, para
// ações rápidas não piscarem) e ignora cliques repetidos (nada de pedido duplicado). Automático para todo <button> criado
// com h() cujo onclick devolve uma Promise; busy(el, promise) faz o mesmo à mão.
import { I } from './icones.js';
export { md, SHORT, publicOrigin, setPublicOrigin, loadPublicOrigin, joinCodes, callCodes, inviteCodes, stripInvites, clipLinkIds, stripClipLinks, clipLink, clipVideoLink, clipFileName, downloadUrl, inviteText, isImageUrl, onlyEmoji, EMOJIS, fitVideoModal, fsVideo, whenGone, listenWhile, thumbUrl } from './markdown.js';
export function busy(el, p) {
  if (!p || typeof p.then !== 'function') return p;
  el.classList.add('busy'); el.setAttribute('aria-busy', 'true');
  const done = () => { clearTimeout(t); el.classList.remove('busy'); el.removeAttribute('aria-busy'); };
  const t = setTimeout(done, 30000); // segurança: uma ação que nunca termina não trava o botão para sempre
  p.then(done, done);
  return p;
}
function busyHandler(el, fn) {
  return function (e) {
    el = this?.nodeType === 1 ? this : el; // o botão que recebeu o clique (morph pode ter mantido o elemento antigo)
    if (el.classList.contains('busy')) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    return busy(el, fn.call(this, e));
  };
}
// Passos lentos do próprio app (≥ 50 ms): o registro de travadas (public/rum.js) diz qual foi. O navegador só aponta o
// despachante abaixo, igual para todo clique, ou nada, quando a página nem chegou a rodar. Só nome do passo e tempo.
export const slowSteps = [];
export function noteStep(name, t0) {
  const t1 = performance.now(); if (t1 - t0 < 50) return;
  slowSteps.push({ at: t0, ms: Math.round(t1 - t0), name: String(name).replace(/\d{6,}/g, '#').slice(0, 80) }); if (slowSteps.length > 30) slowSteps.shift();
}
// elemento em poucas palavras, sem texto da tela (nomes de pessoas): tag, 1ª classe e a ação (data-k)
const elName = (el) => (el?.tagName ? el.tagName.toLowerCase() + (el.classList?.[0] ? '.' + el.classList[0] : '') + (el.dataset?.k ? `[${el.dataset.k}]` : '') : '?');
// ouvintes do h(): um despachante por tipo e a função em el.__on, para o morph() poder trocar a função de um elemento
// reaproveitado pela do elemento novo (com os dados novos)
function dispatchOn(e) {
  const f = this.__on?.[e.type]; if (!f) return undefined;
  const t0 = performance.now();
  try { return f.call(this, e); } finally { noteStep(e.type + ' ' + elName(this), t0); }
}
// rodinha/toque: os handlers dos h() podem chamar preventDefault (volume do Assistir Junto na rodinha), então ficam
// "não passivos" — mas declarado, senão o Chrome avisa "Added non-passive event listener to a scroll-blocking event"
const BLOCKING = /^(wheel|mousewheel|touchstart|touchmove)$/;
function listen(el, type, fn) { const on = (el.__on ||= {}); if (!(type in on)) el.addEventListener(type, dispatchOn, BLOCKING.test(type) ? { passive: false } : undefined); on[type] = fn; }

// Atualiza o elemento `a` (já na página) para ficar igual a `b` (recém-montado pelo h()), mexendo só no que mudou.
// Elementos com a mesma chave (id, data-key, data-uid, data-mid, data-id) ou, sem chave, na mesma posição e com a mesma
// tag são reaproveitados — imagens não recarregam, a rolagem fica onde estava, e o navegador recalcula estilo e layout
// só do que mudou (recriar a lista inteira refazia tudo). Devolve o nó que ficou na página.
const keyOf = (n) => n.nodeType === 1 ? (n.id || n.getAttribute('data-key') || n.getAttribute('data-uid') || n.getAttribute('data-mid') || n.getAttribute('data-id') || null) : null;
export function morph(a, b) {
  if (a === b) return a;
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName || keyOf(a) !== keyOf(b) || a.nodeType !== 1 && a.nodeType !== 3) { a.replaceWith(b); return b; }
  if (a.nodeType === 3) { if (a.data !== b.data) a.data = b.data; return a; }
  for (const at of [...a.attributes]) if (!b.hasAttribute(at.name)) a.removeAttribute(at.name);
  for (const at of b.attributes) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
  if (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') {
    if (a.value !== b.value && a !== document.activeElement) a.value = b.value; // não atropela quem está digitando
    if (a.checked !== b.checked) a.checked = b.checked;
  }
  if (b.__on) { for (const t in b.__on) if (!a.__on || !(t in a.__on)) a.addEventListener(t, dispatchOn); a.__on = { ...b.__on }; }
  else if (a.__on) a.__on = {};
  morphKids(a, b);
  return a;
}
function morphKids(a, b) {
  const old = [...a.childNodes], neu = [...b.childNodes], byKey = new Map(), loose = [];
  for (const n of old) { const k = keyOf(n); if (k) (byKey.get(k) || byKey.set(k, []).get(k)).push(n); else loose.push(n); }
  let li = 0;
  const pairs = neu.map((nb) => { const k = keyOf(nb); if (k) return byKey.get(k)?.shift() || null; while (li < loose.length && loose[li].nodeName !== nb.nodeName) li++; return loose[li++] || null; });
  place(a, neu.map((nb, i) => pairs[i] ? morph(pairs[i], nb) : nb));
}
// Põe exatamente `nodes` como filhos de `p`, nesta ordem, movendo o mínimo: o que saiu é removido no lugar (antes, tirar
// uma linha do meio fazia todas as seguintes serem movidas, e cada movida recalcula estilo e layout).
export function place(p, nodes) {
  const want = new Set(nodes);
  nodes.forEach((n, i) => {
    let cur = p.childNodes[i];
    while (cur && cur !== n && !want.has(cur)) { cur.remove(); cur = p.childNodes[i]; }
    if (cur !== n) p.insertBefore(n, cur || null);
  });
  while (p.childNodes.length > nodes.length) p.lastChild.remove();
}
let fieldSeq = 0;
const KB_ROLE = /^(button|tab|switch|link|checkbox|radio)$/, KB_NATIVE = /^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY|LABEL|OPTION)$/;
// Enter/Espaço num desses (quem já trata a tecla chama preventDefault antes e fica com ela)
if (typeof document !== 'undefined') document.addEventListener('keydown', (e) => {
  const t = e.target; if (e.defaultPrevented || e.repeat || (e.key !== 'Enter' && e.key !== ' ') || e.altKey || e.ctrlKey || e.metaKey || !t?.getAttribute) return;
  if (!KB_ROLE.test(t.getAttribute('role') || '') || KB_NATIVE.test(t.tagName) || t.isContentEditable || t.getAttribute('aria-disabled') === 'true') return;
  e.preventDefault(); t.click();
});
export function h(tag, props, ...kids) {
  const m = tag.match(/^([a-z0-9]*)((?:[.#][\w-]+)*)$/i);
  // <label> só com texto (título de um seletor/lista, sem campo dentro): vira <div class="flab"> com o mesmo visual;
  // um label sem campo associado é erro de acessibilidade ("No label associated with a form field")
  const textOnlyLabel = m[1].toLowerCase() === 'label' && [props, ...kids].every(k => k == null || k === false || typeof k === 'string' || typeof k === 'number' || (typeof k === 'object' && !(k instanceof Node) && !Array.isArray(k) && !('htmlFor' in k) && !('for' in k)));
  const el = document.createElement(textOnlyLabel ? 'div' : (m[1] || 'div'));
  if (textOnlyLabel) el.classList.add('flab');
  // imagens: carregam quando chegam perto da tela e decodificam fora da thread principal (dá para passar loading: 'eager')
  if (el.tagName === 'IMG') { el.loading = 'lazy'; el.decoding = 'async'; }
  for (const p of (m[2].match(/[.#][\w-]+/g) || [])) p[0] === '.' ? el.classList.add(p.slice(1)) : (el.id = p.slice(1));
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'onclick' && el.tagName === 'BUTTON') listen(el, 'click', busyHandler(el, v));
    else if (k.startsWith('on')) listen(el, k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; } } // variáveis CSS (--x) só entram por setProperty
    else if (k === 'class') el.className += ' ' + v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  // campo sem id nem name: o navegador avisa ("A form field element should have an id or name attribute") e o
  // preenchimento automático fica sem referência. Ganha um name próprio; e, se ninguém pediu preenchimento, fica desligado
  // (senão o Chrome passaria a sugerir o que já foi digitado em buscas, mensagens etc.)
  if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') && !el.id && !el.name) {
    el.name = (el.classList[0] || el.type || el.tagName.toLowerCase()) + '-' + (++fieldSeq);
    if (!el.hasAttribute('autocomplete') && !/^(password|email|tel|file|hidden|checkbox|radio|range|color|button|submit)$/.test(el.type)) el.autocomplete = 'off';
  }
  // papel de controle (botão, aba, chave, link…) num elemento que não é de formulário: entra na ordem do Tab, e Enter/Espaço
  // clicam (ouvinte único logo abaixo de h). Antes só o mouse chegava neles (etapa 4, item 16; scripts/passada-telas.mjs AXE=1)
  if (KB_ROLE.test(el.getAttribute('role') || '') && !KB_NATIVE.test(el.tagName) && !el.hasAttribute('tabindex') && el.getAttribute('aria-disabled') !== 'true') el.tabIndex = 0;
  if (el.tagName === 'INPUT' && el.type === 'color' && !el.hasAttribute('aria-label') && !el.title) el.setAttribute('aria-label', 'Escolher uma cor');
  const add = (c) => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c.nodeType ? c : document.createTextNode(String(c))); };
  kids.forEach(add);
  return el;
}

// emoji escolhido para um som do soundboard; sem escolha (ou o 🔊 que era colocado sozinho antes) mostra o ícone de alto-falante
export const soundEmoji = (e) => (e && e !== '🔊' ? e : icon('vol', 18));
soundEmoji.raw = (e) => (e && e !== '🔊' ? e : '');
// logo do Resenha (docs/marca/Resenha-Rounded.png; gerada por scripts/logo.ps1): botão Resenha da barra lateral (rail.js) e
// prévias do ícone do app (settings.js)
export const logoImg = (size) => { const i = h('img.rs-logo', { src: '/icons/logo-96.png', alt: '', width: size, height: size, loading: 'eager' }); i.setAttribute('draggable', 'false'); return i; };
// Os ícones vêm em três arquivos (icones.js). Pedido antes de o dele chegar: o elemento sai no tamanho certo, vazio, com
// data-ic (passa junto em clones e no morph), e é desenhado assim que o arquivo chega
let moreP = null, moreAt = 0, allIcons = false; const blank = new Set();
export const iconsReady = () => allIcons;
export function loadIcons() {
  if (moreP || Date.now() - moreAt < 3000) return moreP; moreAt = Date.now();
  return moreP = Promise.all([import('./iconesapp.js'), import('./iconesmais.js')]).then(([, m]) => {
    Object.assign(I, m.default); allIcons = true;
    for (const s of new Set([...blank, ...document.querySelectorAll('svg[data-ic]')])) { const n = s.dataset.ic; if (n && I[n]) { delete s.dataset.ic; s.replaceChildren(); drawIcon(s, n); } }
    blank.clear();
  }, () => { moreP = null; }); // sem rede: tenta de novo no próximo ícone pedido (3 s depois)
}
export const icon = (name, size) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'icon');
  if (size) { s.style.width = s.style.height = size + 'px'; }
  if (!I[name] && name && !allIcons) { s.setAttribute('viewBox', '0 0 24 24'); s.dataset.ic = name; blank.add(s); loadIcons(); return s; }
  return drawIcon(s, name);
};
const drawIcon = (s, name) => {
  s.setAttribute('viewBox', I[name]?.vb || '0 0 24 24'); // vb: ícone desenhado noutra grade (ex.: 32×32)
  if (I[name]?.ov) s.style.overflow = 'visible';
  const def = I[name] || '', path = (d) => { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); return p; };
  if (typeof def === 'string') { path(def); return s; }
  // ícone sólido com recortes vazados: { parts: [d...], t? } (evenodd; t = transform do grupo, ex.: desenhado reto e girado)
  if (def.parts) {
    const g = def.t ? s.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'g')) : s; if (def.t) g.setAttribute('transform', def.t);
    for (const d of def.parts) { const p = path(d); p.setAttribute('fill-rule', 'evenodd'); g.append(p); }
    return s;
  }
  // ícone com partes em traço: { fill, stroke } (o traço usa a cor do texto, largura 2, pontas redondas)
  if (def.fill) path(def.fill);
  if (def.stroke) { const p = path(def.stroke); p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '2'); p.setAttribute('stroke-linecap', 'round'); }
  return s;
};

export const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const initials = (s) => (s || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 3).toUpperCase();

// enquadramento "x,y,zoom" (x/y em %, zoom 1–3) aplicado a um <img> com object-fit: cover
export const parsePos = (s) => { const m = String(s || '').split(',').map(Number); return m.length === 3 && m.every(Number.isFinite) ? { x: m[0], y: m[1], z: m[2] } : { x: 50, y: 50, z: 1 }; };
export function framePos(img, s, round = false) {
  const p = parsePos(s); img.style.objectFit = 'cover'; img.style.objectPosition = p.x + '% ' + p.y + '%';
  img.style.transformOrigin = p.x + '% ' + p.y + '%'; img.style.transform = p.z > 1 ? 'scale(' + p.z + ')' : '';
  // o zoom (scale) aumenta a imagem além da caixa; recorta de volta ao tamanho original (o .avatar não esconde o que vaza, por causa do status)
  const k = 1 - 1 / p.z, f = (n) => +n.toFixed(2) + '%';
  img.style.clipPath = p.z <= 1 ? '' : round ? `circle(${f(50 / p.z)} at ${f(p.x + (50 - p.x) / p.z)} ${f(p.y + (50 - p.y) / p.z)})`
    : `inset(${f(p.y * k)} ${f((100 - p.x) * k)} ${f((100 - p.y) * k)} ${f(p.x * k)})`;
  return img;
}
// foto enviada (/files/<id>.png|jpg|webp|avif/...) no tamanho em que aparece: versão WebP menor gerada pelo servidor
// (server/thumbs.js; o dobro em telas de alta densidade). GIF vira WebP animado do tamanho certo (um ícone de 48 px em GIF
// de 7 MB era baixado inteiro); o endereço segue com ".gif?" (freeze.js/awaypause.js reconhecem como animado).
// Endereços externos ficam como estão.
const IMG_FILE = /^\/files\/([a-f0-9]{24}\.(?:png|jpe?g|webp|bmp|avif|gif))\//i;
// Avatares padrão (/avatars/<n>.png, 554–1024 px) têm versões de 64/128/256 px em /avatars/s<lado>/<n>.webp
// (scripts/avatar-sizes.mjs): antes um avatar de 24 px baixava e decodificava a imagem de 554 px (~13 KB; a de 64 px tem ~1,6 KB).
const DEF_AV = /^\/avatars\/(\d+)\.(?:png|webp|jpe?g)$/i, AV_SIZES = [64, 128, 256];
// versão da pasta de avatares (server/static.js, <meta name="lc-av">): com ela o servidor manda cache longo (immutable)
let AV_V = null; const avV = () => (AV_V ??= (typeof document !== 'undefined' && document.querySelector?.('meta[name="lc-av"]')?.content) || '');
// cover: foto de perfil (recorte quadrado/redondo): o servidor garante o lado menor (?c=1) e a densidade vai até 3x (num
// celular 3x o avatar de 40 px pedia 80 e aparecia em 120 pixels da tela); são poucos KB por foto
export function imgUrl(url, size, cover = false) {
  const px = Math.round(size * Math.min(cover ? 3 : 2, Math.max(1, window.devicePixelRatio || 1)));
  const d = DEF_AV.exec(String(url || '')); if (d) { const sz = AV_SIZES.find(x => x >= px); return sz ? `/avatars/s${sz}/${d[1]}.webp${avV() ? '?v=' + avV() : ''}` : url; }
  const m = IMG_FILE.exec(String(url || '')); if (!m) return url;
  return `/thumbs/${m[1]}?s=${px}${cover ? '&c=1' : ''}`;
}
// srcset da foto enviada: as versões do servidor (server/thumbs.js, lado maior até 320/480/640/960 px) com a largura real
// de cada uma (precisa da largura e altura do anexo); o navegador escolhe pela largura na tela e pela densidade. GIF fica
// de fora: freeze.js/awaypause.js trocam o src para o quadro parado, e o srcset passaria por cima.
export function imgSrcset(url, w, hgt) {
  const m = IMG_FILE.exec(String(url || '')); w = +w; hgt = +hgt;
  if (!m || /\.gif$/i.test(m[1]) || !(w > 0 && hgt > 0)) return '';
  const out = [];
  for (const sz of [320, 480, 640, 960]) {
    const k = Math.min(1, sz / Math.max(w, hgt)); out.push(`/thumbs/${m[1]}?s=${sz} ${Math.max(1, Math.round(w * k))}w`);
    if (k === 1) break; // a foto já cabe inteira: as versões maiores seriam iguais
  }
  return out.join(', ');
}
// capa (background-image) que só baixa quando aparece na tela, e no tamanho em que aparece. A capa do servidor na lateral
// (GIF animado: ~1 MB em 960 px) era baixada ao abrir o app no celular com a lateral fora da tela, disputando a banda com a
// foto do chat que é o maior elemento da tela (Lighthouse mobile, 2026-12-05). Já mostrada uma vez: entra na hora (a lateral
// é redesenhada a toda hora e a capa piscaria).
const bgShown = new Map(); let bgIO = null;
const cssUrl = (u) => `url("${String(u).replace(/["\\\n]/g, encodeURIComponent)}")`;
// onSrc(src): avisa a URL que foi para o fundo (banneranim.js prepara o quadro parado do GIF com ela)
export function lazyBg(el, url, size = 480, onSrc = null) {
  // a chave pela imagem: a lateral é redesenhada com morph(), que reaproveitava a capa do servidor anterior (mesma tag, mesma
  // posição) e só copiava os atributos — o elemento novo, o observado, nunca entrava na página e a capa ficava só no fundo
  // azul ao trocar para um servidor ainda não visto (com F5 aparecia). Com a chave, outra imagem = outro elemento
  if (!el.getAttribute('data-key')) el.setAttribute('data-key', 'bg:' + url);
  if (bgShown.has(url)) { el.style.backgroundImage = cssUrl(bgShown.get(url)); onSrc?.(bgShown.get(url)); return el; }
  if (typeof IntersectionObserver !== 'function') { const s = imgUrl(url, size); el.style.backgroundImage = cssUrl(s); onSrc?.(s); return el; }
  bgIO ||= new IntersectionObserver((es) => {
    for (const e of es) {
      const t = e.target; if (!t.isConnected) { bgIO.unobserve(t); continue; }
      if (!e.isIntersecting) continue;
      bgIO.unobserve(t);
      const max = +t.dataset.bgs || 480, src = imgUrl(t.dataset.bg, Math.min(max, Math.ceil(e.boundingClientRect.width) || max));
      bgShown.set(t.dataset.bg, src); t.style.backgroundImage = cssUrl(src); t.__bgSrc?.(src);
    }
  }, { rootMargin: '100px' });
  el.dataset.bg = url; el.dataset.bgs = size; if (onSrc) el.__bgSrc = onSrc; bgIO.observe(el); return el;
}
// roda fn(el) uma vez, quando el chega perto da tela (capa de vídeo: o navegador baixa o poster na hora, mesmo longe da
// tela, e não tem loading="lazy" para ele). Sem IntersectionObserver: roda na hora
// Só observa quando el já está na página: observado ainda solto, a 1ª conferência dava "fora da página" e ele saía da lista
// para sempre se entrasse na página depois (a capa nunca vinha). Solto por mais de 15 s: desiste (não segura o elemento)
let nearIO = null, nearRaf = 0;
const nearWait = new Set();
const nearFlush = () => {
  nearRaf = 0; const now = performance.now();
  for (const el of nearWait) {
    if (el.isConnected) { nearWait.delete(el); nearIO.observe(el); } else if (now - el.__nearAt > 15000) { nearWait.delete(el); delete el.__near; }
  }
  if (nearWait.size) nearRaf = setTimeout(nearFlush, 250); // o que ainda está solto: confere sem pressa
};
export function whenNear(el, fn) {
  if (typeof IntersectionObserver !== 'function') { fn(el); return el; }
  nearIO ||= new IntersectionObserver((es) => {
    for (const e of es) {
      const t = e.target; if (!t.isConnected) { nearIO.unobserve(t); continue; }
      if (!e.isIntersecting) continue;
      nearIO.unobserve(t); const f = t.__near; delete t.__near; f?.(t);
    }
  }, { rootMargin: '600px 0px', scrollMargin: '600px 0px' }); // scrollMargin: a margem também dentro da lista que rola (#msgs)
  el.__near = fn;
  if (el.isConnected) nearIO.observe(el);
  else { el.__nearAt = performance.now(); nearWait.add(el); nearRaf ||= requestAnimationFrame(nearFlush); }
  return el;
}
// foto no tamanho de verdade (com o zoom do enquadramento); sem foto, a inicial do nome
// nome do status no passar do mouse (a forma da bolinha já diferencia sem depender da cor)
const STATUS_LABEL = { online: 'Online', idle: 'Ausente', dnd: 'Não perturbe', offline: 'Offline', invisible: 'Invisível' };
// foto do avatar sem o círculo vazio enquanto carrega: se outro tamanho da mesma foto já carregou (lista, chat), ele entra na
// hora — o maior já basta; o menor fica até o do tamanho certo chegar (o navegador só troca a imagem quando a nova está pronta)
const avBest = new Map(); // foto -> { src, px } do maior tamanho já carregado
const pxOf = (src) => +(/\/s(\d+)\/|[?&]s=(\d+)/.exec(src) || []).slice(1).find(Boolean) || 0;
const avLoaded = (key, src) => { const px = pxOf(src), b = avBest.get(key); if (!b || px > b.px) avBest.set(key, { src, px }); };
// width/height: o tamanho do avatar já é conhecido (o CSS estica para 100% da caixa); com eles o navegador reserva o
// espaço antes de a imagem chegar e não reclama de "imagem lazy sem dimensões"
function avatarImg(key, want, size) {
  const b = avBest.get(key), wpx = pxOf(want);
  if (b && (b.src === want || (wpx && b.px >= wpx))) return h('img', { src: b.src, alt: '', width: size, height: size });
  // avatar padrão (1 a 6 KB, cache longo): carrega na hora; com "lazy" o círculo ficava vazio até o navegador resolver buscar
  const img = h('img', { src: b ? b.src : want, alt: '', width: size, height: size, loading: DEF_AV.test(key) ? 'eager' : 'lazy', onload: () => avLoaded(key, img.currentSrc || img.src) });
  if (b) { const pre = new Image(); pre.src = want; pre.decode().then(() => { avLoaded(key, want); img.src = want; }, () => { }); }
  return img;
}
// a foto não chegou (rede oscilou): a inicial na cor da pessoa no lugar do círculo vazio, e mais duas tentativas
function avatarFail(el, img, u) {
  const src = img.src, neutral = el.style.background, letter = document.createTextNode(initialOf(u));
  img.replaceWith(letter); el.style.background = u.color || '#5865f2';
  const retry = (wait, next) => setTimeout(() => {
    if (!letter.parentNode) return;
    const pre = new Image(); pre.onerror = next || null;
    pre.onload = () => { if (!letter.parentNode) return; img.src = src; letter.replaceWith(img); el.style.background = neutral; };
    pre.src = src;
  }, wait);
  retry(1500, () => retry(8000));
}
const initialOf = (u) => (u?.display_name || u?.username || '?')[0].toUpperCase();
export function avatar(u, size = 40, opts = {}) {
  if (u?.bot) return h('div.avatar.botav', { style: { width: size + 'px', height: size + 'px' }, title: 'Bot de música' }, icon('musicbot', Math.round(size * .56)));
  const el = h('div.avatar', { style: { width: size + 'px', height: size + 'px', fontSize: Math.round(size * .42) + 'px', background: u?.avatar ? 'var(--bg-mod-hover, #35373c)' : u?.color || '#5865f2' } }); // com foto: fundo neutro até ela carregar (antes piscava a cor da pessoa)
  // piso de 40 (era 64): o avatar de 40 px do chat em tela de densidade 1,75 pedia 112 e levava a versão de 128 (um GIF de
  // perfil de 53 KB; Lighthouse mobile, 2026-12-05); agora leva a de 96
  if (u?.avatar) {
    const img = avatarImg(u.avatar, imgUrl(u.avatar, Math.max(40, size * Math.min(3, parsePos(u.avatar_pos).z)), true), size);
    img.addEventListener('error', () => avatarFail(el, img, u), { once: true });
    el.append(framePos(img, u.avatar_pos, true));
  } else el.append(initialOf(u));
  if (opts.status !== false && u) el.append(h('div.status.s-' + (u.status || 'offline'), { title: STATUS_LABEL[u.status] || 'Offline', style: opts.ring ? { borderColor: opts.ring, '--st-hole': opts.ring } : null }));
  return el;
}

// ---- tempo ----
const pad = (n) => String(n).padStart(2, '0');
let H12 = false; export const setHour12 = (v) => { H12 = !!v; };
export const clock = (t) => { const d = new Date(+t); if (H12) return `${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`; return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export function stamp(t) {
  const d = new Date(+t), n = new Date(), y = new Date(Date.now() - 864e5);
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(d, n)) return `Hoje às ${clock(t)}`;
  if (same(d, y)) return `Ontem às ${clock(t)}`;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${clock(t)}`;
}
export const dayLabel = (t) => new Date(+t).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
export const sameDay = (a, b) => new Date(+a).toDateString() === new Date(+b).toDateString();
export const bytes = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? (n / 1024).toFixed(0) + ' KB' : n + ' B';

// ---- horário que se ajusta para quem lê: <t:SEGUNDOS:FORMATO> ----
// t 21:30 · T 21:30:15 · d 11/11/2026 · D 11 de novembro de 2026 · f (padrão) com a hora · F com o dia da semana · R "em 2 horas"
export const TS_FORMATS = [['R', 'Relativo'], ['t', 'Hora'], ['T', 'Hora com segundos'], ['d', 'Data curta'], ['D', 'Data'], ['f', 'Data e hora'], ['F', 'Dia da semana, data e hora']];
const RTF = typeof Intl !== 'undefined' && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' }) : null;
export function relTime(ms) {
  const diff = (ms - Date.now()) / 1000, a = Math.abs(diff);
  const [v, u] = a < 45 ? [diff, 'second'] : a < 2700 ? [diff / 60, 'minute'] : a < 79200 ? [diff / 3600, 'hour'] : a < 2160000 ? [diff / 86400, 'day'] : a < 26e6 ? [diff / 2592000, 'month'] : [diff / 31536000, 'year'];
  return RTF ? RTF.format(Math.round(v), u) : new Date(ms).toLocaleString('pt-BR');
}
export function tsText(sec, f = 'f') {
  const t = sec * 1000, d = new Date(t); if (!isFinite(d)) return '?';
  const secs = H12 ? clock(t).replace(' ', ':' + pad(d.getSeconds()) + ' ') : clock(t) + ':' + pad(d.getSeconds());
  switch (f) {
    case 'R': return relTime(t);
    case 't': return clock(t);
    case 'T': return secs;
    case 'd': return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
    case 'D': return dayLabel(t);
    case 'F': return `${d.toLocaleDateString('pt-BR', { weekday: 'long' })}, ${dayLabel(t)} às ${clock(t)}`;
    default: return `${dayLabel(t)} às ${clock(t)}`;
  }
}
export const tsHtml = (sec, f) => `<span class="md-ts" data-ts="${sec}" data-f="${f}" title="${esc(tsText(sec, 'F'))} (no seu horário)">${esc(tsText(sec, f))}</span>`;
// relativos ("há 5 minutos") andam sozinhos
setInterval(() => { for (const el of document.querySelectorAll('.md-ts[data-f="R"]')) { const x = relTime(+el.dataset.ts * 1000); if (el.textContent !== x) el.textContent = x; } }, 20e3);
// texto simples (notificações, respostas, prévias): o carimbo vira o horário de quem lê
export const plainTs = (s) => String(s || '').replace(/<t:(-?\d{1,12})(?::([tTdDfFR]))?>/g, (_, sec, f) => tsText(+sec, f || 'f'));

// ---- links sem rastreio: tira utm_*, fbclid, si= etc. antes de enviar ----
const TRACK_ANY = /^(utm_\w+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|yclid|ttclid|twclid|igshid|igsh|_hsenc|_hsmi|__hs\w+|mkt_tok|oly_anon_id|oly_enc_id|rb_clickid|s_cid|vero_id|vero_conv|wickedid|srsltid|_gl|ref_src|ref_url|sms_ss|awc|epik|li_fat_id|__s|ss_source|ss_campaign_id)$/i;
const TRACK_SITE = [
  [/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/, /^(si|feature|pp|embeds_referring_euri|source_ve_path)$/],
  [/(^|\.)spotify\.(com|link)$/, /^(si|context|nd|_branch_match_id|_branch_referrer|utm_\w+)$/],
  [/(^|\.)(twitter\.com|x\.com)$/, /^(s|t|ref_src|ref_url|src)$/],
  [/(^|\.)(instagram\.com|threads\.net|threads\.com)$/, /^(igsh|igshid|xmt|slof)$/],
  [/(^|\.)tiktok\.com$/, /^(_t|_r|_d|is_from_webapp|sender_device|sender_web_id|share_app_id|share_item_id|share_link_id|social_sharing|tt_from|u_code|timestamp|checksum|is_copy_url|web_id|user_id|sec_user_id|share_author_id|utm_\w+)$/],
  [/(^|\.)reddit\.com$/, /^(share_id|rdt|correlation_id|ref|ref_source|ref_campaign|context)$/],
  [/(^|\.)amazon\.[a-z.]+$/, /^(ref|ref_|pd_rd_\w+|pf_rd_\w+|psc|content-id|crid|sprefix|qid|sr|dib|dib_tag|_encoding|linkCode|linkId|tag|th|social_share|starsLeft|skipTwisterOG|smid|spIA|sp_csd|camp|creative|creativeASIN|ascsubtag)$/],
  [/(^|\.)google\.[a-z.]+$/, /^(ved|ei|sa|usg|sxsrf|gs_lcp|gs_lp|gs_lcrp|sclient|oq|aqs|sourceid|uact|bih|biw|iflsig|rlz|sca_esv|sca_upv|dpr|stick)$/],
  [/(^|\.)linkedin\.com$/, /^(trk|trkInfo|lipi|originalSubdomain|trackingId|refId|midToken|midSig|eid|otpToken)$/],
  [/(^|\.)(facebook\.com|fb\.watch|fb\.com)$/, /^(mibextid|rdid|sfnsn|__tn__|__cft__\[0\]|eid|hc_ref|fref|paipv|extid)$/],
  [/(^|\.)aliexpress\.[a-z.]+$/, /^(spm|scm|scm_id|scm-url|algo_pvid|algo_exp_id|pdp_npi|pdp_ext_f|aff_\w+|sk|gatewayAdapt|_randl_shipto|btsid|ws_ab_test|utparam|gps-id|terminal_id|pvid|af|cv|cn|dp|tt|mall_affr|srcSns|businessType|platform|social_params|shareId|bizType|tracelog)$/],
  [/(^|\.)shopee\.[a-z.]+$/, /^(sp_atk|xptdk|smtt|uls_trackid|mmp_pid|share_channel_code|is_from_login)$/],
  [/(^|\.)mercadoli(vre|bre)\.[a-z.]+$/, /^(tracking_id|matt_\w+|searchVariation|position|search_layout|type|sid|reco_\w+|c_id|c_uid|c_element_order|c_element_id|c_campaign|c_label|c_container_id|c_tracking_id|c_global_position|deal_print_id|polycard_client|wid|is_advertising|ad_domain|ad_position|ad_click_id|ref|forceInApp)$/],
  [/(^|\.)(twitch\.tv)$/, /^(tt_medium|tt_content|sr)$/],
  [/(^|\.)(soundcloud\.com)$/, /^(si|ref|p|c)$/],
  [/(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, /^(invite_code|sender|sfo|mweb_unauth_id)$/],
];
// mexe só na busca do link (o resto fica como foi escrito, sem recodificar); código entre crases fica de fora
export function cleanLinks(text) {
  return String(text).split(/(```[\s\S]*?```|`[^`\n]+`)/).map((part, i) => i % 2 ? part : part.replace(/https?:\/\/[^\s<>]+/g, (raw) => {
    const [, u, tail] = raw.match(/^(.*?)([.,;:!?)\]'"]*)$/);
    let host; try { host = new URL(u).hostname.toLowerCase(); } catch { return raw; }
    const q = u.indexOf('?'), hashAt = u.indexOf('#', q < 0 ? 0 : q);
    let base = q < 0 ? (hashAt < 0 ? u : u.slice(0, hashAt)) : u.slice(0, q);
    const query = q < 0 ? '' : u.slice(q + 1, hashAt < 0 ? undefined : hashAt), hash = hashAt < 0 ? '' : u.slice(hashAt);
    const site = TRACK_SITE.filter(([h]) => h.test(host)).map(([, r]) => r);
    let changed = false;
    if (/(^|\.)amazon\./.test(host) && /\/ref=[^/]*$/.test(base)) { base = base.replace(/\/ref=[^/]*$/, ''); changed = true; }
    const kept = !query ? [] : query.split('&').filter(kv => {
      if (!kv) return false;
      let k = kv.split('=')[0]; try { k = decodeURIComponent(k.replace(/\+/g, ' ')); } catch { }
      const drop = TRACK_ANY.test(k) || site.some(r => r.test(k)); if (drop) changed = true; return !drop;
    });
    if (!changed) return raw;
    return base + (kept.length ? '?' + kept.join('&') : '') + hash + tail;
  })).join('');
}

// ---------- skeletons de carregamento ----------
// formas cinza com um brilho passando, no lugar de "Carregando…": a tela já mostra o formato do que vai chegar.
// Larguras variam (determinísticas) para não parecer uma grade repetida. role=status + aria-busy para leitores de tela.
const W = [62, 38, 80, 54, 70, 45, 88, 33];
export function skeleton(kind = 'rows', n = 6) {
  const bar = (w, cls = '') => h('i.sk-bar' + cls, { style: { width: w + '%' } });
  let items;
  if (kind === 'msgs') items = Array.from({ length: n }, (_, i) => h('div.sk-msg', h('i.sk-av'), h('div.sk-lines', bar(18 + (i % 3) * 6, '.sk-name'), bar(W[i % 8]), i % 3 === 1 && bar(W[(i + 3) % 8]))));
  else if (kind === 'cards') items = Array.from({ length: n }, (_, i) => h('div.sk-card', h('i.sk-thumb'), bar(W[i % 8]), bar(W[(i + 2) % 8] / 2)));
  else items = Array.from({ length: n }, (_, i) => h('div.sk-row', h('i.sk-av.sm'), h('div.sk-lines', bar(W[i % 8]), i % 2 === 0 && bar(W[(i + 5) % 8] / 1.6, '.sk-sub'))));
  return h('div.skeleton.sk-' + kind, { role: 'status', 'aria-busy': 'true', 'aria-label': 'Carregando' }, items);
}
// tela inteira carregando (telas abertas sob demanda): título de verdade + cartões cinza
export const screenSkeleton = (title) => h('div.sk-screen', h('div#topbar', h('span', title)), h('div.sk-screen-body', skeleton('cards', 6)));

// espera a pessoa parar de digitar (filtros de listas grandes): roda fn só depois de ms sem novas chamadas
// rola SÓ a caixa até o elemento ('center', 'start' ou 'nearest'). O scrollIntoView rola também todos os pais que podem rolar,
// inclusive os de overflow escondido (#content, #app, a página): com algo sobrando abaixo do chat, o app inteiro subia
export function scrollInBox(box, el, block = 'center') {
  if (!box || !el) return;
  const b = box.getBoundingClientRect(), r = el.getBoundingClientRect(), top = r.top - b.top, view = box.clientHeight;
  const d = block === 'start' ? top : block === 'center' ? top - (view - r.height) / 2
    : top < 0 ? top : r.bottom - b.top > view ? Math.min(top, r.bottom - b.top - view) : 0;
  if (d) box.scrollTop += d;
}
export function debounce(fn, ms = 150) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
