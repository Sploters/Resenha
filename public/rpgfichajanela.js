// Mesa de RPG: ficha completa (janela ao vivo) e exportar a ficha (PDF ou .docx). Usado por public/rpg.js
import { h, icon } from './util.js';
import { modal, toast, menu } from './state.js';
import { fGroups, fShow, fGet, oldShow, sheetModal, hpModal, fMayEdit, fNote, fInput, FTYPE, FVIS, FEDIT } from './rpgficha.js';
import { sheetOpen, setSheetOpen, score, dnd, mod, prof, subtitle, attrKeys, attrName, sgn, T, isGM, me, charOf, canChar, portrait, who, send, bar, attrsRow, condChip, fxBox, condPick, field } from './rpg.js';

// ---------- ficha completa (janela que acompanha a mesa ao vivo) ----------
export function openSheet(ch, t = 'pericias') {
  const el = h('div.rpg-sheet');
  modal(ch.name, null, el, [{ label: 'Fechar', cls: 'grey' }], { width: '660px' });
  setSheetOpen({ id: ch.id, tab: t, el }); renderSheet();
}
const skillTotal = (ch, s) => { const sc = score(ch, s.attr), m = dnd() ? mod(sc) : (ch.attrs[s.attr] != null ? sc : 0); return m + (ch.prof.includes(s.name) && dnd() ? prof(ch.level) : 0) + (ch.sbon?.[s.name] || 0); };
const KIND_ITEM = { comum: 'Comum', arma: 'Arma', armadura: 'Armadura', pocao: 'Poção', especial: 'Especial' }, KIND_ABIL = { habilidade: 'Habilidade', magia: 'Magia', caracteristica: 'Característica' };
// ---------- exportar a ficha (PDF pela impressão do navegador ou Word .docx; public/rpgexport.js, carregado só no clique) ----------
// Só texto pronto vai para o módulo. As anotações privadas só existem aqui para o dono e o mestre (o servidor tira para os outros)
export const sheetData = (ch) => ({
  name: ch.name || 'Personagem', sub: subtitle(ch), level: ch.level, origin: ch.race || '', cls: ch.cls || '',
  img: ch.img ? new URL(ch.img, location.href).href : null,
  attrs: attrKeys(ch).map(k => ({ k: attrName(k), v: score(ch, k), mod: dnd() ? sgn(mod(score(ch, k))) : null })),
  hp: `${ch.hp.cur} / ${ch.hp.max}`, res: ch.res ? `${ch.res.name}: ${ch.res.cur} / ${ch.res.max}` : null, tags: ch.tags || [],
  items: (ch.items || []).map(it => ({ name: it.name + (it.qty > 1 ? ` ×${it.qty}` : ''), info: [KIND_ITEM[it.kind], it.props, it.eq && 'equipado', it.heal && `cura ${it.heal}`].filter(Boolean).join(' · '), desc: it.desc || '' })),
  abil: (ch.abil || []).map(a => ({ name: a.name, info: [KIND_ABIL[a.kind], a.cost && ch.res ? `${a.cost} ${ch.res.name.toLowerCase()}` : a.cost ? `custo ${a.cost}` : '', a.roll].filter(Boolean).join(' · '), desc: a.desc || '' })),
  skills: ch.skills || '', story: ch.story || '', notes: ch.notes || '', pnotes: ch.pnotes ?? null,
  // campos do modelo, na ordem e nas seções do mestre; só o que a pessoa vê (o servidor já tirou o resto da ficha dela)
  ...(() => { const FL = (T.fields || []).filter(f => isGM() || ch.owner === me() || f.vis === 'all');
    return { fgroups: fGroups(FL.filter(f => f.type !== 'long')).map(([g, l]) => [g, l.map(f => [f.name, fShow(fGet(ch, f))])]),
      flong: FL.filter(f => f.type === 'long').map(f => [f.name, fGet(ch, f)]), oldf: (ch.oldf || []).map(o => [o.name, oldShow(o)]) }; })(),
});
function exportMenu(e, ch) {
  const go = (fn) => import('./rpgexport.js').then(m => m[fn](sheetData(ch))).catch(x => toast('Não consegui exportar a ficha: ' + (x?.message || x), true));
  menu(e, [{ label: 'PDF (imprimir ou salvar como PDF)', icon: 'file', fn: () => go('printSheet') }, { label: 'Word (.docx)', icon: 'dl', fn: () => go('docxSheet') }]);
}
export function renderSheet() {
  const so = sheetOpen, ch = charOf(so.id);
  if (!ch) return so.el.replaceChildren(h('p.rpg-empty', 'Essa ficha foi apagada.'));
  const can = canChar(ch), mine = ch.owner === me(), gm = isGM(), as = 'c:' + ch.id;
  const head = h('div.rpg-sheet-head', portrait(ch, 'c', 64),
    h('div.rpg-card-id', h('b', ch.name), h('span', subtitle(ch), ' · ', who(ch.owner)),
      h('div.rpg-sheet-insp', h('span', icon('star', 13), ` Inspiração ${ch.insp}/${T.insp.max}`), ch.inspAdv && h('span.muted', '· vantagem guardada'),
        mine && ch.insp > 0 && T.insp.adv && !ch.inspAdv && h('button.rpg-link', { onclick: () => send({ op: 'insp.use', id: ch.id, mode: 'adv' }) }, 'Gastar: vantagem'),
        mine && ch.insp > 0 && T.insp.reroll && h('button.rpg-link', { onclick: () => send({ op: 'insp.use', id: ch.id, mode: 'reroll' }) }, 'Gastar: rolar de novo a última'),
        gm && h('button.rpg-link', { onclick: () => send({ op: 'insp', id: ch.id, delta: 1 }) }, '+1'), gm && ch.insp > 0 && h('button.rpg-link', { onclick: () => send({ op: 'insp', id: ch.id, delta: -1 }) }, '−1'))),
    can && h('button.btn.grey.sm', { title: 'Mostra o personagem na tela de todos' + (T.links?.chars ? ' e no canal de personagens' : ''), onclick: () => send({ op: 'char.present', id: ch.id }) }, icon('image', 14), 'Apresentar'),
    can && h('button.btn.grey.sm', { onclick: () => sheetModal(ch) }, icon('edit', 14), 'Editar'),
    h('button.btn.grey.sm.rpg-export', { title: 'Baixar a ficha em PDF ou Word', onclick: (e) => exportMenu(e, ch) }, icon('dl', 14), 'Exportar'));
  const FL = (T.fields || []).filter(f => gm || mine || f.vis === 'all'); // o servidor já tirou o que a pessoa não vê
  const bars = h('div.rpg-sheet-bars', bar(ch.hp, 'hp', 'Vida', can ? () => hpModal(ch, 'c') : null), ch.res && bar(ch.res, 'res', ch.res.name, can ? () => hpModal(ch, 'c', true) : null),
    FL.filter(f => f.type === 'bar').map(f => bar(fGet(ch, f), 'res.fb', f.name, can && fMayEdit(f) ? () => fBarModal(ch, f) : null)));
  const short = FL.filter(f => f.type !== 'bar' && f.type !== 'long');
  const fvBox = short.length > 0 && h('dl.rpg-fv', short.map(f => h('div', { title: fNote(f) || null }, h('dt', f.name, f.vis !== 'all' && icon('eyeoff', 11)), h('dd', fShow(fGet(ch, f))))));
  const tabs = [['pericias', 'Perícias'], ['inv', `Inventário${ch.items.length ? ` · ${ch.items.length}` : ''}`], ['abil', `Habilidades${ch.abil.length ? ` · ${ch.abil.length}` : ''}`], ['hist', 'História']];
  const tabRow = h('div.rpg-seg', tabs.map(([k, l]) => h('button' + (so.tab === k ? '.on' : ''), { onclick: () => { so.tab = k; renderSheet(); } }, l)));
  let body;
  if (so.tab === 'inv') {
    body = [ch.items.length ? h('ul.rpg-list', ch.items.map(it => h('li.rpg-row-it' + (it.eq ? '.eq' : ''),
      h('div.rpg-it-main', h('b', it.name, it.qty > 1 && h('span.muted', ` ×${it.qty}`)), h('span.muted', [KIND_ITEM[it.kind], it.props, it.eq && 'equipado', it.heal && `cura ${it.heal}`].filter(Boolean).join(' · ')), it.desc && h('p.rpg-pre.muted', it.desc)),
      can && (it.kind === 'arma' || it.kind === 'armadura' || it.kind === 'especial') && h('button.btn.grey.sm', { onclick: () => send({ op: 'item.eq', char: ch.id, id: it.id }) }, it.eq ? 'Guardar' : 'Equipar'),
      can && (it.cons || it.heal) && h('button.btn.sm', { onclick: () => send({ op: 'item.use', char: ch.id, id: it.id }) }, 'Usar'),
      can && h('button.ibtn', { title: 'Mais', onclick: (e) => menu(e, [{ label: 'Editar', icon: 'edit', fn: () => itemModal(ch, it) },
        T.chars.length > 1 && { label: 'Entregar a', icon: 'gift', sub: T.chars.filter(c => c.id !== ch.id).map(c => ({ label: c.name, fn: () => send({ op: 'item.give', char: ch.id, id: it.id, to: c.id }) })) },
        '-', { label: 'Jogar fora', icon: 'trash', danger: true, fn: () => send({ op: 'item.del', char: ch.id, id: it.id }) }]) }, icon('more', 16))))) : h('p.rpg-empty', 'Inventário vazio.'),
    can && h('div', h('button.btn.grey.sm', { onclick: () => itemModal(ch, null) }, icon('plus', 14), gm && !mine ? 'Entregar item' : 'Adicionar item'))];
  } else if (so.tab === 'abil') {
    body = [ch.abil.length ? h('ul.rpg-list', ch.abil.map(a => h('li.rpg-row-it',
      h('div.rpg-it-main', h('b', a.name), h('span.muted', [KIND_ABIL[a.kind], a.cost && ch.res ? `${a.cost} ${ch.res.name.toLowerCase()}` : a.cost ? `custo ${a.cost}` : '', a.roll].filter(Boolean).join(' · ')), a.desc && h('p.rpg-pre.muted', a.desc)),
      can && h('button.btn.sm', { disabled: a.cost > 0 && (!ch.res || ch.res.cur < a.cost), onclick: () => send({ op: 'abil.use', char: ch.id, id: a.id }) }, 'Usar'),
      can && h('button.ibtn', { title: 'Mais', onclick: (e) => menu(e, [{ label: 'Editar', icon: 'edit', fn: () => abilModal(ch, a) }, { label: 'Apagar', icon: 'trash', danger: true, fn: () => send({ op: 'abil.del', char: ch.id, id: a.id }) }]) }, icon('more', 16))))) : h('p.rpg-empty', 'Nenhuma habilidade ou magia ainda.'),
    can && h('div', h('button.btn.grey.sm', { onclick: () => abilModal(ch, null) }, icon('plus', 14), 'Adicionar'))];
  } else if (so.tab === 'hist') {
    const sec = (t, v) => v && h('div.rpg-focus-sec', h('span.rpg-lab', t), h('p.rpg-pre', v));
    const longs = FL.filter(f => f.type === 'long' && fGet(ch, f)), old = ch.oldf || [];
    body = [sec('História', ch.story), ...longs.map(f => sec(f.name + (f.vis !== 'all' ? ` (${fNote(f)})` : ''), fGet(ch, f))), sec('Características', ch.skills), sec('Observações', ch.notes), ch.pnotes != null && sec('Anotações privadas (só você e o mestre)', ch.pnotes),
      old.length > 0 && h('div.rpg-focus-sec.rpg-oldf', h('span.rpg-lab', 'Campos antigos', h('small.muted', ' · de antes da troca de modelo; copie o que quiser para os campos novos')),
        h('dl.rpg-fv', old.map(o => h('div', { title: o.vis === 'gm' ? 'Só o mestre vê' : null }, h('dt', o.name, o.vis === 'gm' && icon('eyeoff', 11),
          can && (gm || o.vis !== 'gm') && h('button.ibtn.rpg-oldf-x', { title: 'Apagar este campo antigo', onclick: () => modal('Apagar o campo antigo?', `"${o.name}" some da ficha.`, null, [{ label: 'Cancelar', cls: 'grey' }, { label: 'Apagar', cls: 'red', fn: () => send({ op: 'char.oldf', id: ch.id, oid: o.id }) }]) }, icon('trash', 12))),
          h('dd.rpg-pre', oldShow(o)))))),
      !ch.story && !ch.skills && !ch.notes && !ch.pnotes && !longs.length && !old.length && h('p.rpg-empty', can ? 'Nada escrito ainda. Use "Editar" para contar a história do personagem.' : 'Nada escrito ainda.')];
  } else {
    body = [fvBox, attrsRow(ch, can), T.skills.length ? h('ul.rpg-skills', T.skills.map(s => { const p = ch.prof.includes(s.name), tot = skillTotal(ch, s);
      return h('li', h('button.rpg-prof' + (p ? '.on' : ''), { title: p ? 'Treinada (soma a proficiência)' : 'Não treinada', disabled: !can, onclick: () => send({ op: 'char.prof', id: ch.id, skill: s.name, on: !p }) }),
        h('button.rpg-skill', { disabled: !can, title: can ? `Rolar ${s.name}` : s.name, onclick: () => send({ op: 'check', key: s.name, as }) }, h('span', s.name), h('small', s.attr), h('b', sgn(tot)))); }))
      : h('p.rpg-empty', 'A mesa não tem perícias (o mestre configura nas regras).'),
    can && T.skills.length > 0 && h('p.muted', 'Clique numa perícia para rolar; o círculo marca as treinadas.')];
  }
  so.el.replaceChildren(head, bars, ch.conds?.length > 0 && h('div.rpg-chips', ch.conds.map(c => condChip(c, can && (() => send({ op: 'cond.del', id: ch.id, name: c.name }))))),
    fxBox(ch), can && h('div', h('button.rpg-link', { onclick: () => condPick('c', ch) }, '+ condição')), tabRow, h('div.rpg-sheet-body', body));
}
function fBarModal(ch, f) {
  const v = fGet(ch, f), x = fInput(f, v, false);
  modal(`${f.name} de ${ch.name}`, 'Atual e máximo.', h('div.rpg-form', x.el), [{ label: 'Cancelar', cls: 'grey' }, { label: 'Salvar', fn: () => send({ op: 'char.field', id: ch.id, fid: f.id, v: x.get() }) }], { width: '360px' });
}
// campos da ficha (mestre): nome, tipo, seção, quem vê, quem edita, opções da lista e faixa do número/barra
export function fieldsModal() {
  const list = h('div.rpg-fedit');
  const row = (f = { name: '', type: 'text', group: '', vis: 'all', edit: 'owner' }) => {
    const name = h('input', { value: f.name, maxlength: 30, placeholder: 'Nome do campo' }), group = h('input', { value: f.group || '', maxlength: 30, placeholder: 'Seção (ex.: Combate)' });
    const sel = (o, v, label) => h('select', { 'aria-label': label }, Object.entries(o).map(([k, l]) => h('option', { value: k, selected: k === v }, l)));
    const type = sel(FTYPE, f.type, 'Tipo'), vis = sel(FVIS, f.vis, 'Quem vê'), ed = sel(FEDIT, f.edit, 'Quem edita');
    const opts = h('input', { value: (f.opts || []).join(', '), placeholder: 'Opções separadas por vírgula' });
    const min = h('input', { type: 'number', value: f.min ?? '', placeholder: 'mín.' }), max = h('input', { type: 'number', value: f.max ?? '', placeholder: 'máx.' }), def = h('input', { type: 'number', value: f.def ?? '', placeholder: 'inicial' });
    const extra = h('div.rpg-fedit-x'), sync = () => extra.replaceChildren(...(type.value === 'list' ? [field('Opções', opts)] : type.value === 'num' || type.value === 'bar' ? [field('Mínimo', min), field('Máximo', max), field('Inicial', def)] : []));
    type.addEventListener('change', sync); sync();
    const el = h('div.rpg-fedit-row', h('div.rpg-row', name, type, group),
      h('div.rpg-row', field('Quem vê', vis), field('Quem edita', ed),
        h('button.ibtn', { type: 'button', title: 'Subir', onclick: () => el.previousElementSibling && list.insertBefore(el, el.previousElementSibling) }, icon('chevl', 14)),
        h('button.ibtn', { type: 'button', title: 'Descer', onclick: () => el.nextElementSibling && list.insertBefore(el.nextElementSibling, el) }, icon('chevr', 14)),
        h('button.ibtn', { type: 'button', title: 'Tirar (o valor de cada ficha vai para "Campos antigos")', onclick: () => el.remove() }, icon('trash', 14))), extra);
    el._get = () => ({ id: f.id, name: name.value.trim(), type: type.value, group: group.value.trim(), vis: vis.value, edit: ed.value, opts: opts.value.split(',').map(x => x.trim()).filter(Boolean),
      ...(min.value !== '' ? { min: +min.value } : {}), ...(max.value !== '' ? { max: +max.value } : {}), ...(def.value !== '' ? { def: +def.value } : {}) });
    list.append(el);
  };
  (T.fields || []).forEach(row);
  if (!(T.fields || []).length) row();
  modal('Campos da ficha', 'Além de nome, imagem, vida, atributos, perícias, itens e história. "Quem vê" e "quem edita" valem no servidor: o que é só do mestre não chega aos jogadores. Tirar um campo não apaga nada: o valor vai para "Campos antigos" de cada ficha.',
    h('div.rpg-form', list, h('div', h('button.btn.grey.sm', { type: 'button', onclick: () => row() }, icon('plus', 14), 'Adicionar campo'))), [
      { label: 'Cancelar', cls: 'grey' },
      { label: 'Salvar', fn: () => { const items = [...list.children].map(el => el._get()).filter(f => f.name);
        if (new Set(items.map(f => f.name.toLowerCase())).size !== items.length) { toast('Dois campos com o mesmo nome', true); return false; }
        send({ op: 'fields', list: items }); } }], { width: '640px' });
}
function itemModal(ch, it) {
  const x = it || { name: '', kind: 'comum', qty: 1, props: '', desc: '', cons: false, heal: '' };
  const name = h('input', { value: x.name, maxlength: 40, placeholder: 'Espada longa, Poção de cura…' }), kind = h('select', Object.entries(KIND_ITEM).map(([v, l]) => h('option', { value: v, selected: v === x.kind }, l))),
    qty = h('input', { type: 'number', min: 0, value: x.qty }), props = h('input', { value: x.props, maxlength: 120, placeholder: '1d8 cortante, CA +2, mágico…' }), desc = h('textarea', { rows: 2, maxlength: 500 }, x.desc),
    cons = h('input', { type: 'checkbox', checked: x.cons }), heal = h('input', { value: x.heal || '', maxlength: 40, placeholder: '2d4+2 (opcional)' });
  kind.addEventListener('change', () => { if (kind.value === 'pocao') { cons.checked = true; if (!heal.value) heal.value = '2d4+2'; } });
  modal(it ? 'Editar item' : `Item para ${ch.name}`, null, h('div.rpg-form', h('div.rpg-row', field('Nome', name), field('Tipo', kind), field('Qtd.', qty)), field('Propriedades', props), field('Descrição', desc),
    h('div.rpg-row', h('label.rpg-check', cons, 'Consumível (gasta ao usar)'), field('Cura ao usar', heal))), [
    { label: 'Cancelar', cls: 'grey' }, { label: 'Salvar', fn: () => send({ op: 'item.save', char: ch.id, item: { id: it?.id, name: name.value, kind: kind.value, qty: +qty.value, props: props.value, desc: desc.value, cons: cons.checked, heal: heal.value } }) }], { width: '520px' });
}
function abilModal(ch, a) {
  const x = a || { name: '', kind: 'habilidade', cost: 0, roll: '', desc: '' };
  const name = h('input', { value: x.name, maxlength: 40, placeholder: 'Ataque furtivo, Bola de fogo…' }), kind = h('select', Object.entries(KIND_ABIL).map(([v, l]) => h('option', { value: v, selected: v === x.kind }, l))),
    cost = h('input', { type: 'number', min: 0, value: x.cost }), roll = h('input', { value: x.roll, maxlength: 40, placeholder: '8d6, 1d20+@INT+@PROF (opcional)' }), desc = h('textarea', { rows: 3, maxlength: 800 }, x.desc);
  modal(a ? 'Editar habilidade' : 'Nova habilidade ou magia', ch.res ? `O custo sai de ${ch.res.name}.` : 'Para ter custo, a ficha precisa de um recurso extra (mana, energia…).', h('div.rpg-form',
    h('div.rpg-row', field('Nome', name), field('Tipo', kind), field('Custo', cost)), field('Rolagem ao usar', roll), field('Descrição', desc)), [
    { label: 'Cancelar', cls: 'grey' }, { label: 'Salvar', fn: () => send({ op: 'abil.save', char: ch.id, abil: { id: a?.id, name: name.value, kind: kind.value, cost: +cost.value, roll: roll.value, desc: desc.value } }) }], { width: '520px' });
}
