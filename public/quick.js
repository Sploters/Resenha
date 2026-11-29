// Painéis rápidos: dispositivos de áudio, cancelamento de eco/ruído e status — sem abrir as configurações.
import { pulse } from './motion.js';
import { h, icon, avatar, framePos, imgUrl } from './util.js';
import { openNews } from './changelog.js';
import { styleName } from './themes.js';
import { S, tryApi, toast, savePrefs, setDevice, popout, closeFloating, focusOn, setFocus } from './state.js';
import { toggle, noiseCards } from './ui.js';

const STATUS = [['online', 'Online', 's-online', ''], ['idle', 'Ausente', 's-idle', ''], ['dnd', 'Não perturbe', 's-dnd', 'Silencia notificações'], ['invisible', 'Invisível', 's-offline', 'Aparece offline']];

async function devices(kind) {
  try { const ds = await navigator.mediaDevices.enumerateDevices(); return ds.filter(d => d.kind === kind); } catch { return []; }
}
export function applyOutput(voice) {
  for (const p of voice.peers.values()) { p.audioEl?.setSinkId?.(S.prefs.outputId).catch(() => { }); p.screenAudioEl?.setSinkId?.(S.prefs.outputId).catch(() => { }); }
}

// ---------- volume por usuário: controle deslizante até 200% + campo numérico até 1000% ----------
export const MAX_VOL = 1000;
const VOL_STEPS = [[0, 'Mudo'], [50, '50%'], [100, '100%'], [200, '200%'], [400, '400%']];
export function volumeControl(voice, uid, kind = 'mic', label) {
  const get = () => (kind === 'screen' ? voice.streamVolumes[uid] ?? 100 : voice.volOf(uid));
  const set = (v) => {
    v = Math.round(Math.max(0, Math.min(MAX_VOL, Number.isFinite(v) ? v : 100)));
    kind === 'screen' ? voice.setStreamVolume(uid, v) : voice.setVolume(uid, v); savePrefs(); sync();
  };
  // escala do controle deslizante: 0–100% na primeira metade, 100–400% na segunda (mais precisão perto do normal)
  const toPos = (v) => (v <= 100 ? v / 2 : 50 + (Math.min(v, 400) - 100) / 6);
  const fromPos = (p) => (p <= 50 ? p * 2 : 100 + (p - 50) * 6);
  const snap = (v) => (Math.abs(v - 100) < 4 ? 100 : v > 100 ? Math.round(v / 10) * 10 : Math.round(v));
  const rg = h('input.vrange', { type: 'range', min: 0, max: 100, step: .5, 'aria-label': label || 'Volume', oninput: () => set(snap(fromPos(+rg.value))) });
  const num = h('input.volnum', { type: 'number', min: 0, max: MAX_VOL, step: 1, title: `0 a ${MAX_VOL}% (vazio = 100%)`,
    onchange: () => set(num.value.trim() === '' ? 100 : +num.value), onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') num.blur(); } });
  const chips = h('div.vchips', VOL_STEPS.map(([v, l]) => h('button', { 'data-v': v, onclick: () => set(v) }, l)));
  const tag = h('span.vtag');
  const el = h('div.volctl',
    h('div.vchead', h('span.vlab', icon(kind === 'screen' ? 'screen' : 'voice', 16), label || 'Volume'), tag, h('label.volbox', num, h('span', '%'))),
    h('div.vtrack', rg, h('i.vmark', { title: '100%' })),
    chips);
  const sync = () => {
    const v = get(), p = toPos(v);
    rg.value = p; num.value = v;
    el.style.setProperty('--p', p + '%');
    el.classList.toggle('boost', v > 100); el.classList.toggle('muted', v === 0);
    tag.textContent = v === 0 ? 'mudo' : v > 100 ? 'amplificado' : '';
    chips.querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.v === v));
  };
  sync(); return el;
}

// Menu do botão de microfone/fone (como o do Discord): dispositivo em submenu, volume e configurações de voz
export function openAudioPanel(anchor, voice, kind, { openSettings } = {}) {
  const inp = kind === 'in', key = inp ? 'inputId' : 'outputId', dk = inp ? 'audioinput' : 'audiooutput';
  const cur = h('div.dm-subtext', 'Padrão do sistema');
  let fly = null, flyTimer = 0;
  const closeFly = () => { clearTimeout(flyTimer); fly?.remove(); fly = null; };
  const later = () => { clearTimeout(flyTimer); flyTimer = setTimeout(closeFly, 200); };
  const pick = (d) => { setDevice(key, d.deviceId, d.label); closeFly(); refresh(); if (inp) voice.active && voice.rebuildMic(); else applyOutput(voice); };
  const refresh = async () => {
    const list = (await devices(dk)).filter(d => d.deviceId !== 'default' && d.deviceId !== 'communications');
    const all = [{ deviceId: '', label: 'Padrão do sistema' }, ...list], on = all.find(d => d.deviceId === (S.prefs[key] || '')) || all[0];
    cur.textContent = on.label || 'Padrão do sistema'; row.__all = all;
  };
  const openFly = () => {
    clearTimeout(flyTimer); if (fly) return;
    const all = row.__all || [{ deviceId: '', label: 'Padrão do sistema' }];
    fly = h('div.popout.dsub', { onmouseenter: () => clearTimeout(flyTimer), onmouseleave: later },
      all.map(d => h('div.dm-item', { role: 'menuitemradio', 'aria-checked': (S.prefs[key] || '') === d.deviceId, onclick: () => pick(d) },
        h('span.dm-lab', d.label || 'Dispositivo'), h('span.dm-radio' + ((S.prefs[key] || '') === d.deviceId ? '.on' : '')))));
    document.getElementById('layer').append(fly);
    const rr = row.getBoundingClientRect(), card = body.closest('.popout').getBoundingClientRect(), fb = fly.getBoundingClientRect();
    const right = card.right + 4, left = card.left - fb.width - 4;
    fly.style.left = (right + fb.width <= innerWidth - 8 ? right : Math.max(8, left)) + 'px';
    fly.style.top = Math.max(8, Math.min(rr.top - 4, innerHeight - fb.height - 8)) + 'px';
  };
  const row = h('div.dm-item.dm-two', { role: 'menuitem', onmouseenter: openFly, onmouseleave: later, onclick: openFly },
    h('div.dm-label', h('span', inp ? 'Dispositivo de entrada' : 'Dispositivo de saída'), cur), icon('chevr', 18));
  refresh();
  const vol = (title, get, set) => {
    const rg = h('input.dm-range', { type: 'range', min: 0, max: 100, step: 1, 'aria-label': title });
    const paint = () => rg.style.setProperty('--p', rg.value + '%');
    rg.value = get(); paint(); rg.oninput = () => { paint(); set(+rg.value); }; rg.onchange = savePrefs;
    return h('div.dm-vol', h('div.dm-label', title), rg);
  };
  const body = h('div.dmenu', { role: 'menu' },
    row, h('div.dm-sep'),
    inp ? vol('Volume de entrada', () => Math.min(100, S.prefs.inputVolume ?? 100), v => { S.prefs.inputVolume = v; if (voice.micGraph) voice.micGraph.gain.gain.value = v / 100; })
      : vol('Volume de saída', () => S.prefs.volume ?? 100, v => { S.prefs.volume = v; voice.peers.forEach((_, id) => voice.applyVolume(id)); }),
    h('div.dm-sep'),
    openSettings && h('div.dm-item', { role: 'menuitem', onclick: () => { closeFly(); closeFloating(); openSettings('voice'); } }, icon('gear', 18), h('span.dm-lab', 'Configurações de voz')));
  body.addEventListener('mouseover', (e) => { if (!e.target.closest('.dm-two')) later(); });
  const el = popout(anchor, body, 'up'); el.classList.add('quick', 'dmpop');
  const r = anchor.getBoundingClientRect(), bb = el.getBoundingClientRect();
  el.style.top = Math.max(8, r.top - bb.height - 10) + 'px'; el.style.left = Math.max(8, Math.min(r.left - 20, innerWidth - bb.width - 8)) + 'px';
}

// Teste de microfone (medidor + ouvir a si mesmo) e filtros: ruído, eco, porta de ruído
export function openMicPanel(anchor, voice, { openSettings, fx } = {}) {
  const rebuild = async () => { const wasOn = loop; if (voice.active) await voice.rebuildMic(); if (wasOn) voice.micGraph?.setLoopback(true); };
  const fill = h('div.mfill'), meter = h('div.mmeter', fill);
  let loop = false;
  const loopBtn = h('button.btn.grey', { style: { width: '100%' }, onclick: () => {
    loop = !loop; voice.micGraph?.setLoopback(loop);
    loopBtn.textContent = loop ? 'Parar de me ouvir' : 'Ouvir meu microfone'; loopBtn.classList.toggle('red', loop);
  } }, 'Ouvir meu microfone');
  const body = h('div.qpop.micpop',
    h('h4', 'Teste de microfone'), meter, h('small.mhint', voice.micGraph ? 'Fale algo: a barra mostra o que os outros recebem (já com os filtros).' : 'Microfone indisponível nesta chamada.'),
    voice.micGraph && loopBtn, voice.micGraph && h('small.mhint', 'Use fone de ouvido para não dar microfonia.'),
    h('h4', 'Redução de ruído'), noiseCards(S.prefs.noiseMode, v => { if ((S.prefs.noiseMode || 'standard') === v) return; S.prefs.noiseMode = v; savePrefs(); rebuild(); }, { compact: true }),
    h('div.qrow', h('span', 'Cancelamento de eco'), toggle(S.prefs.echo !== false, v => { S.prefs.echo = v; savePrefs(); rebuild(); })),
    h('div.qrow', h('span', 'Porta de ruído'), toggle(!!S.prefs.gate, v => { S.prefs.gate = v; savePrefs(); rebuild(); })),
    fx && h('h4', 'Efeito de voz'),
    fx && h('button.mfx' + (fx.info ? '.on' : ''), { type: 'button', onclick: () => fx.open() },
      h('span.mfx-ic', fx.icon(fx.info?.id || 'none', 22)), h('span.mfx-t', h('b', fx.info ? fx.info.label : 'Sem efeito'), h('small', fx.info ? 'Clique para trocar ou desligar' : 'Robô, esquilo, eco e outros')), icon('chevr', 16)),
    openSettings && h('button.btn.link', { style: { marginTop: '8px' }, onclick: () => { closeFloating(); openSettings('voice'); } }, 'Mais opções de voz…'));
  const el = popout(anchor, body, 'up'); el.classList.add('quick');
  const r = anchor.getBoundingClientRect(), b = el.getBoundingClientRect();
  el.style.top = Math.max(8, r.top - b.height - 10) + 'px'; el.style.left = Math.max(8, Math.min(r.left - 20, innerWidth - b.width - 8)) + 'px';
  voice.holdMic?.(true); // mutado: o medidor continua mostrando o microfone enquanto o teste está aberto
  const iv = setInterval(() => {
    if (!document.body.contains(body)) { clearInterval(iv); voice.holdMic?.(false); if (loop) voice.micGraph?.setLoopback(false); return; }
    const lv = voice.analysers.get(voice.myId)?.level || 0;
    fill.style.width = Math.min(100, Math.round(lv * 160)) + '%'; fill.classList.toggle('hot', lv > .55);
  }, 80);
}

// Cartão do próprio usuário (clique na barra do usuário): banner, status personalizado, editar perfil, status, trocar de conta
// ---------- modo foco ----------
const hm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
export const focusLabel = () => (S.prefs.focusUntil === true ? 'ligado até você desligar' : 'ligado até ' + hm(S.prefs.focusUntil));
export const FOCUS_TIMES = [['1 hora', 60], ['3 horas', 180], ['8 horas', 480], ['24 horas', 1440], ['Até eu desligar', true]];
export const focusUntilOf = (v) => (v === true ? true : Date.now() + v * 60000);
const STATUS_TIMES = [['30 min', 30], ['1 h', 60], ['8 h', 480], ['24 h', 1440]];
// status personalizado: "Limpar depois de…" (hoje = até a meia-noite)
const CS_TIMES = [['Não limpar', 0], ['30 minutos', 30], ['1 hora', 60], ['4 horas', 240], ['Hoje', 'today']];
const csUntil = (v) => { if (!v) return null; if (v === 'today') { const d = new Date(); d.setHours(23, 59, 0, 0); return +d; } return Date.now() + v * 60e3; };
const FOCUS_TIP ='Só mensagens diretas e chamadas avisam. Servidores ficam em silêncio.';
export function openStatusPanel(anchor, { openSettings, openFullProfile, logout } = {}) {
  const body = h('div.mepop');
  // prazos do status (só a própria pessoa sabe): busca ao abrir; o servidor avisa quando vencem (STATUS_UNTIL)
  tryApi('GET', '/me/status-until').then(r => { if (r) { S.statusUntil = r; if (body.isConnected) draw(); } });
  let editing = false, fly = null, flyTimer = 0;
  const closeFly = () => { clearTimeout(flyTimer); fly?.remove(); fly = null; };
  const later = () => { clearTimeout(flyTimer); flyTimer = setTimeout(closeFly, 180); };
  // status e modo foco: popup ao lado que abre só de passar o mouse (o cartão continua aberto, como no status)
  let flyKind = null;
  // clicar no status/horário que já está: só fecha (sem ir ao servidor nem redesenhar tudo)
  // ausente / não perturbe / invisível por um tempo: volta a online sozinho (servidor: status_until)
  const setStatusFor = async (k, min) => { const r = await tryApi('PATCH', '/me', { status: k, status_until: Date.now() + min * 60e3 }); if (r) { S.me = { ...S.me, status: k }; S.statusUntil = { ...S.statusUntil, status_until: r.status_until }; closeFly(); draw(); } };
  const statusRows = () => STATUS.map(([k, l, c, d]) => h('div.stat' + (S.me.status === k ? '.on' : '') + (k !== 'online' ? '.timed' : ''), { onclick: async () => { if (S.me.status === k && !S.statusUntil?.status_until) return closeFly(); if (S.me.status === k) { const r = await tryApi('PATCH', '/me', { status: k, status_until: null }); if (r) { S.statusUntil = { ...S.statusUntil, status_until: null }; closeFly(); draw(); } return; } const r = await tryApi('PATCH', '/me', { status: k }); if (r) { S.me = { ...S.me, status: k }; closeFly(); draw(); } } },
    h('i.sdot.' + c), h('div', h('div', l), S.me.status === k && S.statusUntil?.status_until ? h('small', 'até ' + hm(S.statusUntil.status_until) + ' · clique para deixar sem prazo') : d && h('small', d),
      k !== 'online' && h('div.stat-times', h('small.st-por', 'por'), ...STATUS_TIMES.map(([tl, m]) => h('button', { type: 'button', title: `${l} por ${tl}`, onclick: (e) => { e.stopPropagation(); setStatusFor(k, m); } }, tl))))));
  const focusRows = () => {
    // sem aviso (toast): o cartão já mostra "Ligado"/o horário, e o aviso ficava por cima da lista e fechava o cartão no clique
    const pick = (v) => { if ((v || undefined) === S.prefs.focusUntil) return closeFly(); setFocus(v); closeFly(); draw(); }; // a opção atual: só fecha
    const cur = S.prefs.focusUntil;
    return [h('div.mflyhead', h('b', 'Modo foco'), h('small', FOCUS_TIP)),
      ...FOCUS_TIMES.map(([l, v]) => h('div.stat' + (v === true && cur === true ? '.on' : ''), { onclick: () => pick(focusUntilOf(v)) }, icon(v === true ? 'dm' : 'clock', 16), h('div', h('div', l)))),
      focusOn() && h('div.stat.off', { onclick: () => pick(null) }, icon('x', 16), h('div', h('div', 'Desligar modo foco')))];
  };
  const openFly = (row, kind = 'status') => {
    clearTimeout(flyTimer); if (fly && flyKind === kind) return; closeFly(); flyKind = kind;
    fly = h('div.popout.mefly', { onmouseenter: () => clearTimeout(flyTimer), onmouseleave: later }, kind === 'focus' ? focusRows() : statusRows());
    document.getElementById('layer').append(fly);
    const rr = row.getBoundingClientRect(), card = body.closest('.popout').getBoundingClientRect(), fb = fly.getBoundingClientRect();
    const right = card.right + 6, left = card.left - fb.width - 6;
    if (right + fb.width > innerWidth - 8 && left < 8) { // tela estreita (celular): sem espaço dos lados, abre embaixo da linha, por cima do cartão
      fly.style.zIndex = String((parseInt(getComputedStyle(body.closest('.popout')).zIndex) || 100) + 1);
      fly.style.left = Math.max(8, Math.min(rr.left + 16, innerWidth - fb.width - 8)) + 'px';
      fly.style.top = (rr.bottom + 4 + fb.height <= innerHeight - 8 ? rr.bottom + 4 : Math.max(8, rr.top - fb.height - 4)) + 'px';
      return;
    }
    fly.style.left = (right + fb.width <= innerWidth - 8 ? right : Math.max(8, left)) + 'px';
    fly.style.top = Math.max(8, Math.min(rr.top - 6, innerHeight - fb.height - 8)) + 'px';
  };
  const draw = () => {
    const me = S.me, themed = !!(me.theme_primary && me.theme_accent), color = themed ? me.theme_primary : me.banner_color || me.color || '#5865f2';
    const banner = h('div.mebanner', { style: { background: themed ? `linear-gradient(160deg, ${me.theme_primary}, ${me.theme_accent})` : color } });
    if (me.banner) banner.append(framePos(h('img', { src: imgUrl(me.banner, 960), alt: '', draggable: false }), me.banner_pos));
    const cur = STATUS.find(x => x[0] === me.status) || STATUS[0];
    const csInput = h('input', { value: me.custom_status || '', maxLength: 100, placeholder: 'Qual é o seu status?' });
    const csClear = h('select.mecs-until', { title: 'Limpar o status depois de…', 'aria-label': 'Limpar depois de' }, CS_TIMES.map(([l, v]) => h('option', { value: String(v) }, l)));
    const saveCs = async () => { const r = await tryApi('PATCH', '/me', { custom_status: csInput.value.trim(), custom_status_until: csUntil(csClear.value === 'today' ? 'today' : +csClear.value) }); if (r) { S.statusUntil = { ...S.statusUntil, custom_status_until: r.custom_status_until }; editing = false; draw(); } };
    csInput.onkeydown = (e) => { if (e.key === 'Enter') saveCs(); if (e.key === 'Escape') { editing = false; draw(); } };
    const csBox = editing
      ? h('div.mecs.edit', csInput, csClear, h('button.btn', { onclick: saveCs }, 'Salvar'))
      : h('div.mecs', { title: 'Definir status personalizado', onclick: () => { editing = true; draw(); csInput.focus(); setTimeout(() => body.querySelector('.mecs input')?.focus()); } },
        me.custom_status ? [h('span', (me.status_emoji && !/^<:/.test(me.status_emoji) ? me.status_emoji + ' ' : '') + me.custom_status), S.statusUntil?.custom_status_until && h('small.mecs-t', 'some às ' + hm(S.statusUntil.custom_status_until))] : [icon('plus', 16), h('span.ph', 'Adicionar status personalizado')]);
    const item = (ic, label, fn, extra, hover) => h('div.meitem', { onclick: fn, onmouseenter: hover ? (e) => openFly(e.currentTarget, hover === true ? 'status' : hover) : closeFly, onmouseleave: hover ? later : null }, h('span.mei', ic), h('span.mel', label), extra);
    body.replaceChildren(
      h('div.mehead', banner, h('div.meav', { title: 'Ver perfil completo', onclick: () => { closeFly(); closeFloating(); openFullProfile?.(); } }, avatar(me, 80, { ring: 'var(--bg-float)' })), csBox),
      h('div.mebody',
        h('div.mename', styleName(h('span', me.display_name), me.name_style),
          h('button.mecopy', { title: 'Copiar nome de usuário', onclick: (e) => { navigator.clipboard?.writeText(me.username); toast('Nome de usuário copiado'); pulse(e.currentTarget); } }, icon('copyname', 16))),
        h('div.meun', me.username),
        h('div.megroup',
          item(icon('edit', 16), 'Editar perfil', () => { closeFloating(); openSettings?.('profile'); }),
          item(h('i.sdot.' + cur[2]), h('span', 'Status: ' + cur[1], me.status === 'invisible' && h('span', { title: 'Seu status e sua atividade ficam ocultos quando você está invisível', style: { marginLeft: '6px', display: 'inline-flex', color: 'var(--yellow, #f0b232)' } }, icon('warn', 14))), () => openFly(body.querySelector('.meitem:nth-child(2)')), h('span.mearrow', '›'), true),
          // clique liga "até eu desligar" (ou desliga); passar o mouse abre os horários ao lado
          item(icon('dm', 16), h('span', 'Modo foco', h('small.melite', focusOn() ? focusLabel() : 'só mensagens diretas avisam')),
            () => { const on = !focusOn(); setFocus(on ? true : null); closeFly(); draw(); },
            // a seta abre os horários no clique também (celular não tem "passar o mouse")
            h('span.mearrow' + (focusOn() ? '.on' : ''), { title: 'Escolher por quanto tempo', onclick: (e) => { e.stopPropagation(); openFly(e.currentTarget.closest('.meitem'), 'focus'); } }, focusOn() ? 'Ligado' : '›'), 'focus'),
          item(icon('sparkle', 16), 'Novidades', () => { closeFloating(); openNews(); }),
        ),
        S.prefs.lightMode && h('div.megroup',
          item(icon('leaf', 16), h('span', 'Modo leve ativo', h('small.melite', 'neste computador')), () => { closeFloating(); openSettings?.('lite'); })),
        h('div.megroup',
          h('div.meitem.danger', { role: 'menuitem', onclick: () => { closeFloating(); logout?.(); }, onmouseenter: closeFly }, h('span.mei', icon('logout', 16)), h('span.mel', 'Sair')))));
  };
  draw();
  const el = popout(anchor, body, 'up'); el.classList.add('quick', 'mecard');
  const r = anchor.getBoundingClientRect(), bb = el.getBoundingClientRect();
  el.style.top = Math.max(8, r.top - bb.height - 10) + 'px'; el.style.left = Math.max(8, r.left) + 'px';
  new MutationObserver(() => { const q = el.getBoundingClientRect(); el.style.top = Math.max(8, Math.min(parseFloat(el.style.top), innerHeight - q.height - 8)) + 'px'; }).observe(body, { childList: true });
}
