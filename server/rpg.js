// Mesa de RPG da chamada de voz (atividade do foguete; cliente: public/rpg.js).
//
// Uma mesa por sala de voz, guardada no banco (tabela rpg_tables): fechar a mesa ou esvaziar a sala não perde a
// campanha; abrir de novo na mesma sala traz fichas, inimigos e histórico de volta.
//
// Universal (não só D&D): os atributos da ficha, as condições prontas e a rolagem de atributo ({v} = valor) são da mesa
// e o mestre troca. Os dados rolam no servidor (ninguém "escolhe" o resultado) e entram no histórico.
//
// Permissões: o mestre (quem abriu a mesa, ou quem assumiu porque o mestre não estava na chamada) mexe em tudo; o
// jogador mexe nas próprias fichas (vida, mana, tags, condições, iniciativa). Inimigos são só do mestre; os jogadores
// veem só os revelados e, conforme o modo de vida de cada um, os números, só o dano causado ou um estado narrativo.
// A visão de cada pessoa é montada por view(): o que é do mestre (rolagens secretas, ataques, fraquezas, anotações
// privadas, a CD escondida) não sai dele; a rolagem privada de um jogador só ele e o mestre veem.
//
// Além das fichas e do combate: perícias e testes (o mestre pede a um ou ao grupo, com CD), inspiração, condições com
// efeito (vantagem, desvantagem, bônus, dano por turno), ações por turno, reações oferecidas pelo mestre, chefes com
// fases, inventário, habilidades e magias, momentos decisivos (votação ou resposta de cada um), diário e descanso.
// Tudo configurável pelo mestre (cfg): nada aqui é regra fixa de D&D.
export const LIMITS = { chars: 40, foes: 60, log: 200, dice: 200, count: 100, faces: 1000, tags: 12, conds: 12, attrs: 16, items: 80, abil: 60, journal: 300, events: 30, asks: 20, skills: 40, scenes: 60, fields: 40, oldf: 200 };
const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, n);
const int = (v, lo, hi, def = 0) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; };
const strList = (v, max, len) => (Array.isArray(v) ? [...new Set(v.map(x => clip(x, len)).filter(Boolean))].slice(0, max) : []);
const imgUrl = (v) => { const s = clip(v, 500); return /^(\/files\/|\/avatars\/|https:\/\/)[^\s"'<>]*$/.test(s) ? s : ''; };
const HP_MODES = ['show', 'hidden', 'narr'];
const DEF_ATTRS = ['FOR', 'DES', 'CON', 'INT', 'SAB', 'CAR'];
// Condições: cada uma diz o que muda, para aparecer na ficha, no combate e no rolador ANTES de rolar.
//  good  true = benéfica, false = prejudicial (null = neutra/narrativa)
//  adv   vantagem/desvantagem nas rolagens de d20 de quem está com ela; bonus = soma nessas rolagens (+1d4, -2)
//  on    em quais rolagens: 'all' (todas de d20), 'atk' (ataques e rolagens livres) ou 'test' (testes de perícia/atributo)
//  vs    contra quem ataca essa pessoa (vantagem/desvantagem): informativo, aparece para quem vai atacar
//  tick  dano no começo do turno; heal = cura no começo do turno; skip = perde a vez (não age)
const DEF_CONDS = [
  { name: 'Abençoado', good: true, desc: 'Soma 1d4 em ataques e testes.', bonus: '+1d4' },
  { name: 'Focado', good: true, desc: 'Vantagem nos ataques.', adv: 'adv', on: 'atk' },
  { name: 'Determinado', good: true, desc: 'Vantagem nos testes de perícia e atributo.', adv: 'adv', on: 'test' },
  { name: 'Protegido', good: true, desc: 'Escudo, cobertura ou magia: atacá-lo tem desvantagem.', vs: 'dis' },
  { name: 'Invisível', good: true, desc: 'Vantagem nos ataques; atacá-lo tem desvantagem.', adv: 'adv', on: 'atk', vs: 'dis' },
  { name: 'Regenerando', good: true, desc: 'Recupera 1d4 de vida no começo do turno.', heal: '1d4' },
  { name: 'Acelerado', good: true, desc: 'Uma ação a mais no turno e o dobro de movimento.' },
  { name: 'Envenenado', good: false, desc: 'Desvantagem em ataques e testes.', adv: 'dis' },
  { name: 'Amedrontado', good: false, desc: 'Desvantagem enquanto vê a fonte do medo.', adv: 'dis' },
  { name: 'Enfraquecido', good: false, desc: 'Perde 1d4 em ataques e testes.', bonus: '-1d4' },
  { name: 'Cego', good: false, desc: 'Desvantagem nos ataques; atacá-lo tem vantagem.', adv: 'dis', on: 'atk', vs: 'adv' },
  { name: 'Caído', good: false, desc: 'No chão: desvantagem nos ataques; atacá-lo de perto tem vantagem. Levantar gasta movimento.', adv: 'dis', on: 'atk', vs: 'adv' },
  { name: 'Agarrado', good: false, desc: 'Não se move; desvantagem nos ataques.', adv: 'dis', on: 'atk' },
  { name: 'Queimando', good: false, desc: 'Sofre 1d4 de fogo no começo do turno.', tick: '1d4' },
  { name: 'Sangrando', good: false, desc: 'Perde 1d4 de vida no começo do turno.', tick: '1d4' },
  { name: 'Atordoado', good: false, desc: 'Perde a vez e não reage; atacá-lo tem vantagem.', skip: true, vs: 'adv' },
  { name: 'Paralisado', good: false, desc: 'Não se move nem age; atacá-lo tem vantagem.', skip: true, vs: 'adv' },
  { name: 'Inconsciente', good: false, desc: 'Caído, não age e não percebe nada; atacá-lo tem vantagem.', skip: true, vs: 'adv' },
];
const DEF_SKILLS = [['Acrobacia', 'DES'], ['Adestrar Animais', 'SAB'], ['Arcanismo', 'INT'], ['Atletismo', 'FOR'], ['Atuação', 'CAR'], ['Enganação', 'CAR'], ['Furtividade', 'DES'],
  ['História', 'INT'], ['Intimidação', 'CAR'], ['Intuição', 'SAB'], ['Investigação', 'INT'], ['Medicina', 'SAB'], ['Natureza', 'INT'], ['Percepção', 'SAB'], ['Persuasão', 'CAR'],
  ['Prestidigitação', 'DES'], ['Religião', 'INT'], ['Sobrevivência', 'SAB']].map(([name, attr]) => ({ name, attr }));
const DEF_REACTIONS = [{ name: 'Proteger aliado', desc: 'Põe-se no caminho: o ataque contra um aliado próximo tem desvantagem.' }, { name: 'Contra-ataque', desc: 'Ataca quem acabou de errar você.' }, { name: 'Interceptar', desc: 'Reduz o dano que um aliado vai sofrer.' }];
const DEF_ECONOMY = ['Ação', 'Ação bônus', 'Movimento', 'Reação'];
// Sistemas prontos: o mestre escolhe um e depois muda o que quiser. sys = a conta do atributo ('dnd5e': valor vira
// modificador; 'livre': o número vai direto). range = mínimo, máximo e valor inicial do atributo na ficha. attrRoll:
// {v} = valor, {m} = modificador; {v}d20kh1 = "rola tantos d20 quanto o atributo e fica o maior". initRoll: @DES soma,
// {AGI} = valor do atributo como número de dados. trained = bônus da perícia treinada fora do D&D.
const OP_SKILLS = [['Acrobacia', 'AGI'], ['Adestramento', 'PRE'], ['Artes', 'PRE'], ['Atletismo', 'FOR'], ['Atualidades', 'INT'], ['Ciências', 'INT'], ['Crime', 'AGI'], ['Diplomacia', 'PRE'],
  ['Enganação', 'PRE'], ['Fortitude', 'VIG'], ['Furtividade', 'AGI'], ['Iniciativa', 'AGI'], ['Intimidação', 'PRE'], ['Intuição', 'PRE'], ['Investigação', 'INT'], ['Luta', 'FOR'],
  ['Medicina', 'INT'], ['Ocultismo', 'INT'], ['Percepção', 'PRE'], ['Pilotagem', 'AGI'], ['Pontaria', 'AGI'], ['Profissão', 'INT'], ['Reflexos', 'AGI'], ['Religião', 'PRE'],
  ['Sobrevivência', 'INT'], ['Tática', 'INT'], ['Tecnologia', 'INT'], ['Vontade', 'PRE']].map(([name, attr]) => ({ name, attr }));
// Tormenta20 (edição Jogo do Ano: o atributo já é o modificador, de -5 a 10 na ficha). Só nomes; o texto é dos livros.
const T20_SKILLS = [['Acrobacia', 'DES'], ['Adestramento', 'CAR'], ['Atletismo', 'FOR'], ['Atuação', 'CAR'], ['Cavalgar', 'DES'], ['Conhecimento', 'INT'], ['Cura', 'SAB'], ['Diplomacia', 'CAR'],
  ['Enganação', 'CAR'], ['Fortitude', 'CON'], ['Furtividade', 'DES'], ['Guerra', 'INT'], ['Iniciativa', 'DES'], ['Intimidação', 'CAR'], ['Intuição', 'SAB'], ['Investigação', 'INT'], ['Jogatina', 'CAR'],
  ['Ladinagem', 'DES'], ['Luta', 'FOR'], ['Misticismo', 'INT'], ['Nobreza', 'INT'], ['Ofício', 'INT'], ['Percepção', 'SAB'], ['Pilotagem', 'DES'], ['Pontaria', 'DES'], ['Reflexos', 'DES'],
  ['Religião', 'SAB'], ['Sobrevivência', 'SAB'], ['Vontade', 'SAB']].map(([name, attr]) => ({ name, attr }));
// Campos do modelo de ficha (além de nome, imagem, vida, atributos, perícias, itens, história e anotações, que toda ficha tem).
// type: text | long (texto longo) | num | list (opts) | bar (atual/máximo) | check (sim/não); group = seção na ficha.
// vis = quem vê o valor: all (todos), owner (o dono e o mestre), gm (só o mestre); edit = quem muda: owner (o dono e o mestre) ou gm.
// O servidor aplica as duas regras (view() e char.save): o que a pessoa não pode ver nem sai dele.
export const FTYPES = ['text', 'long', 'num', 'list', 'bar', 'check'], FVIS = ['all', 'owner', 'gm'];
const F = (name, type, x = {}) => ({ name, type, group: '', vis: 'all', edit: 'owner', ...x });
const DND_FIELDS = [F('Antecedente', 'text', { group: 'Identidade' }), F('Tendência', 'list', { group: 'Identidade', opts: ['Leal e bom', 'Neutro e bom', 'Caótico e bom', 'Leal e neutro', 'Neutro', 'Caótico e neutro', 'Leal e mau', 'Neutro e mau', 'Caótico e mau'] }),
  F('XP', 'num', { group: 'Identidade', min: 0, max: 999999, def: 0 }), F('CA', 'num', { group: 'Combate', min: 0, max: 99, def: 10 }), F('Deslocamento (m)', 'num', { group: 'Combate', min: 0, max: 999, def: 9 }),
  F('PV temporários', 'num', { group: 'Combate', min: 0, max: 9999, def: 0 }), F('Dados de vida', 'text', { group: 'Combate' }),
  F('Traços de personalidade', 'long', { group: 'Personalidade' }), F('Ideais', 'long', { group: 'Personalidade' }), F('Vínculos', 'long', { group: 'Personalidade' }), F('Defeitos', 'long', { group: 'Personalidade' })];
const T20_FIELDS = [F('Origem', 'text', { group: 'Identidade' }), F('Divindade', 'text', { group: 'Identidade' }), F('Tamanho', 'list', { group: 'Identidade', opts: ['Minúsculo', 'Pequeno', 'Médio', 'Grande', 'Enorme', 'Colossal'] }),
  F('PM', 'bar', { group: 'Combate', min: 0, max: 9999, def: 0 }), F('Defesa', 'num', { group: 'Combate', min: 0, max: 99, def: 10 }), F('Deslocamento (m)', 'num', { group: 'Combate', min: 0, max: 999, def: 9 }),
  F('Proficiências', 'long', { group: 'Combate' }), F('Dinheiro (T$)', 'num', { group: 'Equipamento', min: 0, max: 99999999, def: 0 })];
const NEX = ['5%', ...Array.from({ length: 19 }, (_, i) => `${(i + 1) * 5}%`).slice(1), '99%'];
const OP_FIELDS = [F('Origem', 'text', { group: 'Identidade' }), F('Classe', 'list', { group: 'Identidade', opts: ['Combatente', 'Especialista', 'Ocultista'] }), F('Trilha', 'text', { group: 'Identidade' }),
  F('NEX', 'list', { group: 'Identidade', opts: NEX }), F('Patente', 'list', { group: 'Identidade', opts: ['Recruta', 'Operador', 'Agente especial', 'Oficial de operações', 'Agente de elite'] }),
  F('Pontos de prestígio', 'num', { group: 'Identidade', min: 0, max: 99999, def: 0 }),
  F('PE', 'bar', { group: 'Combate', min: 0, max: 9999, def: 0 }), F('Sanidade', 'bar', { group: 'Combate', min: 0, max: 9999, def: 0 }), F('Defesa', 'num', { group: 'Combate', min: 0, max: 99, def: 10 }),
  F('Deslocamento (m)', 'num', { group: 'Combate', min: 0, max: 999, def: 9 }), F('Proteção e resistências', 'long', { group: 'Combate' }),
  // limite de itens por categoria: depende da patente; o mestre preenche (sem número pronto: confira no livro da mesa)
  ...['I', 'II', 'III', 'IV'].map(k => F(`Limite de itens categoria ${k}`, 'num', { group: 'Inventário', edit: 'gm', min: 0, max: 99 }))];
export const SYSTEMS = {
  dnd5e: { label: 'D&D 5e', sys: 'dnd5e', attrs: [['FOR', 'Força'], ['DES', 'Destreza'], ['CON', 'Constituição'], ['INT', 'Inteligência'], ['SAB', 'Sabedoria'], ['CAR', 'Carisma']],
    range: { min: 1, max: 30, def: 10 }, attrRoll: '1d20+{m}', initRoll: '1d20+@DES', skills: DEF_SKILLS, economy: DEF_ECONOMY, trained: 0, fields: DND_FIELDS, credit: 'Baseado no SRD 5.1 (CC-BY 4.0, Wizards of the Coast)' },
  t20: { label: 'Tormenta20', sys: 'livre', attrs: [['FOR', 'Força'], ['DES', 'Destreza'], ['CON', 'Constituição'], ['INT', 'Inteligência'], ['SAB', 'Sabedoria'], ['CAR', 'Carisma']],
    range: { min: -5, max: 10, def: 0 }, attrRoll: '1d20+{v}', initRoll: '1d20+@DES', skills: T20_SKILLS, economy: ['Padrão', 'Movimento', 'Completa', 'Livre', 'Reação'], trained: 2, fields: T20_FIELDS },
  op: { label: 'Ordem Paranormal', sys: 'livre', attrs: [['AGI', 'Agilidade'], ['FOR', 'Força'], ['INT', 'Intelecto'], ['PRE', 'Presença'], ['VIG', 'Vigor']],
    range: { min: 0, max: 5, def: 1 }, attrRoll: '{v}d20kh1', initRoll: '{AGI}d20kh1', skills: OP_SKILLS, economy: ['Padrão', 'Movimento', 'Reação'], trained: 5, fields: OP_FIELDS },
  d6: { label: '2d6 + atributo', sys: 'livre', attrs: [['FRI', 'Frieza'], ['FOR', 'Força'], ['CHA', 'Charme'], ['AST', 'Astúcia'], ['EST', 'Estranheza']],
    range: { min: -3, max: 3, def: 0 }, attrRoll: '2d6+{v}', initRoll: '2d6', skills: [], economy: [], trained: 0 },
  livre: { label: 'Em branco', sys: 'livre', attrs: [], range: { min: -999, max: 9999, def: 0 }, attrRoll: '1d20+{v}', initRoll: '1d20', skills: [], economy: [], trained: 0 },
};
const ADV = (v) => (v === 'adv' || v === 'dis' ? v : null);
const condClean = (x) => ({ name: clip(x?.name, 30), desc: clip(x?.desc, 200), good: x?.good === true ? true : x?.good === false ? false : null,
  adv: ADV(x?.adv), on: x?.on === 'atk' || x?.on === 'test' ? x.on : 'all', bonus: exprOk(x?.bonus, true), vs: ADV(x?.vs), tick: exprOk(x?.tick), heal: exprOk(x?.heal), skip: !!x?.skip });
// canais da campanha que a mesa usa (ids de canais do mesmo servidor da sala)
export const LINK_KEYS = ['dados', 'cenas', 'chars', 'notas', 'musica', 'memes'];
const SCENE_KINDS = ['personagem', 'lugar', 'situacao', 'item', 'outro', 'anteriormente'];
// {v}/{m}: valor do atributo do teste; {ATRIBUTO}: valor daquele atributo da ficha (para "quantos dados")
const fillRoll = (expr, vals, v, dflt = 0) => String(expr).replace(/\{([\p{L}\d_]+)\}/gu, (m0, k) => {
  if (k === 'v' || k === 'm') return String(v ?? dflt);
  const key = Object.keys(vals).find(a => a.toLowerCase() === k.toLowerCase()); return String(key !== undefined ? vals[key] : dflt);
}).replace(/\+-/g, '-').replace(/-(-)/g, '+');
const ITEM_KINDS = ['comum', 'arma', 'armadura', 'pocao', 'especial'], ABIL_KINDS = ['habilidade', 'magia', 'caracteristica'];
const JR_KINDS = ['missao', 'pista', 'npc', 'local', 'evento', 'decisao', 'nota'], JR_PLAYER = ['pista', 'npc', 'local', 'nota'];
const REST_LV = { none: 0, quarter: .25, half: .5, full: 1 };
const mergeAdv = (a, b) => (!a ? b || null : !b ? a : a === b ? a : null); // vantagem + desvantagem se anulam
// expressão de dados opcional (dano por turno, cura de poção, bônus): vazia, ou válida pelo parser
const exprOk = (e, sign = false) => { const s = clip(e, 40).replace(/\s+/g, ''); if (!s) return ''; parseRoll(sign ? '0' + (/^[+-]/.test(s) ? s : '+' + s) : s); return sign && !/^[+-]/.test(s) ? '+' + s : s; };

// ---------- dados ----------
// Expressão: termos somados/subtraídos. Dado: NdM (d% = d100) com kh/kl (manter maiores/menores), dh/dl (descartar),
// rN (rerrola uma vez quem tirar N ou menos) e ! (explode no máximo). Também números e @ATRIBUTO (valor da ficha).
// Vantagem/desvantagem: o primeiro 1d20 vira 2d20kh1 / 2d20kl1.
const TERM = /^(\d*)d(\d+|%)((?:kh\d*|kl\d*|dh\d*|dl\d*|r\d+|!)*)$/i;
export function parseRoll(expr, attrs = {}, adv = null) {
  const src = clip(expr, 120).replace(/\s+/g, '').toLowerCase();
  if (!src) throw new Error('Digite uma rolagem, como 1d20+3');
  const toks = src.match(/[+-]?[^+-]+/g) || [], terms = [];
  let dice = 0, advDone = !adv;
  for (const raw of toks) {
    const sign = raw[0] === '-' ? -1 : 1, t = raw.replace(/^[+-]/, '');
    if (/^\d+$/.test(t)) { terms.push({ k: 'n', sign, v: Math.min(1e6, +t) }); continue; }
    if (/^@[\p{L}\d_]+$/u.test(t)) {
      const key = Object.keys(attrs).find(a => a.toLowerCase() === t.slice(1));
      if (key === undefined) throw new Error(`A ficha não tem o atributo ${t.slice(1).toUpperCase()}`);
      terms.push({ k: 'n', sign, v: int(attrs[key], -1e6, 1e6), label: key }); continue;
    }
    const m = TERM.exec(t); if (!m) throw new Error(`Não entendi "${t}". Use algo como 2d6+3, 1d20kh1 ou 4d6dl1`);
    let n = m[1] === '' ? 1 : +m[1]; const faces = m[2] === '%' ? 100 : +m[2];
    let mods = m[3] || '';
    // 0 dados "fica o maior" (atributo zero em Ordem Paranormal): rola 2 e fica o menor
    if (n === 0 && /^kh1?$/.test(mods)) { n = 2; mods = 'kl1'; }
    if (n < 1 || n > LIMITS.count) throw new Error(`De 1 a ${LIMITS.count} dados por vez`);
    if (faces < 2 || faces > LIMITS.faces) throw new Error(`Dados de 2 a ${LIMITS.faces} faces`);
    if (!advDone && n === 1 && faces === 20 && !/k|d/.test(mods)) { n = 2; mods = (adv === 'adv' ? 'kh1' : 'kl1') + mods; advDone = true; }
    const o = { k: 'd', sign, n, faces, keep: null, reroll: 0, explode: false };
    for (const mm of mods.matchAll(/(kh|kl|dh|dl)(\d*)|r(\d+)|(!)/g)) {
      if (mm[1]) { const c = mm[2] === '' ? 1 : +mm[2]; o.keep = mm[1] === 'kh' ? ['h', c] : mm[1] === 'kl' ? ['l', c] : mm[1] === 'dh' ? ['l', n - c] : ['h', n - c]; }
      else if (mm[3]) o.reroll = Math.min(faces - 1, +mm[3]);
      else o.explode = true;
    }
    if (o.keep) o.keep[1] = Math.max(0, Math.min(n, o.keep[1]));
    dice += n; if (dice > LIMITS.dice) throw new Error(`No máximo ${LIMITS.dice} dados numa rolagem`);
    terms.push(o);
  }
  if (!terms.length) throw new Error('Digite uma rolagem, como 1d20+3');
  return terms;
}
const termText = (o) => (o.k === 'n' ? (o.label ? '@' + o.label : String(o.v)) : `${o.n}d${o.faces}${o.keep ? (o.keep[0] === 'h' ? 'kh' : 'kl') + o.keep[1] : ''}${o.reroll ? 'r' + o.reroll : ''}${o.explode ? '!' : ''}`);
export function roll(expr, { attrs = {}, adv = null, rnd = Math.random } = {}) {
  const terms = parseRoll(expr, attrs, adv), d = (f) => 1 + Math.floor(rnd() * f);
  let total = 0, crit = false, fumble = false, judged = false; const parts = [];
  for (const o of terms) {
    if (o.k === 'n') { total += o.sign * o.v; parts.push({ t: termText(o), sign: o.sign, v: o.v }); continue; }
    const rolls = [];
    for (let i = 0; i < o.n; i++) {
      let v = d(o.faces), was = null;
      if (o.reroll && v <= o.reroll) { was = v; v = d(o.faces); }
      rolls.push({ v, ...(was != null ? { was } : {}) });
      if (o.explode) for (let x = 0; v === o.faces && x < 20 && rolls.length < LIMITS.dice; x++) { v = d(o.faces); rolls.push({ v, ex: 1 }); }
    }
    if (o.keep) { // marca quem fica (os maiores ou os menores; empate: o primeiro)
      const idx = rolls.map((r, i) => i).sort((a, b) => (o.keep[0] === 'h' ? rolls[b].v - rolls[a].v : rolls[a].v - rolls[b].v) || a - b);
      const keep = new Set(idx.slice(0, o.keep[1])); rolls.forEach((r, i) => { if (!keep.has(i)) r.drop = 1; });
    }
    const kept = rolls.filter(r => !r.drop), sum = kept.reduce((s, r) => s + r.v, 0);
    total += o.sign * sum;
    // crítico/falha: o primeiro grupo de dados em que fica um dado só (1d20, 2d20kh1...)
    if (!judged && kept.length === 1 && o.sign > 0) { judged = true; crit = kept[0].v === o.faces; fumble = kept[0].v === 1; }
    parts.push({ t: termText(o), sign: o.sign, faces: o.faces, rolls, sum });
  }
  return { expr: terms.map((o, i) => (i || o.sign < 0 ? (o.sign < 0 ? '-' : '+') : '') + termText(o)).join(''), total, parts, crit, fumble, ...(adv ? { adv } : {}) };
}

// estado narrativo pela fração de vida
// D&D 5e: o valor do atributo (1 a 30, normal até 20) vira o modificador que entra no dado: 10-11 = +0, 20 = +5, 8 = -1.
// Bônus de proficiência pelo nível: +2 (1-4), +3 (5-8), +4 (9-12), +5 (13-16), +6 (17-20).
export const mod = (score) => Math.floor((score - 10) / 2);
export const prof = (level) => 2 + Math.floor((Math.max(1, Math.min(20, level || 1)) - 1) / 4);
export const narr = (cur, max) => { const f = max > 0 ? cur / max : 0; return cur <= 0 ? 'Derrotado' : f >= 1 ? 'Ileso' : f > .75 ? 'Arranhado' : f > .5 ? 'Ferido' : f > .25 ? 'Muito ferido' : 'Quase caindo'; };

export function createRpg({ db, get, run, all = () => [], rnd = Math.random, now = () => Date.now() }) {
  db.exec('CREATE TABLE IF NOT EXISTS rpg_tables(channel_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)');
  const tables = new Map(); // channelId -> mesa carregada
  const id = () => Math.floor(rnd() * 36 ** 8).toString(36).padStart(8, '0');
  // ---------- campos do modelo de ficha ----------
  const fieldClean = (f, keepId = false) => {
    const type = FTYPES.includes(f?.type) ? f.type : 'text';
    const o = { id: (keepId && clip(f?.id, 12)) || id(), name: clip(f?.name, 30) || 'Campo', type, group: clip(f?.group, 30), vis: FVIS.includes(f?.vis) ? f.vis : 'all', edit: f?.edit === 'gm' ? 'gm' : 'owner' };
    if (type === 'list') o.opts = strList(f?.opts, 40, 40);
    if (type === 'num' || type === 'bar') { // sem valor inicial: o número nasce vazio (a barra, em 0)
      o.min = int(f?.min, -1e6, 1e6, type === 'bar' ? 0 : -1e6); o.max = int(f?.max, o.min, 1e8, 1e8);
      o.def = f?.def != null && f.def !== '' ? int(f.def, o.min, o.max, null) : type === 'bar' ? Math.max(o.min, 0) : null;
    }
    return o;
  };
  const fdef = (f) => (f.type === 'num' ? f.def ?? null : f.type === 'bar' ? { cur: f.def || 0, max: f.def || 0 } : f.type === 'check' ? false : '');
  const fval = (f, v) => {
    if (f.type === 'num') return v === '' || v == null ? null : int(v, f.min, f.max, f.def);
    if (f.type === 'bar') { const max = int(v?.max, 0, f.max, f.def || 0); return { cur: int(v?.cur, f.min, max, max), max }; }
    if (f.type === 'list') { const x = clip(v, 40); return f.opts.includes(x) ? x : ''; }
    if (f.type === 'check') return v === true;
    return clip(v, f.type === 'long' ? 3000 : 200);
  };
  const fEmpty = (v) => v == null || v === '' || v === false || (typeof v === 'object' && !v.cur && !v.max);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // valor levado para outro campo (outro tipo, outra faixa, outras opções): null se não cabe sem perder nada
  const fcarry = (f, v) => {
    if (fEmpty(v)) return null;
    const numeric = typeof v !== 'boolean' && typeof v !== 'object' && String(v).trim() !== '' && Number.isFinite(Number(v));
    let x = null;
    if (f.type === 'bar') x = typeof v === 'object' ? v : numeric ? { cur: Number(v), max: Number(v) } : null;
    else if (f.type === 'check') x = typeof v === 'boolean' ? v : null;
    else if (typeof v === 'boolean') x = null;
    else if (typeof v === 'object') x = f.type === 'num' ? null : `${v.cur}/${v.max}`;
    else if (f.type === 'num') x = numeric ? Number(v) : null;
    else x = String(v);
    if (x == null) return null;
    const out = fval(f, x); return same(out, x) ? out : null;
  };
  // "Campos antigos" da ficha: o que não coube no modelo novo fica guardado (e visível para quem podia ver), nada some
  // b = bônus do atributo (raça, aumentos), guardado junto e devolvido com ele; c = o valor cortado que ficou no lugar (atributo
  // fora da faixa do sistema novo): enquanto a ficha seguir com esse valor, o original volta no sistema em que ele cabe
  const oldPush = (ch, k, name, v, vis = 'all', b = 0, c = null) => { if (fEmpty(v)) return; ch.oldf ||= []; ch.oldf.push({ id: id(), k, name: clip(name, 60), v, vis, ...(b ? { b } : {}), ...(c != null ? { c } : {}) }); if (ch.oldf.length > LIMITS.oldf) ch.oldf.splice(0, ch.oldf.length - LIMITS.oldf); };
  const oldTake = (ch, k, ok, last = false) => { const l = ch.oldf || [], i = l[last ? 'findLastIndex' : 'findIndex'](o => o.k === k && ok(o)); return i < 0 ? null : l.splice(i, 1)[0]; }; // tira e devolve a entrada (last: a mais recente)
  const VR = { all: 0, owner: 1, gm: 2 }, visOk = (f, from) => VR[f.vis] >= VR[from || 'all']; // o valor só vai para um campo tão fechado quanto o de onde veio
  // troca a lista de campos da mesa: cada campo novo pega o valor do antigo de mesmo id (o mestre editou a lista) ou de mesmo
  // nome (trocou de modelo), ou o que estava em "Campos antigos"; o que não coube vai para lá
  function setFields(T, list, byId) {
    const old = T.fields || [], norm = (n) => String(n).toLowerCase(), memo = (T.fmemo ||= {}); // fmemo: o último "quem vê/quem edita" de cada nome de campo
    for (const o of old) memo[norm(o.name)] = { vis: o.vis, edit: o.edit };
    // troca de modelo: o campo novo fica tão fechado quanto o de mesmo nome que já existia ou que está guardado em alguma ficha
    // (Divindade "só o mestre" no Tormenta20 continua só do mestre depois de ir ao D&D e voltar; escolher de novo o mesmo
    // modelo não abre o que o mestre fechou)
    if (!byId) for (const f of list) {
      // inclusive campo fechado ainda vazio (sem valor guardado): o fmemo lembra a restrição do mestre
      const k = 'f:' + norm(f.name), from = [...old.filter(o => norm(o.name) === norm(f.name)), ...T.chars.flatMap(ch => (ch.oldf || []).filter(o => o.k === k)), ...(memo[norm(f.name)] ? [memo[norm(f.name)]] : [])];
      for (const o of from) { if (VR[o.vis] > VR[f.vis]) f.vis = o.vis; if (o.edit === 'gm') f.edit = 'gm'; }
    }
    for (const ch of T.chars) {
      const fv = ch.fv || {}, out = {}, used = new Set();
      for (const f of list) {
        const src = (byId && old.find(o => o.id === f.id && !used.has(o.id))) || old.find(o => !used.has(o.id) && norm(o.name) === norm(f.name) && !(byId && list.some(n => n.id === o.id)));
        let v = null;
        if (src) { // mesmo id: o mestre mudou o próprio campo (vale o "quem vê" novo); mesmo nome: só se não abrir o valor
          used.add(src.id); v = src.id === f.id || visOk(f, src.vis) ? fcarry(f, fv[src.id]) : null;
          if (v == null && !same(fv[src.id], fdef(src))) oldPush(ch, 'f:' + norm(src.name), src.name, fv[src.id], src.vis);
        }
        if (v == null || same(v, fdef(f))) { const o = oldTake(ch, 'f:' + norm(f.name), (x) => visOk(f, x.vis) && fcarry(f, x.v) != null); if (o) v = fcarry(f, o.v); } // desfazer: o guardado volta
        out[f.id] = v ?? fdef(f);
      }
      for (const o of old) if (!used.has(o.id) && !same(fv[o.id], fdef(o))) oldPush(ch, 'f:' + norm(o.name), o.name, fv[o.id], o.vis); // o valor inicial não é dado de ninguém
      ch.fv = out;
    }
    T.fields = list;
    for (const f of list) memo[norm(f.name)] = { vis: f.vis, edit: f.edit };
  }
  const attrLabel = (T, k) => `${T.attrNames?.[k] || k} (${k})`;
  const fresh = (gm) => ({ v: 1, gm, name: 'Mesa de RPG', attrs: [...DEF_ATTRS], conds: DEF_CONDS.map(condClean), condV: 2, sys: 'dnd5e', preset: 'dnd5e', setup: false, attrRoll: '1d20+{m}', initRoll: '1d20+@DES', chars: [], active: {}, foes: [], combat: null, log: [] });
  function load(c) {
    let T = tables.get(c); if (T) return T;
    const row = get('SELECT data FROM rpg_tables WHERE channel_id=?', c);
    try { T = row ? JSON.parse(row.data) : null; } catch { T = null; }
    if (T) { migrate(T); tables.set(c, T); }
    return T;
  }
  // mesas de antes do sistema de atributos: a com os atributos de sempre vira D&D 5e, as outras ficam no modo livre
  function migrate(T) {
    if (!T.sys) { T.sys = T.attrs.join() === DEF_ATTRS.join() ? 'dnd5e' : 'livre'; if (T.sys === 'dnd5e') { if (T.attrRoll === '1d20+{v}') T.attrRoll = '1d20+{m}'; if (T.initRoll === '1d20') T.initRoll = '1d20+@DES'; } }
    // condições viraram objetos com efeito; o resto (perícias, inspiração, diário…) chegou depois
    T.conds = (T.conds || []).map(x => (typeof x === 'string' ? DEF_CONDS.find(d => d.name === x) || { name: x } : x));
    // condições v2: benéficas/prejudiciais, em quais rolagens valem, contra quem ataca, cura e perder a vez. As prontas
    // ganham os efeitos novos (sem mexer no que o mestre escreveu) e as benéficas que faltavam entram na lista
    if ((T.condV || 1) < 2) {
      T.conds = T.conds.map(x => { const d = DEF_CONDS.find(k => k.name.toLowerCase() === String(x.name).toLowerCase()); return condClean(d ? { ...d, ...Object.fromEntries(Object.entries(x).filter(([, v]) => v != null && v !== '')), on: x.on || d.on, vs: x.vs ?? d.vs, skip: x.skip ?? d.skip, good: x.good ?? d.good, heal: x.heal || d.heal } : x); });
      for (const d of DEF_CONDS) if (d.good && !T.conds.some(x => x.name.toLowerCase() === d.name.toLowerCase())) T.conds.push(condClean(d));
      T.conds = T.conds.slice(0, 30); T.condV = 2;
    }
    T.preset ??= T.sys === 'dnd5e' && T.attrs.join() === DEF_ATTRS.join() ? 'dnd5e' : 'livre';
    T.setup ??= true; // mesa de antes: já está em uso, não pergunta o sistema
    T.attrNames ||= T.preset === 'dnd5e' ? Object.fromEntries(SYSTEMS.dnd5e.attrs) : {};
    T.range ||= { ...SYSTEMS[T.sys === 'dnd5e' ? 'dnd5e' : 'livre'].range };
    T.trained ??= 0; T.links ||= {}; T.scenes ||= []; T.scene ??= null;
    T.skills ||= T.sys === 'dnd5e' ? structuredClone(DEF_SKILLS) : [];
    T.economy ||= T.sys === 'dnd5e' ? [...DEF_ECONOMY] : [];
    T.reactions ||= structuredClone(DEF_REACTIONS);
    T.insp ||= { max: 4, reroll: true, adv: true };
    T.rest ||= { short: { hp: 'quarter', res: 'half' }, long: { hp: 'full', res: 'full' } };
    T.nat ??= true; T.asks ||= []; T.offers ||= []; T.events ||= []; T.journal ||= [];
    T.fields ??= (SYSTEMS[T.preset]?.fields || []).map(f => fieldClean(f)); // mesas de antes dos modelos: os campos do sistema, vazios
    for (const ch of T.chars) { ch.fv ||= {}; ch.oldf ||= []; ch.abon ||= {}; ch.prof ||= []; ch.sbon ||= {}; ch.items ||= []; ch.abil ||= []; ch.insp ||= 0; ch.story ??= ''; ch.pnotes ??= ''; }
    for (const f of T.foes) { f.phases ||= []; f.phase ??= -1; f.kind ??= ''; f.desc ??= ''; }
  }
  const condDef = (T, name) => T.conds.find(c => c.name.toLowerCase() === String(name).toLowerCase()) || null;
  // efeitos das condições de alguém nas rolagens de d20: vantagem/desvantagem (se anulam) e bônus somados
  // kind: 'test' (teste de perícia/atributo) ou 'atk' (ataques e rolagens livres); cada condição vale nas suas
  const fxFor = (T, t, kind = 'atk') => {
    let adv = null, bonus = '', names = [], first = true;
    for (const c of t?.conds || []) { const d = condDef(T, c.name); if (!d || (!d.adv && !d.bonus) || (d.on && d.on !== 'all' && d.on !== kind)) continue; if (d.adv) { adv = first ? d.adv : mergeAdv(adv, d.adv); first = false; } if (d.bonus) bonus += d.bonus; names.push(d.name); }
    return { adv, bonus, names };
  };
  // o que @ATRIBUTO vale na rolagem: o modificador (D&D) ou o próprio valor (livre); @PROF = bônus de proficiência
  const rollAttrs = (T, ch) => {
    const out = {}; if (!ch?.attrs) return out;
    for (const [k, v] of Object.entries(ch.attrs)) { const sc = v + (ch.abon?.[k] || 0); out[k] = T.sys === 'dnd5e' ? mod(sc) : sc; }
    if (T.sys === 'dnd5e') out.PROF = prof(ch.level);
    return out;
  };
  // iniciativa de alguém do combate: a expressão da mesa (@DES da ficha; inimigo usa o bônus próprio)
  const rollInit = (T, e) => {
    const isF = e.kind === 'f', t = isF ? T.foes.find(x => x.id === e.ref) : T.chars.find(x => x.id === e.ref); if (!t) return null;
    const attrs = isF ? {} : rollAttrs(T, t);
    let expr = fillRoll(T.initRoll, attrs, 0, isF ? 1 : 0).replace(/@([\p{L}\d_]+)/gu, (m0, k) => (Object.keys(attrs).some(a => a.toLowerCase() === k.toLowerCase()) ? m0 : '0'));
    if (isF && t.ini) expr += (t.ini > 0 ? '+' : '-') + Math.abs(t.ini);
    const r = roll(expr, { attrs, rnd }); e.init = r.total; return r;
  };
  const write = (c, T) => run('INSERT INTO rpg_tables(channel_id, data, updated_at) VALUES(?,?,?) ON CONFLICT(channel_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at', c, JSON.stringify(T), now());
  // gravar a mesa inteira a cada dado pesava (~100 KB por ação num combate cheio): junta as ações e grava 2 s depois da
  // última (no máximo a cada 10 s num combate sem pausa). O desligamento do servidor chama flush() e não perde nada.
  const dirty = new Map(); // channelId -> { T, first }
  let flushTimer = null;
  function flush() {
    clearTimeout(flushTimer); flushTimer = null;
    for (const [c, x] of dirty) { dirty.delete(c); try { write(c, x.T); } catch (e) { console.log('  [rpg] não gravou a mesa', c, e.message); } }
  }
  const save = (c, T) => {
    const x = dirty.get(c) || { T, first: Date.now() }; x.T = T; dirty.set(c, x);
    const wait = Math.max(0, Math.min(2000, x.first + 10000 - Date.now()));
    clearTimeout(flushTimer); flushTimer = setTimeout(flush, wait); flushTimer.unref?.();
  };
  const log = (T, uid, kind, text, extra = {}) => { T.log.push({ id: id(), at: now(), uid, kind, text: clip(text, 300), ...extra }); if (T.log.length > LIMITS.log) T.log.splice(0, T.log.length - LIMITS.log); };
  const charOf = (T, cid) => T.chars.find(x => x.id === cid);
  const foeOf = (T, fid) => T.foes.find(x => x.id === fid);
  const canChar = (T, uid, ch) => !!ch && (T.gm === uid || ch.owner === uid);
  const conds = (v) => (Array.isArray(v) ? v.slice(0, LIMITS.conds).map(x => ({ name: clip(x?.name, 30), turns: x?.turns == null || x.turns === '' ? null : int(x.turns, 0, 99) })).filter(x => x.name) : []);
  const pool = (v, old) => { const max = int(v?.max, 0, 1e6, old?.max ?? 10); return { max, cur: int(v?.cur, -1e6, max, old?.cur ?? max) }; };
  const skillOf = (T, key) => T.skills.find(s => s.name.toLowerCase() === String(key).toLowerCase()) || null;
  // quem rola: a ficha em uso, ou (mestre) qualquer ficha ou inimigo
  // quem rola: as = 'c:<ficha>' | 'f:<inimigo>' (só o mestre) | 'me' (a própria pessoa, sem ficha) | 'gm' ("Mestre", o
  // narrador: só o mestre, e só quando escolhe) | vazio (a ficha ativa da pessoa; sem ficha, ela mesma)
  function actorFor(T, uid, as) {
    if (as === 'me') return { actor: null, isF: false };
    if (as === 'gm') { if (T.gm !== uid) throw new Error('Só o mestre rola como Mestre'); return { actor: null, isF: false, asGM: true }; }
    if (as) {
      const [k, rid] = String(as).split(':'), isF = k === 'f', a = isF ? foeOf(T, rid) : charOf(T, rid);
      if (!a || (isF ? T.gm !== uid : !canChar(T, uid, a))) throw new Error('Você não pode rolar por esse personagem');
      return { actor: a, isF };
    }
    const a = charOf(T, T.active[uid]); return { actor: a && canChar(T, uid, a) ? a : null, isF: false };
  }
  // toda rolagem passa por aqui: efeitos das condições e a vantagem da inspiração entram nas de d20; fica no histórico
  // com o que é preciso para rolar de novo (inspiração)
  // nome de quem rola sem ficha: o apelido no servidor da sala, senão o nome de exibição, senão o usuário (antes saía
  // "Mestre" no canal de rolagens para qualquer um sem ficha)
  function nameOf(T, uid) {
    let c = null; for (const [k, x] of tables) if (x === T) { c = k; break; }
    try {
      const r = get("SELECT COALESCE(NULLIF(TRIM(m.nickname),''), NULLIF(TRIM(u.display_name),''), u.username) n FROM users u LEFT JOIN members m ON m.user_id=u.id AND m.guild_id=(SELECT guild_id FROM channels WHERE id=?) WHERE u.id=?", c, uid);
      return r?.n ? clip(r.n, 60) : null;
    } catch { return null; } // sem as tabelas (testes)
  }
  function rollFor(T, uid, p) {
    const gm = T.gm === uid, { actor, isF, asGM } = actorFor(T, uid, p.as);
    const whoName = actor ? actor.name : asGM ? 'Mestre' : nameOf(T, uid);
    let expr = clip(p.expr, 120), adv = p.adv === 'adv' || p.adv === 'dis' ? p.adv : null;
    const fxNames = [], d20 = /d20/i.test(expr);
    if (actor && d20) {
      const fx = fxFor(T, actor, p.check ? 'test' : 'atk'); if (fx.bonus) expr += fx.bonus; if (fx.adv) adv = mergeAdv(adv, fx.adv); fxNames.push(...fx.names);
      if (!isF && actor.inspAdv) { adv = 'adv'; actor.inspAdv = false; fxNames.push('Inspiração'); }
    }
    const r = roll(expr, { attrs: { ...(isF ? {} : rollAttrs(T, actor)), ...(p.attrs || {}) }, adv, rnd });
    const label = clip(p.label, 60), secret = (!!p.secret && gm) || (isF && !actor.shown);
    const priv = !secret && !!p.priv;
    const e = { roll: r, label, ...(whoName ? { who: whoName } : {}), ...(actor && !isF ? { char: actor.id } : {}), ...(asGM ? { asGM: true } : {}), ...(fxNames.length ? { fx: fxNames } : {}), ...(secret ? { gm: true } : {}), ...(priv ? { priv: true } : {}),
      src: { expr: p.expr, as: actor ? (isF ? 'f:' : 'c:') + actor.id : null, adv: p.adv || null, attrs: p.attrs || null, label: p.label, priv: !!p.priv, secret: !!p.secret, check: p.check || null } };
    if (p.check) {
      const dc = p.check.dc;
      let ok = dc == null ? null : r.total >= dc; if (dc != null && T.nat && r.crit) ok = true; if (dc != null && T.nat && r.fumble) ok = false;
      e.check = { key: p.check.key, dc, ok, ...(p.check.hid ? { hid: true } : {}), ...(p.check.ask ? { ask: p.check.ask } : {}) };
    }
    log(T, uid, 'roll', label || r.expr, e);
    if (!secret && !priv) postRoll(T, uid, T.log.at(-1));
    return { e: T.log.at(-1), actor, isF };
  }
  // ---------- canais da campanha ----------
  // o que a mesa manda para os canais ligados (quem chama, server/index.js, grava e avisa); só vale durante um op()
  let posts = null;
  const post = (T, key, uid, content, img = '') => { const ch = T.links?.[key]; if (ch && posts) posts.push({ channel_id: ch, uid, content: clip(content, 1900), img }); };
  const diceTxt = (r) => r.parts.map((p, i) => (i || p.sign < 0 ? (p.sign < 0 ? ' − ' : ' + ') : '') + (p.rolls ? `[${p.rolls.map(x => (x.drop ? `~~${x.v}~~` : String(x.v))).join(', ')}]` : p.t.startsWith('@') ? `${p.t.slice(1)} ${p.v}` : String(p.v))).join('');
  function postRoll(T, uid, e) {
    const r = e.roll, c = e.check;
    const res = c?.ok != null ? (c.ok ? ' ✅ sucesso' : ' ❌ falha') + (c.dc != null && !c.hid ? ` (CD ${c.dc})` : '') : r.crit ? ' 💥 crítico' : r.fumble ? ' 💀 falha crítica' : '';
    post(T, 'dados', uid, `🎲 **${e.who || 'Alguém'}**${e.label && e.label !== r.expr ? ` · ${e.label}` : ''}: **${r.total}**${res}\n\`${r.expr}\` → ${diceTxt(r)}${r.adv ? (r.adv === 'adv' ? ' · vantagem' : ' · desvantagem') : ''}${e.fx?.length ? ` · ${e.fx.join(', ')}` : ''}`);
  }
  // teste de perícia ou atributo: 1d20 + modificador do atributo + proficiência (se treinado) + bônus da ficha
  function checkFor(T, uid, d) {
    const { actor, isF } = actorFor(T, uid, d.as);
    if (!actor || isF) throw new Error('Escolha uma ficha para fazer o teste');
    const key = clip(d.key, 30), sk = skillOf(T, key), attr = sk ? sk.attr : Object.keys(actor.attrs).find(a => a.toLowerCase() === key.toLowerCase());
    if (!attr) throw new Error(`A mesa não tem a perícia ou o atributo "${key}"`);
    const ra = rollAttrs(T, actor), am = Object.keys(ra).find(a => a.toLowerCase() === attr.toLowerCase());
    const val = am ? ra[am] : 0, attrs = { [attr]: val };
    // D&D: 1d20 + modificador. Outros sistemas: a rolagem de atributo da mesa ({v}d20kh1, 2d6+{v}…); o {v} somado
    // aparece com o nome do atributo, o {v} que conta dados vira número
    let expr = T.sys === 'dnd5e' ? `1d20+@${attr}` : fillRoll(String(T.attrRoll || '1d20+{v}').replace(/\{[vm]\}(?!d)/gi, '@' + attr), ra, val);
    if (sk && actor.prof.includes(sk.name)) { attrs.PROF = T.sys === 'dnd5e' ? prof(actor.level) : T.trained || 0; if (attrs.PROF) expr += '+@PROF'; }
    const b = int(actor.sbon?.[sk ? sk.name : attr], -99, 99); if (b) { attrs.BONUS = b; expr += '+@BONUS'; }
    const dc = d.dc == null || d.dc === '' ? null : int(d.dc, 1, 99);
    return rollFor(T, uid, { expr, attrs, as: 'c:' + actor.id, adv: d.adv, priv: d.priv, secret: d.secret, label: sk ? sk.name : attr, check: { key: sk ? sk.name : attr, dc, hid: !!d.hid, ask: d.ask || null } });
  }
  const askTargets = (T, members) => members.map(u => T.active[u]).filter(cid => charOf(T, cid));

  // ---------- visão por pessoa ----------
  function view(c, uid) {
    const T = load(c); if (!T) return null;
    const gm = T.gm === uid;
    const foes = gm ? T.foes : T.foes.filter(f => f.shown).map(f => {
      const pub = { id: f.id, name: f.name, img: f.img, boss: f.boss, mode: f.mode, conds: f.conds, shown: true, kind: f.kind, desc: f.desc, phaseName: f.phase >= 0 ? f.phases[f.phase]?.name || null : null };
      if (f.mode === 'show') pub.hp = f.hp;
      else if (f.mode === 'hidden') pub.dmg = Math.max(0, f.hp.max - f.hp.cur);
      pub.state = narr(f.hp.cur, f.hp.max); // nos três modos: "Derrotado" aparece para todos
      return pub;
    });
    const fShown = new Set(foes.map(f => f.id));
    const combat = T.combat && { ...T.combat, order: gm ? T.combat.order : T.combat.order.filter(e => e.kind === 'c' || fShown.has(e.ref)) };
    // de quem é a vez (se for de um inimigo escondido, o jogador não vê ninguém marcado)
    if (combat) combat.cur = T.combat.order[T.combat.turn]?.id || null;
    // o que é do mestre não sai dele: anotações privadas das fichas alheias, a CD escondida, o diário privado,
    // consequências dos testes antes de encerrar, reações oferecidas a outros
    // campos do modelo: "quem vê" vale aqui (o dono não recebe o que é só do mestre; os outros, só o que é de todos)
    const fvis = new Map(T.fields.map(f => [f.id, f.vis])), seeF = (k, own) => fvis.get(k) === 'all' || (own && fvis.get(k) === 'owner');
    const chars = gm ? T.chars : T.chars.map(ch => { const own = ch.owner === uid;
      return { ...ch, adef: undefined, pnotes: own ? ch.pnotes : undefined, fv: Object.fromEntries(Object.entries(ch.fv || {}).filter(([k]) => seeF(k, own))), oldf: own ? (ch.oldf || []).filter(o => o.vis !== 'gm') : [] }; });
    const openAsk = new Set(T.asks.filter(a => a.open && a.dcHidden).map(a => a.id));
    // o app mostra só as últimas 40 linhas (em "Tudo" e em "Rolagens"): vão as últimas 60 e as últimas 40 rolagens, não
    // o histórico inteiro (era ~80% do que cada pessoa recebia a cada dado)
    const vis = T.log.filter(e => gm || (!e.gm && (!e.priv || e.uid === uid || (e.char && charOf(T, e.char)?.owner === uid))));
    const keep = new Set([...vis.slice(-60), ...vis.filter(e => e.kind === 'roll').slice(-40)]);
    const logv = vis.filter(e => keep.has(e)).map(e => {
      let x = e; if (!gm && e.pub != null) x = { ...x, text: e.pub, pub: undefined };
      if (!gm && e.check?.hid && openAsk.has(e.check.ask)) x = { ...x, check: { ...e.check, dc: null } };
      return gm ? x : { ...x, src: undefined };
    });
    const asks = T.asks.filter(a => a.open || gm).map(a => (gm ? a : { ...a, dc: a.dcHidden ? null : a.dc, pass: undefined, fail: undefined }));
    // cenas: o mestre prepara (os jogadores só veem as que já foram mostradas) e uma fica na tela de todos
    const scenes = gm ? T.scenes : T.scenes.filter(s => s.shown);
    return { channel_id: c, gm: T.gm, me_gm: gm, name: T.name, sys: T.sys, preset: T.preset, setup: T.setup, attrs: T.attrs, attrNames: T.attrNames, range: T.range, trained: T.trained,
      ...(gm ? { systems: Object.entries(SYSTEMS).map(([k, s]) => ({ id: k, label: s.label, attrs: s.attrs.map(a => a[1]), roll: s.attrRoll, fields: (s.fields || []).map(f => f.name), credit: s.credit || '' })) } : {}),
      fields: gm ? T.fields : T.fields.filter(f => f.vis !== 'gm'),
      links: T.links, scenes, scene: T.scenes.find(s => s.id === T.scene) || null, conds: T.conds, attrRoll: T.attrRoll, initRoll: T.initRoll,
      skills: T.skills, economy: T.economy, reactions: T.reactions, insp: T.insp, rest: T.rest, nat: T.nat,
      chars, active: T.active, foes, combat, log: logv, asks, events: T.events,
      offers: gm ? T.offers : T.offers.filter(o => charOf(T, o.char)?.owner === uid),
      journal: gm ? T.journal : T.journal.filter(j => !j.priv),
      ...(gm && T.recapDraft ? { recap: T.recapDraft } : {}), next: nextOf(c) };
  }
  // ---------- "Anteriormente na campanha" e a próxima sessão (I5) ----------
  // A última sessão = a última noite encerrada nesta sala (voice_sessions, server/sessions.js); sem nenhuma, desde o último
  // "Anteriormente…" mostrado (ou 14 dias). O rascunho sai do histórico e do diário, por regras (nada de IA): missões,
  // decisões, cenas, críticos e falhas críticas, inimigos derrotados. Só o que os jogadores viram (nada do mestre).
  function recapWindow(T, c) {
    let s = null; try { s = get('SELECT started_at, ended_at FROM voice_sessions WHERE channel_id=? AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1', c); } catch { /* sem a tabela (testes) */ }
    if (s && s.ended_at > (T.recapAt || 0)) return { from: s.started_at, to: s.ended_at, night: true };
    return { from: T.recapAt || now() - 14 * 864e5, to: now() };
  }
  function recapDraft(T, from, to) {
    const inWin = (t) => t >= from && t <= to, L = T.log.filter(e => inWin(e.at) && !e.gm && !e.priv);
    const uniq = (a) => [...new Set(a)];
    const quests = uniq(L.filter(e => e.kind === 'journal' && /miss[ãa]o/i.test(e.text)).map(e => e.text));
    const decisions = T.journal.filter(j => j.kind === 'decisao' && !j.priv && inWin(j.at)).map(j => `${j.title}${j.text ? ': ' + j.text : ''}`);
    const scenes = uniq(L.filter(e => e.kind === 'scene' && /^(Cena|Apresentou): /.test(e.text) && !/^Cena: Anteriormente/.test(e.text)).map(e => e.text.replace(/^Cena: /, '').replace(/^Apresentou: /, 'Conheceram ')));
    const who = (e) => `${e.who || (e.uid === T.gm ? 'o mestre' : 'alguém')}${e.label && e.label !== e.roll?.expr ? ` (${e.label})` : ''}`;
    const crits = L.filter(e => e.kind === 'roll' && e.roll?.crit).map(who), fumbles = L.filter(e => e.kind === 'roll' && e.roll?.fumble).map(who);
    const downs = uniq(L.filter(e => e.down).map(e => e.down));
    const sec = (t, list) => (list.length ? `${t}\n${list.slice(0, 12).map(x => '• ' + x).join('\n')}` : null);
    const parts = [sec('Missões', quests), sec('Decisões', decisions), sec('Cenas', scenes), sec('Inimigos derrotados', downs),
      sec('Críticos', crits), sec('Falhas críticas', fumbles)].filter(Boolean);
    return parts.length ? parts.join('\n\n') : '';
  }
  function nextOf(c) {
    try { return nextRow(c); } catch { return null; } // sem a tabela de eventos (testes da mesa)
  }
  function nextRow(c) {
    const e = get('SELECT id, title, starts_at, guild_id FROM events WHERE channel_id=? AND cancelled_at IS NULL AND starts_at>? ORDER BY starts_at LIMIT 1', c, now() - 2 * 3600e3);
    return e ? { id: e.id, title: e.title, starts_at: e.starts_at, guild_id: e.guild_id, going: get('SELECT COUNT(*) n FROM event_rsvps WHERE event_id=?', e.id)?.n || 0 } : null;
  }

  // abre a mesa da sala: nova (quem abriu é o mestre) ou a guardada; o mestre que não está na chamada passa a vez
  function open(c, uid, members = []) {
    let T = load(c);
    if (!T) { T = fresh(uid); migrate(T); tables.set(c, T); log(T, uid, 'info', 'abriu a mesa e é o mestre'); }
    else if (!members.includes(T.gm)) { T.gm = uid; log(T, uid, 'info', 'abriu a mesa e assumiu como mestre'); }
    save(c, T); return T;
  }
  const canClose = (c, uid, members = []) => { const T = load(c); return !T || T.gm === uid || !members.includes(T.gm); };

  // ---------- operações ----------
  // devolve { ok } ou { error }; quem chama manda a visão nova para a sala
  function op(c, uid, d = {}, members = []) {
    const T = load(c); if (!T) return { error: 'A mesa não está aberta' };
    const gm = T.gm === uid, need = (cond, msg = 'Só o mestre pode fazer isso') => { if (!cond) throw new Error(msg); };
    const nm = (ch) => ch?.name || 'Personagem';
    const top = !posts; if (top) posts = []; // op dentro de op (momento decisivo pede teste): junta no de fora
    try {
      switch (String(d.op || '')) {
        case 'preset': { need(gm); // sistema pronto: atributos, rolagens, perícias e ações por turno (as fichas mudam junto)
          const P = SYSTEMS[d.id]; need(P, 'Sistema desconhecido');
          const keys = P.attrs.map(a => a[0]), was = { attrNames: T.attrNames, def: T.range?.def, sys: T.sys, range: { ...T.range } };
          T.sys = P.sys; T.preset = d.id; T.attrs = keys; T.attrNames = Object.fromEntries(P.attrs); T.range = { ...P.range };
          T.attrRoll = P.attrRoll; T.initRoll = P.initRoll; T.skills = structuredClone(P.skills); T.economy = [...P.economy]; T.trained = P.trained; T.setup = true;
          // nada se perde: atributo que sai ou não cabe na faixa nova e perícia treinada que o sistema não tem vão para
          // "Campos antigos" da ficha; o atributo guardado lá volta quando o sistema tem a mesma sigla
          for (const ch of T.chars) {
            const old = ch.attrs, ob = ch.abon || {}, fits = (o) => clampAttr(T, o.v) === o.v; ch.attrs = {}; ch.abon = {};
            // adef: atributos que entraram com o valor inicial do sistema por não ter nada guardado (não são do jogador)
            const adef = ch.adef ? new Set(ch.adef) : null; ch.adef = [];
            const chain = (k, o) => { for (let p; o && (p = oldTake(ch, 'a:' + k, (x) => fits(x) && x.c != null && x.c === o.v));) o = { ...p, b: p.b || o.b }; return o; };
            for (const k of keys) {
              if (old[k] != null) {
                // cortado pela faixa numa troca anterior e não mexido depois (D&D 15 → OP 5 → T20 5 → D&D; T20 0 → D&D 1 → T20): volta o de antes
                // cortado em cadeia (D&D 16 → T20 10 → OP 5 → D&D): o guardado também foi cortado de outro; volta o primeiro
                const o = chain(k, oldTake(ch, 'a:' + k, (x) => fits(x) && x.c != null && x.c === old[k]));
                if (o) { ch.attrs[k] = o.v; if (o.b || ob[k]) ch.abon[k] = o.b || ob[k]; continue; }
                const v = clampAttr(T, old[k]); if (v !== old[k]) oldPush(ch, 'a:' + k, attrLabel(was, k), old[k], 'all', ob[k], v);
                ch.attrs[k] = v; if (ob[k]) ch.abon[k] = ob[k]; continue;
              }
              // o guardado mais recente (o último valor da ficha; mexido à mão vence o original cortado), seguindo a cadeia de cortes
              const o = chain(k, oldTake(ch, 'a:' + k, fits, true)); if (o) { ch.attrs[k] = o.v; if (o.b) ch.abon[k] = o.b; continue; }
              // guardado que não cabe na faixa daqui (D&D 14 no T20): entra cortado e o original fica marcado para voltar depois
              const g = (ch.oldf || []).findLast(x => x.k === 'a:' + k && x.c == null);
              // corte não mexido que passou por um sistema sem o atributo (D&D CON 28 → T20 10 → OP → T20): volta o valor cortado
              // (o original segue guardado para voltar onde couber); se não couber aqui, corta de novo e guarda o do meio
              const cu = g ? null : (ch.oldf || []).findLast(x => x.k === 'a:' + k && x.c != null);
              if (g) { ch.attrs[k] = g.c = clampAttr(T, g.v); if (g.b) ch.abon[k] = g.b; }
              else if (cu) { const cv = clampAttr(T, cu.c); ch.attrs[k] = cv; if (cu.b) ch.abon[k] = cu.b; if (cv !== cu.c) oldPush(ch, 'a:' + k, attrLabel(was, k), cu.c, 'all', cu.b, cv); }
              else { ch.attrs[k] = P.range.def; ch.adef.push(k); }
            }
            for (const [k, v] of Object.entries(old)) {
              if (keys.includes(k)) continue;
              // corte não mexido de um original já guardado: o original fica lá (volta depois), sem repetir o valor cortado
              const cut = (ch.oldf || []).find(x => x.k === 'a:' + k && x.c != null && x.c === v);
              if (cut) { if (ob[k] && !cut.b) cut.b = ob[k]; continue; }
              // valor inicial que o sistema pôs e ninguém mexeu: nada a guardar. Valor do jogador ou trazido de outro sistema,
              // mesmo igual ao inicial (0 no 2d6), fica guardado e volta como numa troca direta. Ficha de antes do adef: regra antiga
              if (v === was.def && !ob[k] && (adef ? adef.has(k) : true)) continue;
              oldPush(ch, 'a:' + k, attrLabel(was, k), v, 'all', ob[k]);
            }
            // perícias treinadas: as guardadas que o sistema novo tem voltam a ser treinadas; as que ele não tem vão para lá
            for (const o of (ch.oldf || []).filter(x => x.k === 'p')) {
              const names = String(o.v).split(', '), back = names.filter(n => skillOf(T, n)); if (!back.length) continue;
              for (const n of back) if (!ch.prof.includes(n)) ch.prof.push(n);
              const rest = names.filter(n => !back.includes(n)); if (rest.length) o.v = rest.join(', '); else ch.oldf = ch.oldf.filter(x => x !== o);
            }
            const lost = ch.prof.filter(n => !skillOf(T, n)); if (lost.length) oldPush(ch, 'p', 'Perícias treinadas', lost.join(', '));
            ch.prof = ch.prof.filter(n => skillOf(T, n));
          }
          setFields(T, (P.fields || []).map(f => fieldClean(f)), false);
          log(T, uid, 'info', `escolheu o sistema ${P.label}`); break;
        }
        case 'setup.done': { need(gm); T.setup = true; break; }
        case 'fields': { need(gm); // campos do modelo de ficha: o mestre cria, edita, ordena e apaga (o valor segue pelo id; o apagado vai para "Campos antigos")
          const seen = new Set(), list = (Array.isArray(d.list) ? d.list : []).slice(0, LIMITS.fields).map(f => fieldClean(f, T.fields.some(o => o.id === String(f?.id ?? ''))))
            .filter(f => !seen.has(f.id) && seen.add(f.id));
          setFields(T, list, true); break;
        }
        case 'char.field': { // um campo do modelo direto da ficha (PE, Sanidade, PM…): mesmas regras do char.save
          const ch = charOf(T, String(d.id)); need(canChar(T, uid, ch), 'Essa ficha é de outro jogador');
          const f = T.fields.find(x => x.id === String(d.fid)); need(f && (gm || (f.edit !== 'gm' && f.vis !== 'gm')), 'Só o mestre muda esse campo');
          ch.fv ||= {}; ch.fv[f.id] = fval(f, d.v); break;
        }
        case 'char.oldf': { // apagar um campo antigo da ficha (o dono ou o mestre; o que é só do mestre, só ele)
          const ch = charOf(T, String(d.id)); need(canChar(T, uid, ch), 'Essa ficha é de outro jogador');
          const o = (ch.oldf || []).find(x => x.id === String(d.oid)); need(o && (gm || o.vis !== 'gm'), 'Esse campo não existe mais');
          ch.oldf = ch.oldf.filter(x => x !== o); break;
        }
        case 'attrs': { need(gm); // atributos da mesa: sigla, nome, ordem e faixa; renomear leva o valor junto nas fichas
          const list = (Array.isArray(d.list) ? d.list : []).slice(0, LIMITS.attrs).map(a => ({ k: clip(a?.k, 12).replace(/[\s{}@+-]/g, ''), name: clip(a?.name, 30), from: a?.from ? clip(a.from, 12) : null })).filter(a => a.k);
          need(new Set(list.map(a => a.k.toLowerCase())).size === list.length, 'Duas siglas iguais');
          const old = new Set(T.attrs);
          if (d.range) { const min = int(d.range.min, -999, 9999, T.range.min), max = int(d.range.max, min, 9999, T.range.max); T.range = { min, max, def: int(d.range.def, min, max, Math.max(min, Math.min(max, T.range.def))) }; }
          for (const ch of T.chars) {
            const a = {}, b = {};
            for (const x of list) { const src = x.from && old.has(x.from) ? x.from : x.k; a[x.k] = clampAttr(T, ch.attrs[src] ?? T.range.def); if (ch.attrs[src] != null && a[x.k] !== ch.attrs[src]) oldPush(ch, 'a:' + x.k, attrLabel(T, src), ch.attrs[src], 'all', 0, a[x.k]); if (ch.abon?.[src]) b[x.k] = ch.abon[src]; }
            for (const k of old) if (ch.attrs[k] != null && !(k in a) && !list.some(x => x.from === k)) oldPush(ch, 'a:' + k, attrLabel(T, k), ch.attrs[k], 'all', ch.abon?.[k]); // atributo apagado: o valor fica guardado
            for (const [k, v] of Object.entries(ch.attrs)) if (!old.has(k) && !(k in a)) a[k] = v; // atributo extra que o jogador criou na ficha fica
            ch.attrs = a; ch.abon = b;
          }
          for (const x of list) if (x.from && x.from !== x.k) for (const s of T.skills) if (s.attr === x.from) s.attr = x.k; // perícias seguem o atributo renomeado
          T.attrs = list.map(a => a.k); T.attrNames = Object.fromEntries(list.filter(a => a.name).map(a => [a.k, a.name])); T.setup = true;
          if (SYSTEMS[T.preset]?.attrs.map(a => a[0]).join() !== T.attrs.join()) T.preset = 'custom'; // mexeu nos atributos: vira sistema próprio
          break;
        }
        case 'links.set': { need(gm); // canais do servidor que a mesa usa (rolagens, cenas, personagens…)
          const g = get('SELECT guild_id FROM channels WHERE id=?', c)?.guild_id; need(g, 'Sala sem servidor');
          for (const k of LINK_KEYS) {
            if (!(k in (d.links || {}))) continue; const v = d.links[k];
            if (!v) { delete T.links[k]; continue; }
            const ch = get('SELECT id,type FROM channels WHERE id=? AND guild_id=?', String(v), g); need(ch && ![1, 2, 4, 11, 15].includes(ch.type) && (ch.type !== 17 || k === 'notas'), 'Esse canal não recebe postagens da mesa (fórum não serve; documento só para as anotações)');
            T.links[k] = ch.id;
          }
          break;
        }
        case 'scene.save': { need(gm); // cena preparada: personagem, lugar, situação… com imagem e texto
          const x = d.scene || {}, old = x.id ? T.scenes.find(s => s.id === String(x.id)) : null;
          if (!old) need(T.scenes.length < LIMITS.scenes, `No máximo ${LIMITS.scenes} cenas: apague as antigas`);
          const s = { id: old?.id || id(), at: old?.at || now(), img: imgUrl(x.img), title: clip(x.title, 80) || 'Cena', text: clip(x.text, 1200), kind: SCENE_KINDS.includes(x.kind) ? x.kind : 'outro', shown: old ? old.shown : false, posted: old?.posted || false };
          need(s.img || s.text, 'Ponha uma imagem ou um texto');
          if (old) Object.assign(old, s); else T.scenes.push(s);
          if (d.show) showScene(T, uid, s);
          break;
        }
        case 'scene.show': { need(gm); const s = T.scenes.find(x => x.id === String(d.id)); need(s, 'Cena não encontrada'); showScene(T, uid, s); break; }
        case 'scene.hide': { need(gm || T.scenes.find(s => s.id === T.scene)?.by === uid, 'Só o mestre tira a cena'); T.scene = null; break; }
        case 'scene.del': { need(gm); T.scenes = T.scenes.filter(s => s.id !== String(d.id)); if (!T.scenes.some(s => s.id === T.scene)) T.scene = null; break; }
        case 'char.present': { // apresentar o personagem: aparece na tela de todos e vai para o canal de personagens
          const ch = charOf(T, String(d.id)); need(canChar(T, uid, ch), 'Essa ficha é de outro jogador');
          const sub = [ch.race, ch.cls, ch.level ? `nível ${ch.level}` : ''].filter(Boolean).join(' · ');
          let s = T.scenes.find(x => x.char === ch.id);
          if (!s) { need(T.scenes.length < LIMITS.scenes, 'Cenas demais: o mestre precisa apagar as antigas'); s = { id: id(), at: now(), char: ch.id, kind: 'personagem', shown: false, posted: false }; T.scenes.push(s); }
          Object.assign(s, { img: ch.img, title: ch.name, text: [sub, ch.story].filter(Boolean).join('\n\n').slice(0, 1200), by: uid });
          showScene(T, uid, s, 'chars');
          break;
        }
        case 'roll': {
          rollFor(T, uid, { expr: d.expr, label: d.label, as: d.as, adv: d.adv, secret: d.secret, priv: d.priv });
          break;
        }
        case 'check': { // teste de perícia/atributo; com ask: resposta a um teste pedido pelo mestre
          let ask = null;
          if (d.ask) {
            ask = T.asks.find(a => a.id === String(d.ask)); need(ask && ask.open, 'Esse teste já foi encerrado');
            const { actor } = actorFor(T, uid, d.as); need(actor && ask.targets.includes(actor.id), 'Esse teste não foi pedido para essa ficha');
            need(!ask.res[actor.id], 'Essa ficha já fez esse teste');
            d = { ...d, key: ask.key, dc: ask.dc, hid: ask.dcHidden, ask: ask.id };
          }
          const { e, actor } = checkFor(T, uid, d);
          if (ask) ask.res[actor.id] = { total: e.roll.total, ok: e.check.ok, log: e.id };
          break;
        }
        case 'ask': { need(gm); // o mestre pede um teste a uma ficha ou ao grupo
          const key = clip(d.key, 30); need(skillOf(T, key) || T.attrs.some(a => a.toLowerCase() === key.toLowerCase()), 'Escolha uma perícia ou atributo da mesa');
          const targets = (Array.isArray(d.targets) && d.targets.length ? d.targets.map(String).filter(x => charOf(T, x)) : askTargets(T, members)).slice(0, LIMITS.chars);
          need(targets.length, 'Ninguém para fazer o teste: os jogadores precisam de ficha em uso');
          const a = { id: id(), at: now(), key: skillOf(T, key)?.name || key.toUpperCase(), dc: d.dc == null || d.dc === '' ? null : int(d.dc, 1, 99), dcHidden: !!d.dcHidden,
            label: clip(d.label, 80), pass: clip(d.pass, 300), fail: clip(d.fail, 300), targets, res: {}, open: true, ev: d.ev ? String(d.ev) : null };
          T.asks.push(a); if (T.asks.length > LIMITS.asks) T.asks.splice(0, T.asks.length - LIMITS.asks);
          log(T, uid, 'ask', `Teste de ${a.key}${a.dc != null && !a.dcHidden ? ` (CD ${a.dc})` : ''}${a.label ? `: ${a.label}` : ''} para ${targets.length > 1 ? 'o grupo' : nm(charOf(T, targets[0]))}`);
          break;
        }
        case 'ask.close': { need(gm); const a = T.asks.find(x => x.id === String(d.id)); need(a && a.open, 'Esse teste já foi encerrado');
          a.open = false; const res = Object.entries(a.res), oks = res.filter(([, r]) => r.ok).length;
          // em grupo, passa se pelo menos metade passou; a falha vira complicação (o texto do mestre), não um bloqueio
          const pass = a.dc == null ? null : res.length > 0 && oks * 2 >= res.length;
          const who = res.map(([cid, r]) => `${nm(charOf(T, cid))} ${r.total}${r.ok == null ? '' : r.ok ? ' ✓' : ' ✗'}`).join(', ') || 'ninguém rolou';
          const outcome = pass == null ? '' : pass ? (a.pass ? ` Sucesso: ${a.pass}` : ' Sucesso.') : (a.fail ? ` Falha: ${a.fail}` : ' Falha.');
          log(T, uid, 'ask', `${a.key}${a.dc != null ? ` CD ${a.dc}` : ''}: ${who}.${outcome}`);
          if (a.ev) { const ev = T.events.find(x => x.id === a.ev); if (ev) ev.checkRes = { pass, text: outcome.trim() }; }
          break;
        }
        case 'char.prof': { // perícia treinada (soma a proficiência) e bônus extra numa perícia
          const ch = charOf(T, String(d.id)); need(canChar(T, uid, ch), 'Essa ficha é de outro jogador');
          const sk = skillOf(T, d.skill); need(sk, 'Perícia não encontrada');
          if (d.on != null) ch.prof = d.on ? [...new Set([...ch.prof, sk.name])] : ch.prof.filter(x => x !== sk.name);
          if (d.bonus != null) { const b = int(d.bonus, -99, 99); if (b) ch.sbon[sk.name] = b; else delete ch.sbon[sk.name]; }
          break;
        }
        case 'insp': { need(gm); const ch = charOf(T, String(d.id)); need(ch, 'Ficha não encontrada'); // o mestre dá (ou tira) inspiração
          const before = ch.insp; ch.insp = int(ch.insp + int(d.delta, -10, 10), 0, T.insp.max);
          if (ch.insp > before) log(T, uid, 'insp', `${ch.name} ganhou inspiração (${ch.insp}/${T.insp.max})${d.why ? `: ${clip(d.why, 80)}` : ''}`);
          else if (ch.insp < before) log(T, uid, 'insp', `${ch.name} perdeu inspiração (${ch.insp}/${T.insp.max})`);
          else need(false, `${ch.name} já está no máximo (${T.insp.max})`);
          break;
        }
        case 'insp.use': { // gastar inspiração: vantagem na próxima rolagem de d20, ou rolar de novo a última
          const ch = charOf(T, String(d.id)); need(ch && ch.owner === uid, 'Só o dono da ficha gasta a inspiração'); need(ch.insp > 0, 'Sem inspiração');
          if (d.mode === 'adv') { need(T.insp.adv, 'Nesta mesa a inspiração não dá vantagem'); need(!ch.inspAdv, 'A vantagem já está guardada para a próxima rolagem'); ch.insp--; ch.inspAdv = true; log(T, uid, 'insp', `${ch.name} gastou inspiração: vantagem na próxima rolagem`); break; }
          need(T.insp.reroll, 'Nesta mesa a inspiração não rola de novo');
          const last = [...T.log].reverse().slice(0, 40).find(e => e.kind === 'roll' && e.char === ch.id && e.src && !e.redone); need(last, 'Nenhuma rolagem recente dessa ficha para rolar de novo');
          ch.insp--; last.redone = true;
          const s = last.src, { e } = rollFor(T, uid, { ...s, as: 'c:' + ch.id, label: `${s.label || last.roll.expr} (inspiração)`, adv: s.adv });
          const ask = s.check?.ask && T.asks.find(a => a.id === s.check.ask && a.open);
          if (ask && e.check) ask.res[ch.id] = { total: e.roll.total, ok: e.check.ok, log: e.id };
          break;
        }
        case 'eco': { const C = T.combat; need(C, 'Não há combate'); const e = C.order.find(x => x.id === String(d.id)); need(e, 'Não está no combate'); // ação, movimento, reação gastos no turno
          const t = e.kind === 'c' ? charOf(T, e.ref) : foeOf(T, e.ref); need(e.kind === 'c' ? canChar(T, uid, t) : gm, 'Só o dono da ficha ou o mestre');
          const n = clip(d.name, 20); need(T.economy.includes(n), 'Essa ação não existe nesta mesa');
          e.used ||= []; e.used = e.used.includes(n) ? e.used.filter(x => x !== n) : [...e.used, n];
          break;
        }
        case 'react.offer': { need(gm); // o mestre oferece uma reação: o jogador aceita ou recusa
          const r = T.reactions.find(x => x.name === clip(d.name, 40)); need(r, 'Reação não permitida nesta mesa');
          const ch = charOf(T, String(d.char)); need(ch, 'Ficha não encontrada');
          T.offers = T.offers.filter(o => o.char !== ch.id);
          T.offers.push({ id: id(), at: now(), char: ch.id, name: r.name, desc: r.desc, text: clip(d.text, 160) });
          break;
        }
        case 'react.answer': { const o = T.offers.find(x => x.id === String(d.id)); need(o, 'Essa reação já passou');
          const ch = charOf(T, o.char); need(ch && (ch.owner === uid || gm), 'Essa reação é de outro jogador');
          T.offers = T.offers.filter(x => x !== o);
          if (!d.accept) { log(T, uid, 'combat', `${ch.name} deixou passar: ${o.name}`); break; }
          const e = T.combat?.order.find(x => x.kind === 'c' && x.ref === ch.id), slot = T.economy.find(x => /rea[çc][ãa]o/i.test(x));
          if (e && slot) { e.used ||= []; need(!e.used.includes(slot), `${ch.name} já usou a reação nesta rodada`); e.used.push(slot); }
          log(T, uid, 'combat', `${ch.name} reagiu: ${o.name}${o.text ? ` (${o.text})` : ''}`);
          break;
        }
        case 'combat.move': { need(gm); const C = T.combat; need(C, 'Não há combate'); // ajustar a ordem na mão
          const i = C.order.findIndex(x => x.id === String(d.id)), j = i + (d.dir < 0 ? -1 : 1); need(i >= 0 && j >= 0 && j < C.order.length, 'Não dá para mover para lá');
          const cur = C.order[C.turn]?.id; [C.order[i], C.order[j]] = [C.order[j], C.order[i]]; C.turn = Math.max(0, C.order.findIndex(x => x.id === cur));
          break;
        }
        case 'foe.phase': { need(gm); const f = foeOf(T, String(d.id)); need(f, 'Inimigo não encontrado'); const i = int(d.idx, -1, f.phases.length - 1);
          if (i === f.phase) break; f.phase = i; phaseLog(T, uid, f); break; }
        case 'item.save': { // inventário: o dono ou o mestre (que pode entregar itens a qualquer ficha)
          const ch = charOf(T, String(d.char)); need(canChar(T, uid, ch), 'Essa ficha é de outro jogador');
          const x = d.item || {}, old = x.id ? ch.items.find(i => i.id === String(x.id)) : null;
          if (!old) need(ch.items.length < LIMITS.items, 'Inventário cheio');
          const it = { id: old?.id || id(), name: clip(x.name, 40) || 'Item', kind: ITEM_KINDS.includes(x.kind) ? x.kind : 'comum', qty: int(x.qty, 0, 9999, 1), desc: clip(x.desc, 500), props: clip(x.props, 120),
            eq: old ? old.eq : !!x.eq, cons: !!x.cons, heal: exprOk(x.heal) };
          if (old) Object.assign(old, it); else { ch.items.push(it); if (uid !== ch.owner) log(T, uid, 'item', `${ch.name} recebeu ${it.qty > 1 ? it.qty + '× ' : ''}${it.name}`); }
          break;
        }
        case 'item.del': case 'item.eq': case 'item.use': case 'item.give': {
          const ch = charOf(T, String(d.char)); need(canChar(T, uid, ch), 'Essa ficha é de outro jogador');
          const it = ch.items.find(i => i.id === String(d.id)); need(it, 'Item não encontrado');
          if (d.op === 'item.del') { ch.items = ch.items.filter(i => i !== it); break; }
          if (d.op === 'item.eq') { it.eq = !it.eq; log(T, uid, 'item', `${ch.name} ${it.eq ? 'equipou' : 'guardou'} ${it.name}`); break; }
          if (d.op === 'item.give') { const to = charOf(T, String(d.to)); need(to && to !== ch, 'Escolha outra ficha'); need(to.items.length < LIMITS.items, 'O inventário de destino está cheio');
            ch.items = ch.items.filter(i => i !== it); to.items.push({ ...it, eq: false }); log(T, uid, 'item', `${ch.name} entregou ${it.name} a ${to.name}`); break; }
          need(it.qty > 0, 'Acabou'); // usar: consumível gasta um; com cura, rola e cura
          let txt = `${ch.name} usou ${it.name}`;
          if (it.heal) { const r = roll(it.heal, { rnd }); const before = ch.hp.cur; ch.hp.cur = Math.min(ch.hp.max, Math.max(ch.hp.cur, 0) + r.total); txt += `: +${ch.hp.cur - before} de vida (${it.heal} = ${r.total})`; }
          if (it.cons) { it.qty--; if (!it.qty) ch.items = ch.items.filter(i => i !== it); }
          log(T, uid, 'item', txt); break;
        }
        case 'abil.save': { const ch = charOf(T, String(d.char)); need(canChar(T, uid, ch), 'Essa ficha é de outro jogador'); // habilidades e magias
          const x = d.abil || {}, old = x.id ? ch.abil.find(a => a.id === String(x.id)) : null;
          if (!old) need(ch.abil.length < LIMITS.abil, 'Habilidades demais');
          const a = { id: old?.id || id(), name: clip(x.name, 40) || 'Habilidade', kind: ABIL_KINDS.includes(x.kind) ? x.kind : 'habilidade', cost: int(x.cost, 0, 999), roll: exprOk(x.roll), desc: clip(x.desc, 800) };
          if (a.roll) parseRoll(a.roll, rollAttrs(T, ch));
          if (old) Object.assign(old, a); else ch.abil.push(a);
          break;
        }
        case 'abil.del': { const ch = charOf(T, String(d.char)); need(canChar(T, uid, ch), 'Essa ficha é de outro jogador'); ch.abil = ch.abil.filter(a => a.id !== String(d.id)); break; }
        case 'abil.use': { const ch = charOf(T, String(d.char)); need(canChar(T, uid, ch), 'Essa ficha é de outro jogador');
          const a = ch.abil.find(x => x.id === String(d.id)); need(a, 'Habilidade não encontrada');
          if (a.cost) { need(ch.res, `${ch.name} não tem recurso para gastar`); need(ch.res.cur >= a.cost, `${ch.res.name} insuficiente (${ch.res.cur}/${a.cost})`); ch.res.cur -= a.cost; }
          const cost = a.cost ? ` (−${a.cost} ${ch.res.name.toLowerCase()})` : '';
          if (a.roll) rollFor(T, uid, { expr: a.roll, as: 'c:' + ch.id, label: a.name + cost, adv: d.adv, priv: d.priv });
          else log(T, uid, 'abil', `${ch.name} usou ${a.name}${cost}`);
          break;
        }
        case 'ev.save': { need(gm); // momento decisivo: opções para votar (ou cada um responder) e, se quiser, um teste ligado
          const x = d.ev || {}, old = x.id ? T.events.find(e => e.id === String(x.id)) : null;
          const options = strList(x.options, 6, 80); need(options.length || x.check, 'Dê pelo menos uma opção ou um teste');
          if (x.check?.key) need(skillOf(T, x.check.key) || T.attrs.some(a => a.toLowerCase() === String(x.check.key).toLowerCase()), 'O teste precisa de uma perícia ou atributo da mesa');
          const ev = { id: old?.id || id(), at: old?.at || now(), title: clip(x.title, 80) || 'Momento decisivo', text: clip(x.text, 600), options, mode: x.mode === 'each' ? 'each' : 'vote',
            votes: old?.votes || {}, open: old ? old.open : true, result: old?.result || null, checkRes: old?.checkRes || null };
          if (old) Object.assign(old, ev); else {
            T.events.push(ev); if (T.events.length > LIMITS.events) T.events.splice(0, T.events.length - LIMITS.events);
            log(T, uid, 'event', `Momento decisivo: ${ev.title}`);
            if (x.check?.key) op(c, uid, { op: 'ask', key: x.check.key, dc: x.check.dc, dcHidden: x.check.dcHidden, pass: x.check.pass, fail: x.check.fail, label: ev.title, ev: ev.id }, members);
          }
          break;
        }
        case 'ev.vote': { const ev = T.events.find(e => e.id === String(d.id)); need(ev && ev.open, 'Esse momento já foi decidido'); need(members.includes(uid), 'Entre na chamada para votar');
          const o = int(d.opt, -1, ev.options.length - 1); if (o < 0) delete ev.votes[uid]; else ev.votes[uid] = o; break; }
        case 'ev.close': { need(gm); const ev = T.events.find(e => e.id === String(d.id)); need(ev && ev.open, 'Esse momento já foi decidido');
          const tally = ev.options.map((_, i) => Object.values(ev.votes).filter(v => v === i).length);
          const pick = d.opt != null && d.opt !== '' ? int(d.opt, 0, ev.options.length - 1) : (tally.length ? tally.indexOf(Math.max(...tally)) : -1);
          ev.open = false; ev.result = { opt: pick, text: clip(d.text, 400), tally };
          const choice = pick >= 0 ? ev.options[pick] : null;
          const txt = [choice && `Decisão: ${choice}.`, ev.checkRes?.text, ev.result.text && `Consequência: ${ev.result.text}`].filter(Boolean).join(' ');
          log(T, uid, 'event', `${ev.title}: ${txt || 'encerrado'}`);
          T.journal.push({ id: id(), at: now(), by: uid, kind: 'decisao', title: ev.title, text: txt, status: null, priv: false });
          break;
        }
        case 'ev.del': { need(gm); T.events = T.events.filter(e => e.id !== String(d.id)); break; }
        case 'jr.save': { // diário: missões e eventos são do mestre; pistas, NPCs, locais e notas, de todos
          const x = d.entry || {}, old = x.id ? T.journal.find(j => j.id === String(x.id)) : null;
          const kind = JR_KINDS.includes(x.kind) ? x.kind : 'nota';
          need(gm || (JR_PLAYER.includes(kind) && (!old || old.by === uid)), 'Só o mestre escreve isso no diário');
          if (!old) need(T.journal.length < LIMITS.journal, 'Diário cheio: apague entradas antigas');
          const j = { id: old?.id || id(), at: old?.at || now(), by: old?.by || uid, kind, title: clip(x.title, 80) || 'Sem título', text: clip(x.text, 2000),
            status: kind === 'missao' ? (x.status === 'concluida' ? 'concluida' : x.status === 'falhou' ? 'falhou' : 'ativa') : null, priv: gm && !!x.priv };
          if (old) { const done = old.status !== j.status && j.status !== 'ativa'; Object.assign(old, j); if (done && !j.priv) log(T, uid, 'journal', `Missão ${j.status === 'concluida' ? 'concluída' : 'fracassada'}: ${j.title}`); }
          else { T.journal.push(j); if (!j.priv && (kind === 'missao' || kind === 'evento' || d.announce)) log(T, uid, 'journal', `${kind === 'missao' ? 'Nova missão' : 'No diário'}: ${j.title}`); }
          break;
        }
        case 'jr.del': { const j = T.journal.find(x => x.id === String(d.id)); need(j && (gm || j.by === uid), 'Só o mestre ou quem escreveu apaga'); T.journal = T.journal.filter(x => x !== j); break; }
        case 'rest': { need(gm); // descanso: recupera vida e recurso conforme as regras da mesa; o longo tira as condições
          const k = d.kind === 'long' ? 'long' : 'short', R = T.rest[k], out = [];
          for (const ch of T.chars) {
            const rec = (p, lv) => { if (!p || !REST_LV[lv]) return 0; const b = p.cur; p.cur = Math.min(p.max, Math.max(p.cur, 0) + Math.ceil(p.max * REST_LV[lv])); return p.cur - b; };
            const hp = rec(ch.hp, R.hp), rs = rec(ch.res, R.res);
            if (k === 'long') ch.conds = [];
            if (hp || rs) out.push(`${ch.name}${hp ? ` +${hp} vida` : ''}${rs ? ` +${rs} ${ch.res.name.toLowerCase()}` : ''}`);
          }
          if (T.combat) T.combat = null;
          log(T, uid, 'rest', `Descanso ${k === 'long' ? 'longo' : 'curto'}${out.length ? ': ' + out.join(', ') : ''}`);
          break;
        }
        case 'char.save': { // cria ou edita uma ficha
          const x = d.char || {}, old = x.id ? charOf(T, String(x.id)) : null;
          if (old) need(canChar(T, uid, old), 'Essa ficha é de outro jogador');
          else need(T.chars.length < LIMITS.chars, `A mesa já tem ${LIMITS.chars} personagens`);
          const owner = gm && x.owner ? clip(x.owner, 40) : (old?.owner || uid);
          const attrs = {};
          const dnd = T.sys === 'dnd5e', abon = {};
          for (const [k, v] of Object.entries(x.attrs || {}).slice(0, LIMITS.attrs)) { const kk = clip(k, 12); if (kk) attrs[kk] = T.attrs.includes(kk) ? clampAttr(T, v) : dnd ? int(v, 1, 30, 10) : int(v, -999, 9999); }
          for (const [k, v] of Object.entries(x.abon || {})) if (k in attrs && int(v, -10, 10)) abon[k] = int(v, -10, 10);
          // campos do modelo: só muda o que a pessoa pode editar (e ver); o resto fica como estava (ou o valor inicial)
          const fv = { ...(old?.fv || {}) }, xf = x.fv && typeof x.fv === 'object' ? x.fv : {};
          for (const f of T.fields) {
            if ((gm || (f.edit !== 'gm' && f.vis !== 'gm')) && Object.hasOwn(xf, f.id)) fv[f.id] = fval(f, xf[f.id]);
            else if (!(f.id in fv)) fv[f.id] = fdef(f);
          }
          for (const k of Object.keys(fv)) if (!T.fields.some(f => f.id === k)) delete fv[k];
          // atributo mexido à mão: o original guardado deixa de voltar sozinho (fica em "Campos antigos")
          if (old) for (const o of old.oldf || []) if (o.c != null && o.k.startsWith('a:') && attrs[o.k.slice(2)] !== old.attrs[o.k.slice(2)]) delete o.c;
          const ch = { id: old?.id || id(), owner, name: clip(x.name, 40) || 'Sem nome', fv, oldf: old?.oldf || [], img: imgUrl(x.img), cls: clip(x.cls, 40), race: clip(x.race, 30), level: int(x.level, 0, 999, 1),
            story: clip(x.story, 3000), pnotes: clip(x.pnotes, 3000), prof: old?.prof || strList(x.prof, LIMITS.skills, 30), sbon: old?.sbon || {}, items: old?.items || [], abil: old?.abil || [], insp: old?.insp || 0,
            hp: pool(x.hp, old?.hp), res: x.res && clip(x.res.name, 20) ? { name: clip(x.res.name, 20), ...pool(x.res, old?.res) } : null,
            attrs, abon, tags: strList(x.tags, LIMITS.tags, 24), skills: clip(x.skills, 2000), notes: clip(x.notes, 2000), conds: old ? old.conds : [] };
          // ficha nova: os atributos são do jogador (adef vazio), mesmo iguais ao valor inicial do sistema
          if (old) Object.assign(old, ch); else { ch.adef = []; T.chars.push(ch); if (!T.active[owner]) T.active[owner] = ch.id; log(T, uid, 'info', `criou a ficha de ${ch.name}`); }
          break;
        }
        case 'char.del': { const ch = charOf(T, String(d.id)); need(canChar(T, uid, ch), 'Essa ficha é de outro jogador');
          T.chars = T.chars.filter(x => x !== ch); for (const k in T.active) if (T.active[k] === ch.id) delete T.active[k];
          if (T.combat) dropFromCombat(T, 'c', ch.id); log(T, uid, 'info', `apagou a ficha de ${ch.name}`); break; }
        case 'char.active': { const ch = charOf(T, String(d.id)); need(ch && ch.owner === uid, 'Escolha uma ficha sua'); T.active[uid] = ch.id; break; }
        case 'char.hp': case 'foe.hp': { // dano (delta < 0), cura (delta > 0) ou valor exato (set); res = mana/energia da ficha
          const isFoe = d.op === 'foe.hp', t = isFoe ? foeOf(T, String(d.id)) : charOf(T, String(d.id));
          need(t && (isFoe ? gm : canChar(T, uid, t)), isFoe ? undefined : 'Essa ficha é de outro jogador');
          const p = !isFoe && d.res ? t.res : t.hp; need(p, 'Essa ficha não tem esse recurso');
          const before = p.cur; p.cur = d.set != null ? int(d.set, -1e6, p.max) : int(p.cur + int(d.delta, -1e6, 1e6), -1e6, p.max);
          const diff = p.cur - before; if (!diff) break;
          const what = !isFoe && d.res ? t.res.name : 'vida', verb = diff < 0 ? (d.res ? 'gastou' : 'sofreu') : 'recuperou';
          const txt = `${nm(t)} ${verb} ${Math.abs(diff)} de ${what}`;
          if (!isFoe) log(T, uid, 'hp', `${txt} (${p.cur}/${p.max})`);
          else if (!t.shown) log(T, uid, 'hp', `${txt} (${p.cur}/${p.max})`, { gm: true });
          else { // a frase pública segue o modo de vida do inimigo
            const pub = t.mode === 'show' ? `${txt} (${p.cur}/${p.max})` : t.mode === 'hidden' ? (diff < 0 ? `${txt}` : `${nm(t)} se recuperou`) : `${nm(t)} está ${narr(p.cur, p.max).toLowerCase()}`;
            log(T, uid, 'hp', `${txt} (${p.cur}/${p.max})`, { pub, ...(before > 0 && p.cur <= 0 ? { down: t.name } : {}) }); // down: derrotado (vai para o "Anteriormente…")
          }
          if (isFoe && t.phases?.length) { // chefe com fases: a vida cruzou o limite de uma fase nova
            const pc = t.hp.max > 0 ? t.hp.cur / t.hp.max * 100 : 0; let i = -1; t.phases.forEach((ph, k) => { if (pc <= ph.at) i = k; });
            if (i > t.phase) { t.phase = i; phaseLog(T, uid, t); }
          }
          break;
        }
        case 'tags': { const ch = charOf(T, String(d.id)); need(canChar(T, uid, ch), 'Essa ficha é de outro jogador'); ch.tags = strList(d.tags, LIMITS.tags, 24); break; }
        case 'cond.add': case 'cond.del': { // condições de combate em fichas (dono ou mestre) e inimigos (mestre)
          const ch = d.kind === 'f' ? foeOf(T, String(d.id)) : charOf(T, String(d.id));
          need(ch && (d.kind === 'f' ? gm : canChar(T, uid, ch)), d.kind === 'f' ? undefined : 'Essa ficha é de outro jogador');
          const name = clip(d.name, 30); need(name, 'Dê um nome para a condição');
          ch.conds = (ch.conds || []).filter(x => x.name.toLowerCase() !== name.toLowerCase());
          if (d.op === 'cond.add') { need(ch.conds.length < LIMITS.conds, 'Condições demais'); ch.conds.push(...conds([{ name, turns: d.turns }])); }
          const pub = d.kind !== 'f' || ch.shown;
          const cd = condDef(T, name), fxTxt = d.op === 'cond.add' && cd?.desc ? ` — ${cd.desc}` : ''; // o efeito vai junto no histórico: ninguém descobre só ao rolar
          log(T, uid, 'cond', `${nm(ch)} ${d.op === 'cond.add' ? 'ficou' : 'não está mais'} ${name.toLowerCase()}${d.op === 'cond.add' && d.turns ? ` (${int(d.turns, 0, 99)} turnos)` : ''}${fxTxt}`, pub ? { cond: name, good: cd?.good ?? null } : { gm: true });
          break;
        }
        case 'foe.save': { need(gm);
          const x = d.foe || {}, old = x.id ? foeOf(T, String(x.id)) : null;
          if (!old) need(T.foes.length < LIMITS.foes, `No máximo ${LIMITS.foes} inimigos`);
          const phases = (Array.isArray(x.phases) ? x.phases : []).slice(0, 6).map(p => ({ name: clip(p?.name, 40), at: int(p?.at, 1, 100, 50), note: clip(p?.note, 300) })).filter(p => p.name).sort((a, b) => b.at - a.at);
          const f = { id: old?.id || id(), name: clip(x.name, 40) || 'Inimigo', img: imgUrl(x.img), boss: !!x.boss, mode: HP_MODES.includes(x.mode) ? x.mode : 'show',
            kind: clip(x.kind, 40), desc: clip(x.desc, 600), phases, phase: old && old.phases.length === phases.length ? old.phase : -1,
            hp: pool(x.hp, old?.hp), attacks: clip(x.attacks, 2000), abilities: clip(x.abilities, 2000), resist: clip(x.resist, 300), weak: clip(x.weak, 300),
            notes: clip(x.notes, 2000), ini: int(x.ini, -20, 30), conds: old ? old.conds : [], shown: old ? old.shown : !!x.shown };
          if (old) Object.assign(old, f); else { T.foes.push(f); log(T, uid, 'info', `preparou ${f.boss ? 'o chefe' : 'o inimigo'} ${f.name}`, { gm: true }); }
          break;
        }
        case 'foe.dup': { need(gm); const f = foeOf(T, String(d.id)); need(f && T.foes.length < LIMITS.foes, 'No máximo ' + LIMITS.foes + ' inimigos');
          const base = f.name.replace(/\s+\d+$/, ''), n = T.foes.filter(x => x.name.replace(/\s+\d+$/, '') === base).length + 1;
          T.foes.push({ ...structuredClone(f), id: id(), name: `${base} ${n}`.slice(0, 40), hp: { ...f.hp, cur: f.hp.max }, conds: [], shown: false }); break; }
        case 'foe.del': { need(gm); const f = foeOf(T, String(d.id)); if (!f) break; T.foes = T.foes.filter(x => x !== f); if (T.combat) dropFromCombat(T, 'f', f.id); break; }
        case 'foe.show': { need(gm); const f = foeOf(T, String(d.id)); need(f, 'Inimigo não encontrado'); f.shown = !!d.on;
          if (f.shown) log(T, uid, 'scene', `${f.boss ? 'O chefe ' : ''}${f.name} entrou em cena`); break; }
        case 'gm.set': { // passar o mestre (o mestre) ou assumir (quando o mestre não está na chamada)
          const to = clip(d.uid || uid, 40);
          need(gm || (to === uid && !members.includes(T.gm)), 'Só o mestre passa o posto (ou assuma quando ele não estiver na chamada)');
          need(members.includes(to), 'Essa pessoa não está na chamada'); if (to === T.gm) break;
          T.gm = to; log(T, uid, 'info', to === uid ? 'assumiu como mestre' : 'passou o posto de mestre', { to }); break;
        }
        case 'cfg': { need(gm);
          if (d.name != null) T.name = clip(d.name, 40) || 'Mesa de RPG';
          if (d.attrs) T.attrs = strList(d.attrs, LIMITS.attrs, 12);
          if (d.sys === 'dnd5e' || d.sys === 'livre') T.sys = d.sys;
          if (Array.isArray(d.conds)) T.conds = d.conds.slice(0, 30).map(condClean).filter(x => x.name);
          if (d.trained != null) T.trained = int(d.trained, 0, 99);
          if (Array.isArray(d.skills)) T.skills = d.skills.slice(0, LIMITS.skills).map(s => ({ name: clip(s?.name, 30), attr: clip(s?.attr, 12) })).filter(s => s.name && s.attr);
          if (Array.isArray(d.economy)) T.economy = strList(d.economy, 8, 20);
          if (Array.isArray(d.reactions)) T.reactions = d.reactions.slice(0, 12).map(r => ({ name: clip(r?.name, 40), desc: clip(r?.desc, 200) })).filter(r => r.name);
          if (d.insp) T.insp = { max: int(d.insp.max, 1, 10, 4), reroll: !!d.insp.reroll, adv: !!d.insp.adv };
          if (d.rest) for (const k of ['short', 'long']) for (const p of ['hp', 'res']) if (d.rest[k]?.[p] in REST_LV) T.rest[k][p] = d.rest[k][p];
          if (d.nat != null) T.nat = !!d.nat;
          if (d.attrRoll != null) { const e = clip(d.attrRoll, 60) || '1d20+{m}'; roll(e.replace(/\{[vm]\}/g, '1'), { rnd: () => 0 }); T.attrRoll = e; }
          if (d.initRoll != null) { const e = clip(d.initRoll, 60) || '1d20'; roll(e.replace(/@[\p{L}\d_]+/gu, '0'), { rnd: () => 0 }); T.initRoll = e; }
          break;
        }
        case 'combat.start': { need(gm); // entra quem tem ficha ativa na chamada e os inimigos em cena
          const order = [];
          for (const u of members) { const ch = charOf(T, T.active[u]); if (ch) order.push({ id: id(), kind: 'c', ref: ch.id, init: null }); }
          for (const f of T.foes) if (f.shown && f.hp.cur > 0) order.push({ id: id(), kind: 'f', ref: f.id, init: null });
          need(order.length, 'Ninguém para o combate: crie fichas ou ponha inimigos em cena');
          T.combat = { round: 1, turn: 0, order }; for (const e of order) rollInit(T, e); sortCombat(T); T.combat.turn = 0; // todo mundo entra com a iniciativa rolada
          log(T, uid, 'combat', 'Combate começou'); break;
        }
        case 'combat.add': { need(gm); need(T.combat, 'Comece um combate primeiro'); const kind = d.kind === 'f' ? 'f' : 'c', ref = String(d.ref);
          need(kind === 'f' ? foeOf(T, ref) : charOf(T, ref), 'Não encontrado');
          if (!T.combat.order.some(e => e.kind === kind && e.ref === ref)) { const e = { id: id(), kind, ref, init: null }; T.combat.order.push(e); rollInit(T, e); sortCombat(T); } break; }
        case 'combat.remove': { need(gm); need(T.combat); const e = T.combat.order.find(x => x.id === String(d.id)); if (e) dropFromCombat(T, e.kind, e.ref); break; }
        case 'combat.init': { // valor exato ou rolagem da iniciativa (expr da mesa, @atributo da ficha); all: o mestre rola para quem falta
          need(T.combat, 'Não há combate');
          const list = d.all ? (need(gm), T.combat.order.filter(e => e.init == null)) : [T.combat.order.find(x => x.id === String(d.id))];
          for (const e of list) {
            if (!e) continue; const ch = e.kind === 'c' ? charOf(T, e.ref) : foeOf(T, e.ref);
            need(e.kind === 'c' ? canChar(T, uid, ch) : gm, 'Só o dono da ficha ou o mestre');
            if (d.set != null) e.init = int(d.set, -999, 9999);
            else {
              const r = rollInit(T, e);
              if (!d.all && r) log(T, uid, 'roll', 'Iniciativa', { roll: r, label: 'Iniciativa', who: ch.name, ...(e.kind === 'f' && !ch.shown ? { gm: true } : {}) });
            }
          }
          sortCombat(T); break;
        }
        case 'combat.next': case 'combat.prev': { need(gm); const C = T.combat; need(C && C.order.length, 'Não há combate');
          if (d.op === 'combat.next') { // pula inimigo derrotado (ficha a 0 ainda joga: testes contra a morte)
            for (let i = 0; i < C.order.length; i++) {
              C.turn++; if (C.turn >= C.order.length) { C.turn = 0; C.round++; log(T, uid, 'combat', `Rodada ${C.round}`); }
              const e = C.order[C.turn], f = e.kind === 'f' && foeOf(T, e.ref); if (!f || f.hp.cur > 0) break;
            }
            tickConds(T, C.order[C.turn], uid);
          }
          else { C.turn--; if (C.turn < 0) { if (C.round > 1) { C.round--; C.turn = C.order.length - 1; } else C.turn = 0; } }
          break;
        }
        case 'combat.end': { need(gm); if (!T.combat) break; T.combat = null; T.offers = []; log(T, uid, 'combat', 'Combate encerrado'); break; }
        case 'log.clear': { need(gm); T.log = []; log(T, uid, 'info', 'limpou o histórico'); break; }
        case 'recap.draft': { need(gm); // monta o rascunho do "Anteriormente…" (só o mestre vê até mostrar)
          const w = recapWindow(T, c); T.recapDraft = { text: recapDraft(T, w.from, w.to), from: w.from, to: w.to, night: !!w.night, at: now() }; break; }
        case 'recap.cancel': { need(gm); T.recapDraft = null; break; }
        case 'recap.show': { need(gm); // o mestre revisou: vira cena na tela de todos (e vai para o canal de cenas, se ligado)
          const text = clip(d.text, 1200); need(text, 'Escreva o "Anteriormente…" antes de mostrar');
          T.scenes = T.scenes.filter(x => x.kind !== 'anteriormente'); // um só guardado: o anterior sai (o novo entra na tela)
          need(T.scenes.length < LIMITS.scenes, `No máximo ${LIMITS.scenes} cenas: apague as antigas`);
          const sc = { id: id(), at: now(), img: '', title: 'Anteriormente…', text, kind: 'anteriormente', shown: false, posted: false };
          T.scenes.push(sc); showScene(T, uid, sc); T.recapDraft = null; T.recapAt = now(); break; }
        default: return { error: 'Operação desconhecida' };
      }
    } catch (e) { if (top) posts = null; return { error: e.message || 'Não deu certo' }; }
    save(c, T); const out = top ? posts : []; if (top) posts = null; return { ok: true, posts: out };
  }
  const clampAttr = (T, v) => (T.sys === 'dnd5e' ? int(v, 1, 30, 10) : int(v, T.range?.min ?? -999, T.range?.max ?? 9999, T.range?.def ?? 0));
  // cena na tela de todos; a primeira vez que aparece também vai para o canal ligado (cenas ou personagens)
  function showScene(T, uid, s, key = 'cenas') {
    T.scene = s.id; s.shown = true; s.by ||= uid;
    log(T, uid, 'scene', `${s.kind === 'personagem' ? 'Apresentou' : 'Cena'}: ${s.title}`);
    if (!s.posted && T.links[key]) { s.posted = true; post(T, key, uid, `${s.kind === 'personagem' ? '🧙' : '🖼️'} **${s.title}**${s.text ? '\n' + s.text : ''}`, s.img); }
  }
  function dropFromCombat(T, kind, ref) {
    const C = T.combat, i = C.order.findIndex(e => e.kind === kind && e.ref === ref); if (i < 0) return;
    C.order.splice(i, 1); if (i < C.turn || C.turn >= C.order.length) C.turn = Math.max(0, Math.min(C.turn - (i < C.turn ? 1 : 0), C.order.length - 1));
  }
  // maior iniciativa primeiro; quem está jogando agora continua sendo a vez
  function sortCombat(T) {
    const C = T.combat, cur = C.order[C.turn]?.id;
    C.order.sort((a, b) => (b.init ?? -1e9) - (a.init ?? -1e9));
    C.turn = Math.max(0, C.order.findIndex(e => e.id === cur));
  }
  // no começo do turno de alguém, as condições com duração perdem um turno (e somem no zero)
  function phaseLog(T, uid, f) {
    const ph = f.phases[f.phase]; if (!ph) { log(T, uid, 'scene', `${f.name} voltou ao normal`, f.shown ? {} : { gm: true }); return; }
    log(T, uid, 'scene', `${f.name} entrou na fase “${ph.name}”`, f.shown ? {} : { gm: true });
    if (ph.note) log(T, uid, 'scene', `${f.name}, fase “${ph.name}”: ${ph.note}`, { gm: true }); // o que muda é só do mestre
  }
  // começo do turno de alguém: ações do turno voltam, dano das condições (queimando, sangrando) e a duração anda
  function tickConds(T, e, uid) {
    if (!e) return; e.used = []; const t = e.kind === 'c' ? charOf(T, e.ref) : foeOf(T, e.ref); if (!t?.conds?.length) return;
    const hide = e.kind === 'f' && !t.shown;
    const showHp = e.kind === 'c' || t.mode === 'show';
    for (const x of t.conds) { const d = condDef(T, x.name); if (!d) continue;
      if (d.tick) { const r = roll(d.tick, { rnd }); t.hp.cur = Math.max(-1e6, t.hp.cur - r.total);
        log(T, uid, 'hp', `${t.name} sofreu ${r.total} (${d.name.toLowerCase()})${showHp ? ` (${t.hp.cur}/${t.hp.max})` : ''}`, hide ? { gm: true } : {}); }
      if (d.heal) { const r = roll(d.heal, { rnd }), b = t.hp.cur; t.hp.cur = Math.min(t.hp.max, Math.max(t.hp.cur, 0) + r.total);
        if (t.hp.cur !== b) log(T, uid, 'hp', `${t.name} recuperou ${t.hp.cur - b} (${d.name.toLowerCase()})${showHp ? ` (${t.hp.cur}/${t.hp.max})` : ''}`, hide ? { gm: true } : {}); }
    }
    const skip = t.conds.map(x => condDef(T, x.name)).find(d => d?.skip);
    if (skip) log(T, uid, 'combat', `${t.name} está ${skip.name.toLowerCase()}: perde a vez`, hide ? { gm: true } : {});
    for (const x of t.conds) if (x.turns != null) x.turns--;
    const gone = t.conds.filter(x => x.turns != null && x.turns <= 0); t.conds = t.conds.filter(x => !gone.includes(x));
    for (const x of gone) log(T, uid, 'cond', `${t.name} não está mais ${x.name.toLowerCase()}`, e.kind === 'f' && !t.shown ? { gm: true } : {});
  }
  return { open, view, op, canClose, flush, has: (c) => !!load(c), DEF_SKILLS };
}
