// Endereço oficial do servidor (ex.: https://resenha.io; server-info.public_url, server/siteurl.js).
// - Quem abre este servidor por um endereço antigo (VPN, túnel provisório trycloudflare) vê, com destaque, o convite para
//   ir ao oficial. Não redireciona sozinho: o endereço antigo continua sendo o acesso de reserva. O convite só aparece se
//   o oficial responder agora (sem isso, nada muda) e nunca no próprio oficial (sem loop).
// - "Ir para resenha.io" leva o mesmo link (convite /invite/… ou /convite/…) e, para quem está logado, um código de uso
//   único no fragmento (#handoff=…, que não vai a servidor nenhum): no oficial, a página apaga o código da URL, pergunta
//   "Entrar como <conta>?" e só com o sim troca o código por uma sessão (server/handoff.js). A chave da sessão nunca vai na URL, e o código só é gerado em página HTTPS.
// - O destino é sempre o endereço oficial que o servidor informa (public_url): nada da URL aberta escolhe para onde ir
//   (sem redirecionamento aberto). Do link só passam um caminho de convite (/invite/…, /convite/…) e uma tela do app (#/…).
// - No app desktop com a função (lcDesktop.useOfficial, desktop/main.js), a página pede a troca sozinha ao abrir: o app
//   relê este endereço e só troca (levando a sessão) se ele confirmar que é o servidor oficial; quem escolheu este
//   endereço na tela de escolha fica nele. No app antigo, o botão abre a tela de trocar servidor.
// Sem DOM nem armazenamento no carregamento do módulo (testado em node: scripts/servidor-padrao-unit-test.mjs).
export const LATER_KEY = 'lc_official_later', LATER_MS = 7 * 864e5;
const CODE = /^[\w-]{20,64}$/, INVITE_PATH = /^\/(invite|convite)\/[\w-]{4,40}\/?$/, ROUTE = /^#\/[\w@/-]{0,200}$/;

const originOf = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.origin : ''; } catch { return ''; } };

// mostrar o convite? pub = endereço oficial; origin = desta página; laterAt = quando a pessoa escolheu continuar aqui
export function shouldInvite({ pub, origin, laterAt = 0, now = Date.now() }) {
  const p = originOf(pub);
  if (!p || p === origin) return false;
  return !(laterAt > 0 && now - laterAt < LATER_MS);
}

// para onde "Ir para resenha.io" leva: o mesmo convite (cadastro ou servidor), a mesma tela (#/…) e o código da sessão
export function officialTarget({ pub, pathname = '/', hash = '', signup = '', handoff = '' }) {
  const base = originOf(pub); if (!base) return '';
  const path = signup && /^[\w-]{4,40}$/.test(signup) ? '/convite/' + signup : INVITE_PATH.test(pathname) ? pathname : '/';
  const route = ROUTE.test(hash) ? hash : '';
  if (handoff && CODE.test(handoff)) return `${base}${path}#handoff=${handoff}${route ? '&to=' + encodeURIComponent(route) : ''}`;
  return base + path + route;
}

// #handoff=<código>[&to=<#/tela>] -> { code, to } (ou null)
export function readHandoff(hash) {
  const m = /^#handoff=([\w-]{20,64})(?:&to=([^&]*))?$/.exec(hash || '');
  if (!m) return null;
  let to = ''; try { to = decodeURIComponent(m[2] || ''); } catch { to = ''; }
  return { code: m[1], to: ROUTE.test(to) ? to : '' };
}

// "Entrar como <conta>?" antes de criar a sessão (um link com o código de outra conta não loga ninguém nela sem a pessoa
// ver o nome). who = { username, display_name }. Resolve true só no clique em "Entrar como @…"
export function askAccount(who, { doc = document } = {}) {
  return new Promise((resolve) => {
    const el = (tag, css, text) => { const e = doc.createElement(tag); if (css) e.style.cssText = css; if (text) e.textContent = text; return e; };
    const name = who.display_name && who.display_name !== who.username ? `${who.display_name} (@${who.username})` : `@${who.username}`;
    const back = el('div', 'position:fixed;inset:0;z-index:2147482001;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:16px');
    back.id = 'lc-handoff'; back.setAttribute('role', 'dialog'); back.setAttribute('aria-modal', 'true'); back.setAttribute('aria-labelledby', 'lc-handoff-t');
    const card = el('div', 'background:#313338;color:#dbdee1;border-radius:8px;padding:24px;max-width:440px;width:100%;box-shadow:0 8px 40px rgba(0,0,0,.5);font:15px/1.45 "Segoe UI","Noto Sans",sans-serif');
    const title = el('h2', 'margin:0 0 10px;color:#f2f3f5;font-size:20px;overflow-wrap:anywhere', `Entrar como ${name}?`); title.id = 'lc-handoff-t';
    const p = el('p', 'margin:0 0 18px', 'Este link entra nessa conta aqui, sem senha. Se não foi você que clicou agora em "Ir para" no endereço antigo, ou se a conta não é sua, clique em "Não": nada muda e você entra com a sua conta.');
    const row = el('div', 'display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end');
    const btn = (text, primary) => el('button', `border:0;border-radius:4px;padding:10px 16px;font:inherit;cursor:pointer;color:#fff;background:${primary ? '#5865f2' : '#4e5058'};overflow-wrap:anywhere`, text);
    const no = btn('Não', false), yes = btn(`Entrar como @${who.username}`, true);
    const end = (v) => { back.remove(); resolve(v); };
    no.onclick = () => end(false); yes.onclick = () => end(true);
    row.append(no, yes); card.append(title, p, row); back.append(card); doc.body.append(back);
    no.focus(); // o padrão (Enter) é o seguro: não entrar
  });
}

// no boot da página oficial: tira o código da URL na hora, pergunta "Entrar como …?" e só então troca o código por uma
// sessão. Já logado aqui: nunca troca de conta por um link (o código é descartado e a sessão daqui fica).
// Recusou, ou o código não vale mais: descarta e a pessoa entra com a própria conta.
export async function takeHandoff(S, { loc = location, hist = history, storage = localStorage, fetchFn = fetch, ask = askAccount } = {}) {
  const h = readHandoff(loc.hash);
  if (!h) return false;
  try { hist.replaceState(null, '', loc.pathname + loc.search + h.to); } catch { /* sem history: segue */ }
  const post = (what) => fetchFn(`/api/session-handoff/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: h.code }) });
  const drop = async () => { try { await post('discard'); } catch { /* vence sozinho em 60 s */ } };
  if (S.token) { await drop(); return false; }
  try {
    const p = await post('peek');
    const who = p.ok ? await p.json() : null;
    if (!who || typeof who.username !== 'string' || !who.username) return false;
    if (!(await ask(who))) { await drop(); return false; }
    const r = await post('redeem');
    const j = r.ok ? await r.json() : null;
    if (!j || typeof j.token !== 'string' || !j.token) return false;
    S.token = j.token; try { storage.setItem('lc_token', j.token); } catch { /* sem armazenamento: vale nesta aba */ }
    return true;
  } catch { return false; }
}

// o endereço oficial responde agora? (uma imagem: a CSP deixa carregar imagem de qualquer endereço https)
export function officialUp(pub, { timeout = 5000, ImageC = typeof Image === 'function' ? Image : null } = {}) {
  return new Promise((resolve) => {
    const base = originOf(pub); if (!base || !ImageC) return resolve(false);
    const img = new ImageC(); let done = false;
    const end = (v) => { if (done) return; done = true; clearTimeout(t); img.onload = img.onerror = null; resolve(v); };
    const t = setTimeout(() => end(false), timeout);
    img.onload = () => end(true); img.onerror = () => end(false);
    img.src = `${base}/icons/icon-192.png?t=${Date.now()}`;
  });
}

const hostOf = (u) => { try { return new URL(u).host; } catch { return u; } };

// convite com destaque (só no endereço antigo; ver o topo do arquivo). api(method, path) = a da página (state.js)
export async function inviteOfficial({ pub, S, api, doc = document, win = window, up = officialUp }) {
  if (!shouldInvite({ pub, origin: win.location.origin })) return false; // sem endereço oficial ou já nele
  const desk = win.lcDesktop;
  // app desktop com a função: pede a troca sozinho. O app relê este endereço e só troca se ele confirmar que é o
  // servidor oficial (desktop/servidor.js, decideRequest). 'keep' = a pessoa escolheu este endereço na tela de escolha
  // 'other' = o app não reconhece este endereço oficial (instalação própria de outra pessoa): o botão abre a troca de servidor
  let other = false;
  if (desk?.useOfficial) {
    let r = null; try { r = await desk.useOfficial({ auto: true }); } catch { r = null; }
    if (r?.ok || r?.why === 'keep') return false;
    other = r?.why === 'other';
  }
  const pick = desk && (!desk.useOfficial || other); // o app só abre a tela de escolha: a pessoa digita o endereço lá
  let later = 0; try { later = +win.localStorage.getItem(LATER_KEY) || 0; } catch { /* sem armazenamento */ }
  if (!shouldInvite({ pub, origin: win.location.origin, laterAt: later })) return false;
  if (!(await up(pub))) return false; // o oficial está fora: este endereço segue sendo o acesso
  if (doc.getElementById('lc-official')) return false;
  const host = hostOf(pub);
  const el = (tag, css, text) => { const e = doc.createElement(tag); if (css) e.style.cssText = css; if (text) e.textContent = text; return e; };
  const back = el('div', 'position:fixed;inset:0;z-index:2147482000;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:16px');
  back.id = 'lc-official'; back.setAttribute('role', 'dialog'); back.setAttribute('aria-modal', 'true'); back.setAttribute('aria-labelledby', 'lc-official-t');
  const card = el('div', 'background:#313338;color:#dbdee1;border-radius:8px;padding:24px;max-width:440px;width:100%;box-shadow:0 8px 40px rgba(0,0,0,.5);font:15px/1.45 "Segoe UI","Noto Sans",sans-serif');
  const title = el('h2', 'margin:0 0 10px;color:#f2f3f5;font-size:20px', `O Resenha agora fica em ${host}`); title.id = 'lc-official-t';
  const how = pick ? ` Na tela que vai abrir, digite ${host} e clique em Conectar.` : S.token && !desk && win.location.protocol === 'https:' ? ' Você continua conectado com a sua conta.' : '';
  const p = el('p', 'margin:0 0 18px', `Este endereço (${win.location.host}) é antigo e pode parar de funcionar. No endereço oficial, tudo funciona de qualquer lugar, sem VPN.${how}`);
  const err = el('p', 'margin:0 0 12px;color:#f23f43;min-height:0');
  const row = el('div', 'display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end');
  const btn = (text, primary) => el('button', `border:0;border-radius:4px;padding:10px 16px;font:inherit;cursor:pointer;color:#fff;background:${primary ? '#5865f2' : '#4e5058'}`, text);
  const stay = btn('Continuar neste endereço', false), go = btn(`Ir para ${host}`, true);
  row.append(stay, go); card.append(title, p, err, row); back.append(card); doc.body.append(back);
  go.focus();
  stay.onclick = () => { try { win.localStorage.setItem(LATER_KEY, String(Date.now())); } catch { /* idem */ } back.remove(); };
  go.onclick = async () => {
    go.disabled = stay.disabled = true; err.textContent = '';
    try {
      if (desk?.useOfficial && !pick) {
        const r = await desk.useOfficial();
        if (r?.ok) return;
        if (r?.why !== 'other') throw new Error(r?.why === 'offline' ? `${host} não respondeu agora. Tente de novo em instantes.` : 'Não deu para conferir este servidor agora. Tente de novo em instantes.');
      }
      if (desk?.changeServer) { back.remove(); await desk.changeServer(); return; }
      // sessão só por página HTTPS (por http, alguém no caminho poderia trocar esta página); sem o código: entra de novo lá
      let handoff = '';
      if (S.token && win.location.protocol === 'https:') { try { handoff = (await api('POST', '/session-handoff'))?.code || ''; } catch { handoff = ''; } }
      let signup = ''; try { signup = win.sessionStorage.getItem('lc_signup') || ''; } catch { /* idem */ }
      win.location.href = officialTarget({ pub, pathname: win.location.pathname, hash: win.location.hash, signup, handoff });
    } catch (e) { err.textContent = e.message; go.disabled = stay.disabled = false; }
  };
  return true;
}
