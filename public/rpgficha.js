// Mesa de RPG: campos do modelo de ficha (o servidor aplica "quem vê" e "quem edita"). Usado por public/rpg.js
import { h } from './util.js';
import { uploadFile } from './upload.js';
import { toast, modal } from './state.js';
import { isGM, dnd, T, send, COST, sgn, mod, CLASSES, ASI, POINTS, ARRAY, RACE_NOTE, prof, hpSuggest, attrName, RACES, callIds, me, who, field, lines } from './rpg.js';

// ---------- campos do modelo de ficha (o servidor aplica "quem vê" e "quem edita"; aqui só chega o que a pessoa pode ver) ----------
export const FTYPE = { text: 'Texto', long: 'Texto longo', num: 'Número', list: 'Lista', bar: 'Barra (atual/máximo)', check: 'Marcar (sim/não)' };
export const FVIS = { all: 'Todos', owner: 'O dono e o mestre', gm: 'Só o mestre' }, FEDIT = { owner: 'O dono e o mestre', gm: 'Só o mestre' };
const fDef = (f) => (f.type === 'num' ? f.def ?? '' : f.type === 'bar' ? { cur: f.def || 0, max: f.def || 0 } : f.type === 'check' ? false : '');
export const fGet = (ch, f) => ch.fv?.[f.id] ?? fDef(f);
export const fShow = (v) => (v == null || v === '' ? '—' : v === true ? 'Sim' : v === false ? 'Não' : typeof v === 'object' ? `${v.cur} / ${v.max}` : String(v));
export const fMayEdit = (f) => isGM() || (f.edit !== 'gm' && f.vis !== 'gm');
export const oldShow = (o) => fShow(o.v) + (o.b ? ` (bônus ${o.b > 0 ? '+' : ''}${o.b})` : '');
export const fNote = (f) => [f.vis === 'gm' ? 'só o mestre vê' : f.vis === 'owner' ? 'só o dono e o mestre veem' : '', f.edit === 'gm' ? 'o mestre preenche' : ''].filter(Boolean).join(' · ');
export function fInput(f, v, dis) {
  if (f.type === 'bar') {
    const cur = h('input', { type: 'number', value: v?.cur ?? 0, disabled: dis, 'aria-label': f.name + ' atual' }), max = h('input', { type: 'number', value: v?.max ?? 0, min: 0, disabled: dis, 'aria-label': f.name + ' máximo' });
    return { el: h('span.rpg-fbar', cur, h('span.muted', '/'), max), get: () => ({ cur: +cur.value || 0, max: +max.value || 0 }) };
  }
  if (f.type === 'check') { const c = h('input', { type: 'checkbox', checked: v === true, disabled: dis }); return { el: c, get: () => c.checked }; }
  if (f.type === 'list') { const s = h('select', { disabled: dis }, h('option', { value: '' }, '—'), (f.opts || []).map(o => h('option', { value: o, selected: o === v }, o))); return { el: s, get: () => s.value }; }
  if (f.type === 'long') { const t = h('textarea', { rows: 2, maxlength: 3000, disabled: dis }, v || ''); return { el: t, get: () => t.value }; }
  const i = h('input', f.type === 'num' ? { type: 'number', value: v ?? '', min: f.min, max: f.max, disabled: dis } : { value: v || '', maxlength: 200, disabled: dis });
  return { el: i, get: () => (f.type === 'num' ? (i.value === '' ? '' : +i.value) : i.value) };
}
// os campos agrupados por seção (Identidade, Combate…), na ordem do mestre
export const fGroups = (list) => { const m = new Map(); for (const f of list) { const g = f.group || 'Outros'; (m.get(g) || m.set(g, []).get(g)).push(f); } return [...m]; };
export function imgField(val) {
  const inp = h('input', { value: val || '', placeholder: 'https://… ou envie uma imagem' });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
    const f = file.files[0]; if (!f) return; btn.disabled = true; btn.textContent = 'Enviando…';
    try { inp.value = (await uploadFile(f)).url; } catch (e) { toast(e.message, true); } finally { btn.disabled = false; btn.textContent = 'Enviar'; }
  } });
  const btn = h('button.btn.grey.sm', { type: 'button', onclick: () => file.click() }, 'Enviar');
  return { el: h('div.rpg-imgf', inp, btn, file), get: () => inp.value.trim() };
}
const opts = (id, list) => h('datalist', { id }, list.map(v => h('option', { value: v })));
export function sheetModal(ch) {
  const D = dnd();
  const c = ch || { name: '', cls: '', race: '', level: 1, hp: { cur: 10, max: 10 }, res: null, attrs: Object.fromEntries(T.attrs.map(a => [a, D ? 8 : T.range.def])), abon: {}, tags: [], skills: '', notes: '' };
  const name = h('input', { value: c.name, maxlength: 40, placeholder: 'Nome do personagem' }), lvl = h('input', { type: 'number', value: c.level, min: 1, max: 20 }),
    cls = h('input', { value: c.cls, maxlength: 40, placeholder: D ? 'Guerreiro, Mago…' : 'Classe, arquétipo, papel…', list: 'rpg-cls' }),
    race = h('input', { value: c.race || '', maxlength: 30, placeholder: D ? 'Humano, Elfo…' : 'Raça, origem…', list: 'rpg-race' }), img = imgField(c.img),
    hpMax = h('input', { type: 'number', value: c.hp.max, min: 0 }), hpCur = h('input', { type: 'number', value: c.hp.cur }),
    resName = h('input', { value: c.res?.name || '', placeholder: 'Mana, energia… (vazio = não usa)', maxlength: 20 }), resMax = h('input', { type: 'number', value: c.res?.max ?? 10, min: 0 }),
    tags = h('input', { value: c.tags.join(', '), placeholder: 'curiosa, devendo favor…' }), skills = h('textarea', { rows: 3, maxlength: 2000 }, c.skills), notes = h('textarea', { rows: 2, maxlength: 2000 }, c.notes),
    story = h('textarea', { rows: 3, maxlength: 3000, placeholder: 'De onde veio, o que quer, quem deixou para trás…' }, c.story || ''), pnotes = h('textarea', { rows: 2, maxlength: 3000, placeholder: 'Só você e o mestre veem' }, c.pnotes || '');
  // atributos: valor (o que você distribui) + bônus (raça, aumentos de nível) = total; o modificador sai do total
  const keys = [...new Set([...T.attrs, ...Object.keys(c.attrs)])], rows = new Map(), table = h('div.rpg-at');
  const info = h('div.rpg-at-info'), hpHint = h('button.btn.grey.sm', { type: 'button', hidden: true });
  const total = (k) => (+rows.get(k).base.value || 0) + (+rows.get(k).bon.value || 0);
  let method = ch ? 'livre' : 'pontos';
  const rollStats = () => { for (let i = 1; i <= 6; i++) send({ op: 'roll', expr: '4d6dl1', label: `Atributo ${i} de 6`, ...(ch ? { as: 'c:' + ch.id } : {}) }); };
  const methodSel = D && h('div.rpg-seg', [['pontos', 'Compra de pontos'], ['padrao', 'Conjunto padrão'], ['rolar', 'Rolar 4d6'], ['livre', 'Livre']].map(([v, l]) =>
    h('button', { type: 'button', 'data-m': v, onclick: () => { method = v; if (v === 'pontos') for (const r of rows.values()) if (COST[+r.base.value] == null) r.base.value = 8; if (v === 'rolar') rollStats(); update(); } }, l)));
  const update = () => {
    if (!D) return;
    methodSel.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === method));
    let spent = 0, bad = false;
    for (const [k, r] of rows) {
      const b = +r.base.value || 0, t = total(k); r.tot.textContent = t; r.mod.textContent = sgn(mod(t));
      r.el.classList.toggle('warn', t > 20); if (COST[b] == null) bad = true; else spent += COST[b];
    }
    const cn = cls.value.trim(), cl = CLASSES[cn], l = Math.max(1, +lvl.value || 1), asi = ASI(cn, l), notes = [];
    if (method === 'pontos') notes.push(h('span' + (spent > POINTS || bad ? '.bad' : ''), bad ? 'Na compra de pontos cada valor vai de 8 a 15.' : `Pontos: ${spent} de ${POINTS}${spent < POINTS ? ` (sobram ${POINTS - spent})` : spent > POINTS ? ' — passou do limite' : ''}`));
    if (method === 'padrao') notes.push(h('span', 'Distribua 15, 14, 13, 12, 10 e 8, um em cada atributo.'));
    if (method === 'rolar') notes.push(h('span', 'Os 6 resultados (4d6, sem o menor) aparecem no histórico: ponha um em cada atributo.'));
    if (cl) notes.push(h('span', `${cn}: dado de vida d${cl[0]}, priorize ${cl[1].split(' ').slice(0, 2).join(' e ')}. `,
      method !== 'rolar' && h('button.rpg-link', { type: 'button', onclick: () => { method = 'padrao'; cl[1].split(' ').forEach((k, i) => { if (rows.get(k)) rows.get(k).base.value = ARRAY[i]; }); update(); } }, 'Distribuir pela classe')));
    const rc = race.value.trim(); if (RACE_NOTE[rc]) notes.push(h('span', `${rc}: ${RACE_NOTE[rc]}.`));
    notes.push(h('span', `Nível ${l}: proficiência ${sgn(prof(l))}`, asi ? `; ${asi} aumento${asi > 1 ? 's' : ''} de atributo (+2 num ou +1 em dois, na coluna bônus).` : '.'));
    if ([...rows.keys()].some(k => total(k) > 20)) notes.push(h('span.bad', 'Acima de 20 só com itens mágicos ou dons especiais.'));
    info.replaceChildren(...notes);
    const hs = rows.get('CON') && hpSuggest(cn, l, total('CON'));
    hpHint.hidden = !hs; if (hs) { hpHint.textContent = `Usar ${hs} (sugerida)`; hpHint.onclick = () => { hpMax.value = hs; hpCur.value = hs; }; }
  };
  const step = (inp, n) => h('button.rpg-step', { type: 'button', title: n > 0 ? '+1' : '−1', onclick: () => { inp.value = (+inp.value || 0) + n; update(); } }, n > 0 ? '+' : '−');
  const addAttr = (k, v, bon) => {
    if (!k || rows.has(k)) return;
    const base = h('input', { type: 'number', value: v ?? (D ? 8 : T.range.def), oninput: update, ...(D || !T.attrs.includes(k) ? {} : { min: T.range.min, max: T.range.max }) }), b = h('input', { type: 'number', value: bon || 0, oninput: update, title: 'Bônus de raça e aumentos de atributo' });
    const r = { base, bon: b, tot: h('b'), mod: h('b.rpg-at-mod') };
    const lab = h('span.rpg-at-k', { title: attrName(k) }, k, attrName(k) !== k && h('small', ' ' + attrName(k)));
    r.el = D ? h('div.rpg-at-row', lab, h('span.rpg-at-base', step(base, -1), base, step(base, 1)), b, r.tot, r.mod)
      : h('div.rpg-at-row.livre', lab, h('span.rpg-at-base', step(base, -1), base, step(base, 1)), T.attrs.includes(k) && h('small.muted', `${T.range.min} a ${T.range.max}`));
    rows.set(k, r); table.append(r.el);
  };
  if (D) table.append(h('div.rpg-at-row.head', h('span', 'Atributo'), h('span', 'Valor'), h('span', 'Bônus'), h('span', 'Total'), h('span', 'Mod.')));
  keys.forEach(k => addAttr(k, c.attrs[k], c.abon?.[k]));
  race.addEventListener('change', () => { const rb = RACES[race.value.trim()]; if (rb) for (const [k, r] of rows) r.bon.value = rb[k] || 0; update(); });
  cls.addEventListener('input', update); lvl.addEventListener('input', update);
  const newAttr = h('input', { placeholder: 'Outro atributo', maxlength: 12, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addAttr(newAttr.value.trim()); newAttr.value = ''; update(); } } });
  const owners = isGM() && !ch ? h('select', callIds().map(u => h('option', { value: u, selected: u === me() }, who(u)))) : null;
  const fin = new Map(), fBox = (T.fields || []).length > 0 && fGroups(T.fields).map(([g, list]) => h('div.rpg-field', h('span', g), h('div.rpg-fgrid', list.map(f => {
    const dis = !fMayEdit(f), x = fInput(f, fGet(c, f), dis); if (!dis) fin.set(f.id, x);
    return h('label.rpg-field' + (f.type === 'long' ? '.wide' : ''), h('span', f.name, fNote(f) && h('small.muted', ' · ' + fNote(f))), x.el);
  }))));
  // .rpg-ficha, não .sheet: .sheet é a folha inferior do celular (sheet.js, mobile.css: fixa no rodapé, largura toda, com
  // !important) e, com esse nome, a ficha saía da janela e cobria a tela no computador
  const body = h('div.rpg-form.rpg-ficha', opts('rpg-cls', D ? Object.keys(CLASSES) : []), opts('rpg-race', D ? Object.keys(RACES) : []),
    h('div.rpg-row', field('Nome', name), field('Nível', lvl)), h('div.rpg-row', field(D ? 'Raça' : 'Origem', race), field('Classe', cls)),
    field('Imagem', img.el), owners && field('Jogador', owners),
    h('div.rpg-field', h('span', 'Atributos'), methodSel, table, info, h('div.rpg-row', newAttr, h('button.btn.grey.sm', { type: 'button', onclick: () => { addAttr(newAttr.value.trim()); newAttr.value = ''; update(); } }, 'Adicionar'))),
    h('div.rpg-row', field('Vida máxima', hpMax), field('Vida atual', hpCur), h('div.rpg-field.end', hpHint)),
    h('div.rpg-row', field('Recurso extra', resName), field('Máximo', resMax)), fBox,
    field('Tags (separadas por vírgula)', tags), field('Características', skills), field('História', story), field('Observações', notes), field('Anotações privadas', pnotes));
  update();
  const save = () => {
    const attrs = {}, abon = {}; for (const [k, r] of rows) { attrs[k] = +r.base.value || 0; if (+r.bon.value) abon[k] = +r.bon.value; }
    send({ op: 'char.save', char: { id: ch?.id, owner: owners?.value, name: name.value, cls: cls.value, race: race.value, level: +lvl.value, img: img.get(), hp: { max: +hpMax.value, cur: ch ? +hpCur.value : +hpMax.value },
      res: resName.value.trim() ? { name: resName.value, max: +resMax.value, cur: ch?.res ? ch.res.cur : +resMax.value } : null, attrs, abon, tags: tags.value.split(',').map(x => x.trim()).filter(Boolean), skills: skills.value, notes: notes.value, story: story.value, pnotes: pnotes.value,
      fv: Object.fromEntries([...fin].map(([id, x]) => [id, x.get()])) } });
  };
  modal(ch ? 'Editar ficha' : 'Nova ficha', ch ? null : 'Tudo pode mudar depois, até no meio da sessão.', body, [
    ch && { label: 'Apagar', cls: 'red', fn: () => { modal('Apagar a ficha?', `${ch.name} some da mesa.`, null, [{ label: 'Cancelar', cls: 'grey' }, { label: 'Apagar', cls: 'red', fn: () => send({ op: 'char.del', id: ch.id }) }]); } },
    { label: 'Cancelar', cls: 'grey' }, { label: 'Salvar', fn: save }].filter(Boolean), { width: '620px' });
}
export function foeModal(f) {
  const x = f || { name: '', boss: false, mode: 'show', hp: { cur: 10, max: 10 }, ini: 0, attacks: '', abilities: '', resist: '', weak: '', notes: '', kind: '', desc: '', phases: [] };
  const kind = h('input', { value: x.kind || '', maxlength: 40, placeholder: 'Morto-vivo, besta, humanoide…' }), desc = h('textarea', { rows: 2, maxlength: 600, placeholder: 'O que os jogadores veem (aparece para todos)' }, x.desc || '');
  const phases = h('textarea', { rows: 3, placeholder: 'Fúria; 50; passa a atacar duas vezes\nDesespero; 20; invoca lacaios' }, (x.phases || []).map(p => [p.name, p.at, p.note].filter(v => v !== '').join('; ')).join('\n'));
  const name = h('input', { value: x.name, maxlength: 40, placeholder: 'Goblin, Dragão vermelho…' }), img = imgField(x.img),
    boss = h('input', { type: 'checkbox', checked: x.boss }), hpMax = h('input', { type: 'number', value: x.hp.max, min: 0 }), hpCur = h('input', { type: 'number', value: x.hp.cur }), ini = h('input', { type: 'number', value: x.ini || 0 }),
    mode = h('select', [['show', 'Visível: números e barra'], ['hidden', 'Oculta: só o dano causado'], ['narr', 'Narrativa: só o estado (ferido, quase caindo…)']].map(([v, l]) => h('option', { value: v, selected: v === x.mode }, l))),
    attacks = h('textarea', { rows: 2, placeholder: 'Mordida: +5 para acertar, 2d6+3 perfurante' }, x.attacks), abilities = h('textarea', { rows: 2 }, x.abilities), resist = h('input', { value: x.resist, placeholder: 'fogo, veneno…' }), weak = h('input', { value: x.weak, placeholder: 'gelo, prata…' }), notes = h('textarea', { rows: 2 }, x.notes);
  const body = h('div.rpg-form', h('div.rpg-row', field('Nome', name), field('Tipo', kind)), field('Imagem', img.el), field('Descrição', desc), h('label.rpg-check', boss, 'Chefe'),
    h('div.rpg-row', field('Vida máxima', hpMax), field('Vida atual', hpCur), field('Bônus de iniciativa', ini)), field('Como os jogadores veem a vida', mode),
    field('Ataques', attacks), field('Habilidades', abilities), h('div.rpg-row', field('Resistências', resist), field('Fraquezas', weak)),
    field('Fases (opcional, uma por linha: Nome; % da vida em que começa; o que muda)', phases), field('Anotações', notes));
  modal(f ? 'Editar inimigo' : 'Novo inimigo', 'Ataques, defesas e anotações só o mestre vê.', body, [
    { label: 'Cancelar', cls: 'grey' },
    { label: 'Salvar', fn: () => send({ op: 'foe.save', foe: { id: f?.id, name: name.value, img: img.get(), boss: boss.checked, mode: mode.value, ini: +ini.value, hp: { max: +hpMax.value, cur: f ? +hpCur.value : +hpMax.value }, attacks: attacks.value, abilities: abilities.value, resist: resist.value, weak: weak.value, notes: notes.value,
      kind: kind.value, desc: desc.value, phases: lines(phases.value).map(l => { const [n, at, ...note] = l.split(';').map(s => s.trim()); return { name: n, at: +at || 50, note: note.join('; ') }; }) } }) },
  ], { width: '540px' });
}
export function hpModal(t, kind, res = false) {
  const p = res ? t.res : t.hp, n = h('input', { type: 'number', min: 0, placeholder: 'Quanto?', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go(-1); m.close(); } } });
  const go = (sign) => { const v = Math.abs(+n.value || 0); if (!v && sign) return; send({ op: kind === 'f' ? 'foe.hp' : 'char.hp', id: t.id, res, ...(sign ? { delta: sign * v } : { set: +n.value || 0 }) }); };
  const m = modal(`${t.name}: ${res ? p.name : 'vida'}`, `Agora: ${p.cur} de ${p.max}`, h('div.rpg-form', n), [
    { label: 'Definir', cls: 'grey', fn: () => go(0) }, { label: res ? 'Recuperar' : 'Curar', cls: 'green', fn: () => go(1) }, { label: res ? 'Gastar' : 'Dano', cls: 'red', fn: () => go(-1) }]);
}
export function tagModal(ch) {
  const name = h('input', { placeholder: 'Ex.: ferido, procurado, devendo favor', maxlength: 24 });
  modal(`Tag para ${ch.name}`, 'Tags descrevem o personagem e todos veem na hora.', name, [{ label: 'Cancelar', cls: 'grey' },
    { label: 'Adicionar', fn: () => { const v = name.value.trim(); if (!v) return false; send({ op: 'tags', id: ch.id, tags: [...ch.tags, v] }); } }]);
}
export function initModal(e, t) {
  const n = h('input', { type: 'number', value: e.init ?? '', placeholder: 'Valor' });
  modal(`Iniciativa: ${t.name}`, `Rolar usa ${T.initRoll}${e.kind === 'f' && t.ini ? ` ${sgn(t.ini)}` : ''}.`, n, [{ label: 'Cancelar', cls: 'grey' },
    { label: 'Definir', cls: 'grey', fn: () => { if (n.value === '') return false; send({ op: 'combat.init', id: e.id, set: +n.value }); } },
    { label: 'Rolar de novo', fn: () => send({ op: 'combat.init', id: e.id }) }]);
}
