// Configurações do servidor (visão geral, canais, emojis, sons, convites, acesso, cargos e membros), separadas de
// public/settings.js, que abre estas páginas (openSettings).
import { CH_ALL, CH_LABELS, CH_VIEW, PERM, PERM_LABELS, S, can, channelById, confirmBox, guild, loadMembers, modal, nameOf, outranks, perms, promptBox, roleBelow, toast, tryApi, user } from './state.js';
import { INV_DEFAULT, invDesc, invGone, invPickers } from './invopts.js';
import { addSound, editSound, playLocal, soundVol } from './soundboard.js';
import { avatar, debounce, h, icon, publicOrigin, soundEmoji, whenGone } from './util.js';
import { banDialog, removeTimeout, timedOutUntil, timeoutDialog } from './mod.js';
import { row, section, toggle } from './ui.js';
import { card, hint, note, swatches, uploadImage } from './settings.js';


// ============================ Servidor ============================
// canal das platinas (I12): "Fulano platinou X" vira mensagem de sistema no canal escolhido
function achChannelCard(gid) {
  const g = guild(gid), texts = g.channels.filter(c => c.type === 0);
  const sel = h('select', { 'aria-label': 'Canal das platinas', onchange: async (e) => { if (await tryApi('PUT', `/guilds/${gid}/ach-channel`, { channel_id: e.target.value || null })) toast(e.target.value ? 'As platinas vão aparecer nesse canal' : 'Sem canal de platinas'); } },
    h('option', { value: '' }, 'Nenhum'), texts.map(c => h('option', { value: c.id }, '#' + c.name)));
  tryApi('GET', `/guilds/${gid}/ach-channel`).then(r => { if (r?.channel_id) sel.value = r.channel_id; });
  return card(row('Canal das platinas', 'Quando alguém do servidor fecha um jogo 100% na Steam, aparece "Fulano platinou …" neste canal. Só conta o que for desbloqueado depois de vincular a Steam, e quem esconde os jogos dos servidores não aparece.', sel));
}
export function overviewPage(gid) {
  const g = guild(gid), canEdit = can(gid, PERM.MANAGE_GUILD);
  let icn = g.icon, ban = g.banner, accent = g.accent || '#5865f2';
  const name = h('input', { value: g.name, maxLength: 100, disabled: !canEdit }), desc = h('textarea', { value: g.description || '', rows: 3, maxLength: 300, disabled: !canEdit, placeholder: 'Do que se trata este servidor?' });
  const iconEl = h('div.rail-item', { style: { width: '88px', height: '88px', borderRadius: '50%', fontSize: '30px', cursor: canEdit ? 'pointer' : 'default' } }), bannerEl = h('div.srv-banner');
  const draw = () => { iconEl.replaceChildren(icn ? h('img', { src: icn }) : g.name.split(/\s+/).map(w => w[0]).join('').slice(0, 3)); bannerEl.style.backgroundImage = ban ? `url("${String(ban).replace(/["\\\n]/g, encodeURIComponent)}")` : ''; bannerEl.style.backgroundColor = accent; };
  iconEl.onclick = async () => { if (!canEdit) return; const u = await uploadImage(); if (u) { icn = u.url; draw(); } };
  draw();
  let members = [...g.members.keys()].filter(id => id !== S.me.id);
  if (g.partial) loadMembers(gid).then(() => { members = [...g.members.keys()].filter(id => id !== S.me.id); }).catch(() => { }); // servidor grande: a lista inteira
  return h('div', h('h2', 'Visão geral do servidor'), h('div.card2', { style: { padding: 0, overflow: 'hidden' } }, bannerEl, h('div', { style: { padding: '0 16px 16px', display: 'flex', gap: '16px', alignItems: 'flex-end', marginTop: '-44px', flexWrap: 'wrap' } }, iconEl,
    canEdit && h('div.btns', h('button.btn', { onclick: async () => { const u = await uploadImage(); if (u) { ban = u.url; draw(); } } }, 'Banner'), h('button.btn.grey', { onclick: () => { ban = null; draw(); } }, 'Remover banner'), h('button.btn.grey', { onclick: () => { icn = null; draw(); } }, 'Remover ícone')))),
  card(h('label.f', 'Nome do servidor', name), h('label.f', 'Descrição', desc), h('label.f', 'Cor de destaque'), swatches(accent, (c) => { accent = c; draw(); })),
  canEdit && h('button.btn', { onclick: async () => { if (await tryApi('PATCH', `/guilds/${gid}`, { name: name.value, icon: icn || '', banner: ban || '', description: desc.value, accent })) toast('Servidor salvo!'); } }, 'Salvar alterações'),
  canEdit && achChannelCard(gid),
  canEdit && card(row('Rivalidades', 'Ligado (o padrão), as partidas marcadas no Times e fila viram "Rivalidades" (quem mais ganhou de quem, melhores duplas, sequências) e "Partidas da noite". Desligue se estiver gerando provocação demais.',
    toggle(g.rivalries !== 0, async (v) => { if (await tryApi('PATCH', `/guilds/${gid}`, { rivalries: v })) { g.rivalries = v ? 1 : 0; toast(v ? 'Rivalidades ligadas' : 'Rivalidades desligadas'); } }))),
  g.owner_id === S.me.id && [section('Zona de perigo'), card(
    row('Transferir propriedade', 'Escolha outro membro como dono.', h('button.btn.grey', { onclick: async () => { if (!members.length) return toast('Não há outros membros', true); const sel = h('select', ...members.map(id => h('option', { value: id }, nameOf(id, gid)))); modal('Transferir propriedade', 'O novo dono terá controle total.', h('label.f', 'Novo dono', sel), [{ label: 'Cancelar', cls: 'link' }, { label: 'Transferir', cls: 'red', fn: async () => { if (!(await tryApi('PATCH', `/guilds/${gid}`, { owner_id: sel.value }))) return false; toast('Propriedade transferida'); } }]); } }, 'Transferir')),
    row('Excluir servidor', 'Apaga canais e mensagens para sempre.', h('button.btn.red', { onclick: async () => { if (await confirmBox(`Excluir ${g.name}`, 'Permanente: apaga canais e mensagens.', 'Excluir servidor')) { await tryApi('DELETE', `/guilds/${gid}`); document.getElementById('settings')?.remove(); } } }, 'Excluir')))]);
}
export function channelsPage(gid) {
  const g = guild(gid), box = h('div'), canEdit = can(gid, PERM.MANAGE_CHANNELS);
  const draw = () => {
    const cats = g.channels.filter(c => c.type === 4), kids = (pid) => g.channels.filter(c => c.type !== 4 && (c.parent_id || null) === pid);
    const move = async (c, siblings, dir) => { const i = siblings.indexOf(c), j = i + dir; if (j < 0 || j >= siblings.length) return; const o = siblings[j]; const [a, b] = [c.position, o.position]; await tryApi('PATCH', `/channels/${c.id}`, { position: b === a ? b + dir : b }); await tryApi('PATCH', `/channels/${o.id}`, { position: a }); setTimeout(draw, 250); };
    const line = (c, siblings) => h('div.chrow', h('span.ico', icon(c.type === 2 ? 'voice' : c.type === 4 ? 'caret' : c.type === 15 ? 'forumfill' : 'hash', 16)), h('span.cn', c.name),
      canEdit && h('div.btns', h('button.ibtn', { title: 'Subir', onclick: () => move(c, siblings, -1) }, '▲'), h('button.ibtn', { title: 'Descer', onclick: () => move(c, siblings, 1) }, '▼'),
        h('button.btn.grey', { onclick: async () => { const n = await promptBox('Renomear canal', 'Nome', c.name); if (n) { await tryApi('PATCH', `/channels/${c.id}`, { name: n }); setTimeout(draw, 250); } } }, 'Renomear'),
        h('button.btn.red', { onclick: async () => { if (await confirmBox('Excluir canal', `Excluir ${c.name}?`, 'Excluir')) { await tryApi('DELETE', `/channels/${c.id}`); setTimeout(draw, 250); } } }, 'Excluir')));
    box.replaceChildren(...kids(null).map(c => line(c, kids(null))), ...cats.flatMap(cat => [line(cat, cats), h('div.chkids', ...kids(cat.id).map(c => line(c, kids(cat.id))))]));
  };
  draw();
  const create = (type) => async () => { const n = await promptBox(type === 4 ? 'Nova categoria' : type === 2 ? 'Novo canal de voz' : 'Novo canal de texto', 'Nome', '', 'Criar'); if (n) { await tryApi('POST', `/guilds/${gid}/channels`, { name: n, type }); setTimeout(draw, 300); } };
  return h('div', h('h2', 'Canais'), canEdit && h('div.btns', { style: { marginBottom: '16px' } }, h('button.btn', { onclick: create(0) }, '+ Texto'), h('button.btn', { onclick: create(2) }, '+ Voz'), h('button.btn.grey', { onclick: create(4) }, '+ Categoria')), card(box));
}
// envia um emoji personalizado: imagem → nome → servidor. Usado aqui e no "Adicionar Emoji" do seletor (state.js), que
// passa o painel (pin): ele fica aberto atrás da janela do nome e recebe o emoji novo. Devolve { id, name, url } ou null
export async function addCustomEmoji(gid, pin) {
  const u = await uploadImage(); if (!u) return null;
  pin?.classList.add('pinned'); // clique na janela e Esc não fecham o seletor atrás dela
  try {
    const ask = promptBox('Nome do emoji', 'Nome (letras, números e _)', u.name.replace(/\.[^.]+$/, '').replace(/\W/g, '_').slice(0, 32), 'Adicionar');
    const bd = [...document.querySelectorAll('#layer .backdrop:not(.leaving)')].pop(); if (pin && bd) bd.style.zIndex = '98'; // por cima do seletor
    const nm = await ask; if (!nm) return null;
    const r = await tryApi('POST', `/guilds/${gid}/emojis`, { name: nm, url: u.url }); if (!r?.id) return null;
    const e = { id: r.id, name: nm.slice(0, 32).replace(/[^\w]/g, '_'), url: u.url }, g = guild(gid);
    if (g && !(g.emojis ||= []).some(x => x.id === e.id)) g.emojis.push(e); // o aviso do servidor (EMOJIS_UPDATE) pode chegar depois
    toast(`Emoji :${e.name}: adicionado em ${g?.name || 'servidor'}`);
    return e;
  } finally { setTimeout(() => pin?.classList.remove('pinned'), 0); }
}
export function emojisPage(gid) {
  const g = guild(gid), canEdit = can(gid, PERM.MANAGE_GUILD), box = h('div.emoji-list');
  const draw = () => { box.replaceChildren(...(g.emojis || []).map(e => h('div.emoji-item', h('img', { src: e.url }), h('span', ':' + e.name + ':'), canEdit && h('button.ibtn', { title: 'Excluir', onclick: async () => { await tryApi('DELETE', `/emojis/${e.id}`); setTimeout(draw, 250); } }, icon('trash', 16))))); if (!g.emojis?.length) box.append(hint('Nenhum emoji personalizado ainda.')); };
  draw();
  return h('div', h('h2', 'Emojis'), canEdit && card(hint('Envie imagens quadradas (PNG/GIF). Use no chat digitando :nome: ou pelo seletor de emojis.'), h('button.btn', { onclick: async () => { if (await addCustomEmoji(gid)) setTimeout(draw, 300); } }, 'Enviar emoji')), box);
}
export function serverSoundsPage(gid) {
  const g = guild(gid), canEdit = can(gid, PERM.MANAGE_GUILD), box = h('div');
  const draw = () => {
    const src = { key: gid, title: g.name, guild: g, sounds: g.sounds || [] };
    box.replaceChildren(...(src.sounds.length ? src.sounds.map(s => h('div.srow2', h('span.e', soundEmoji(s.emoji)), h('span.n', s.name), h('small.mut', soundVol(s) + '%'), h('button.btn.grey', { onclick: () => playLocal(s.url, soundVol(s)) }, '▶'), canEdit && h('button.btn.grey', { onclick: () => editSound(src, s) }, 'Editar'))) : [hint('Nenhum som neste servidor ainda.')]));
  };
  const onChange = () => draw(); document.addEventListener('sb-changed', onChange); draw(); queueMicrotask(() => whenGone(box, () => document.removeEventListener('sb-changed', onChange)));
  return h('div', h('h2', 'Soundboard do servidor'), canEdit && card(hint('Sons curtos (até 15 s; áudios maiores você corta ao adicionar) que qualquer membro pode tocar na sala de voz, até 48 por servidor.'), h('button.btn', { onclick: () => addSound(gid) }, '+ Adicionar som')), card(box));
}
export function invitesPage(gid) {
  const box = h('div'), draw = async () => {
    const list = await tryApi('GET', `/guilds/${gid}/invites`) || [];
    box.replaceChildren(...list.map(i => h('div.frow' + (invGone(i) ? '.inv-gone' : ''), { style: { cursor: 'default' } }, h('div.fn', h('b', `${publicOrigin()}/invite/${i.code}`), h('small', `${invDesc(i)} • por ${nameOf(i.creator_id, gid)}`)),
      h('button.btn.grey', { onclick: () => { navigator.clipboard?.writeText(`${publicOrigin()}/invite/${i.code}`); toast('Copiado!'); } }, 'Copiar'), h('button.btn.red', { onclick: async () => { await tryApi('DELETE', `/invites/${i.code}`); draw(); } }, 'Revogar'))));
    if (!list.length) box.append(note('Nenhum convite ativo.'));
  };
  draw();
  const g = S.guilds.get(gid);
  const who = card(row('Membros sem cargo podem convidar', 'Ligado (o padrão), qualquer membro cria convites e chama pessoas de fora para as salas de voz. Desligado, só quem tem um cargo com "Criar convite" (e o dono e os administradores).',
    toggle(g?.invite_all !== 0, async (v) => { if (await tryApi('PATCH', `/guilds/${gid}`, { invite_all: v })) { if (g) g.invite_all = v ? 1 : 0; toast(v ? 'Qualquer membro pode convidar' : 'Só quem tem "Criar convite" pode convidar'); } })));
  // convite novo com validade e limite de usos (o padrão: 7 dias, sem limite; invopts.js)
  const st = { ...INV_DEFAULT };
  const create = card(invPickers(st, { skip: can(gid, PERM.KICK) && guild(gid)?.access_mode === 'apply' }), h('button.btn', { 'data-k': 'create-invite', style: { marginTop: '12px' }, onclick: async () => { if (await tryApi('POST', `/guilds/${gid}/invites`, { new: true, ...st })) { toast('Convite criado'); draw(); } } }, 'Criar convite'));
  return h('div', h('h2', 'Convites'), who, create, box);
}
// como as pessoas entram (guilds.access_mode, server/routes/guilds.js): "Só por convite" (o padrão) ou "Pedir para entrar",
// com até 5 perguntas (public/apply.js mostra o formulário; os pedidos chegam na lista de Membros)
export function accessPage(gid) {
  const g = guild(gid), canEdit = can(gid, PERM.MANAGE_GUILD);
  let mode = g?.access_mode || 'invite';
  const qbox = h('div.acc-qs');
  const opts = h('div.acc-opts', { role: 'radiogroup', 'aria-label': 'Como as pessoas entram' });
  const opt = (k, title, desc) => h('label.acc-opt' + (mode === k ? '.on' : ''), { 'data-k': k }, h('input', { type: 'radio', name: 'acc-mode', value: k, checked: mode === k, disabled: !canEdit,
    onchange: async () => {
      if (!await tryApi('PATCH', `/guilds/${gid}`, { access_mode: k })) { paint(); return; }
      mode = k; if (g) g.access_mode = k; toast(k === 'apply' ? 'Agora as pessoas pedem para entrar' : k === 'public' ? 'Servidor público: aparece na busca' : 'Acesso salvo: só por convite'); paint();
    } }), h('span', h('b', title), h('small', desc)));
  const paint = () => {
    opts.replaceChildren(
      opt('invite', 'Só por convite', 'Entra quem recebe um link de convite. Cada convite pode ter validade e limite de usos (em Convites).'),
      opt('public', 'Público', 'Aparece na busca de servidores, com o nome, o ícone, a descrição (em Visão geral) e o número de membros. Quem tem conta de 3 dias ou mais entra direto, sem aprovação; conta mais nova entra por convite.'),
      opt('apply', 'Pedir para entrar', 'O convite leva a um formulário. A pessoa só entra depois que o dono, um admin ou quem pode expulsar aprovar o pedido (na lista de Membros).'));
    qbox.replaceChildren(...(mode === 'apply' ? [questions()] : []));
  };
  // perguntas do formulário (até 5; resposta em texto de até 500 caracteres)
  const questions = () => {
    let qs = []; try { qs = JSON.parse(g?.apply_questions || '[]'); } catch { }
    const list = h('div.acc-qlist'), add = h('button.btn.grey.sm', { type: 'button', 'data-k': 'add-q', onclick: () => { row(''); sync(); list.lastChild?.querySelector('input')?.focus(); } }, icon('plus', 14), 'Adicionar pergunta');
    const sync = () => { add.disabled = !canEdit || list.children.length >= 5; };
    const row = (v) => list.append(h('div.acc-q', h('input', { value: v, maxLength: 200, placeholder: 'Ex.: Como você conheceu o servidor?', disabled: !canEdit }),
      canEdit && h('button.btn.link.sm', { type: 'button', title: 'Remover pergunta', onclick: (e) => { e.currentTarget.parentElement.remove(); sync(); } }, icon('trash', 14))));
    qs.forEach(row); sync();
    const save = canEdit && h('button.btn.sm', { type: 'button', 'data-k': 'save-qs', onclick: async () => {
      const v = [...list.querySelectorAll('input')].map(i => i.value.trim()).filter(Boolean);
      if (await tryApi('PATCH', `/guilds/${gid}`, { apply_questions: v })) { if (g) g.apply_questions = JSON.stringify(v); toast('Perguntas salvas'); }
    } }, 'Salvar perguntas');
    return h('div.acc-qcard', h('b', 'Perguntas do formulário'), h('small', 'Até 5 perguntas. Quem pede responde cada uma com até 500 caracteres; só quem revisa vê as respostas.'), list, h('div.acc-qbtns', add, save || ''));
  };
  paint();
  return h('div', h('h2', 'Acesso'), card(hint('Como as pessoas entram neste servidor.'), opts, qbox),
    !canEdit && note('Só o dono e quem tem "Gerenciar servidor" mudam o acesso.'));
}
const lockedSwitch = (on, title = 'Igual ou acima do seu cargo mais alto') => h('div.switch' + (on ? '.on' : ''), { role: 'switch', 'aria-checked': String(!!on), 'aria-disabled': 'true', title, style: { opacity: '.45', cursor: 'not-allowed' } });
export function rolesPage(gid) {
  // cargos do mais alto para o mais baixo; só os abaixo do seu cargo mais alto podem ser editados, apagados ou movidos
  const g = guild(gid), box = h('div'), editor = h('div'), manage = can(gid, PERM.MANAGE_ROLES);
  const sorted = () => [...g.roles].sort((a, b) => b.position - a.position);
  const move = async (r, dir) => {
    const list = sorted(), i = list.indexOf(r), j = i + dir, o = list[j];
    if (!o || !roleBelow(gid, o)) return;
    [list[i], list[j]] = [list[j], list[i]];
    if (await tryApi('PUT', `/guilds/${gid}/roles/order`, { ids: list.map(x => x.id) })) setTimeout(draw, 200);
  };
  const draw = () => {
    const list = sorted();
    box.replaceChildren(...list.map((r, i) => {
      const ok = manage && roleBelow(gid, r);
      const n = [...g.members.values()].filter(m => m.roles.includes(r.id)).length;
      // linha inteira clicável (hover, seta ">" no fim), contagem junto do nome, setas de ordem agrupadas (radar V4)
      return h('div.role-row', { onclick: () => edit(r), title: ok ? '' : 'Igual ou acima do seu cargo mais alto: só para ver' }, h('i.dot', { style: { background: r.color } }),
        h('span.role-nm', r.name, !ok && manage && h('small.mut', ' 🔒'), h('small.role-n', ` · ${n === 1 ? '1 membro' : n + ' membros'}`)),
        ok && h('span.role-mvs', h('button.role-mv', { type: 'button', title: 'Subir', 'aria-label': 'Subir', disabled: !(list[i - 1] && roleBelow(gid, list[i - 1])), onclick: (e) => { e.stopPropagation(); move(r, -1); } }, icon('chevdown', 16)),
          h('button.role-mv.down', { type: 'button', title: 'Descer', 'aria-label': 'Descer', disabled: !list[i + 1], onclick: (e) => { e.stopPropagation(); move(r, 1); } }, icon('chevdown', 16))),
        h('span.role-go', icon('chevdown', 16)));
    }));
    if (!g.roles.length) box.append(note('Nenhum cargo ainda.'));
  };
  const edit = (r) => {
    const ok = manage && roleBelow(gid, r), mine = perms(gid);
    let color = r.color, p = r.perms, ca = r.ch_allow | 0; const name = h('input', { value: r.name, maxLength: 50, disabled: !ok });
    editor.replaceChildren(card(h('h3', { style: { marginTop: 0, color: 'var(--header)' } }, ok ? 'Editar cargo' : 'Cargo (só para ver)'),
      !ok && note(manage ? 'Este cargo está no seu nível ou acima: só quem está mais alto (ou o dono) pode mudar.' : 'Você não pode gerenciar cargos neste servidor.'),
      h('label.f', 'Nome do cargo', name), h('label.f', 'Cor'), ok ? swatches(color, c => (color = c)) : h('i.dot', { style: { background: color, display: 'inline-block', width: '20px', height: '20px' } }),
      h('div', { style: { marginTop: '16px' } }, PERM_LABELS.map(([bit, label, desc]) => row(label, desc, ok && (mine & bit) ? toggle(p & bit, on => { p = on ? p | bit : p & ~bit; }) : lockedSwitch(p & bit, ok ? 'Você não tem essa permissão, então não pode dar nem tirar' : 'Cargo igual ou acima do seu')))),
      // nos canais: só faz diferença quando o @everyone não tem (servidor privado); os ajustes de cada canal continuam valendo
      h('h3.sec', { 'data-k': 'role-ch' }, 'Nos canais'), note(everyoneAll(g) ? 'Hoje o @everyone já tem tudo nos canais, então estas só passam a valer se o servidor ficar privado.' : 'O @everyone não tem tudo nos canais: estas devolvem a quem tem o cargo.'),
      h('div', [[CH_VIEW, VIEW_LABEL, VIEW_DESC], ...CH_LABELS].map(([bit, label, desc]) => row(label, desc, ok ? toggle(ca & bit, on => { ca = on ? ca | bit : ca & ~bit; }) : lockedSwitch(ca & bit, 'Cargo igual ou acima do seu')))),
      ok && h('div.btns', { style: { marginTop: '16px' } }, h('button.btn', { onclick: async () => { if (await tryApi('PATCH', `/roles/${r.id}`, { name: name.value, color, perms: p, ch_allow: ca })) toast('Cargo salvo!'); setTimeout(draw, 200); } }, 'Salvar'),
        h('button.btn.grey', { 'data-k': 'role-clear', onclick: async () => {
          if (!await confirmBox(`Limpar permissões de ${r.name}`, 'Todas as permissões deste cargo ficam desligadas (no servidor e nos canais). Quem tem o cargo continua com ele. Os ajustes de cada canal não mudam.', 'Limpar permissões')) return;
          // só as que você pode tirar (o servidor recusa tirar uma que você não tem)
          if (await tryApi('PATCH', `/roles/${r.id}`, { perms: p & ~mine, ch_allow: 0 })) { toast('Permissões do cargo limpas'); setTimeout(() => { draw(); edit(guild(gid).roles.find(x => x.id === r.id) || r); }, 250); }
        } }, 'Limpar permissões do cargo'),
        h('button.btn.red', { onclick: async () => { if (await confirmBox('Excluir cargo', `Excluir ${r.name}?`, 'Excluir')) { await tryApi('DELETE', `/roles/${r.id}`); editor.replaceChildren(); setTimeout(draw, 200); } } }, 'Excluir'))));
  };
  // @everyone: todo membro, com ou sem cargo. Aqui ficam o que ele faz nos canais e se convida; mudar exige Gerenciar
  // cargos (e Gerenciar servidor para o convite)
  const editEveryone = () => {
    const gg = guild(gid), canInv = can(gid, PERM.MANAGE_GUILD);
    let ev = (gg.everyone_perms ?? CH_ALL) & CH_ALL, inv = gg.invite_all !== 0, vw = gg.everyone_view !== 0;
    editor.replaceChildren(card(h('h3', { style: { marginTop: 0, color: 'var(--header)' } }, '@everyone'),
      note('Vale para todo membro, com ou sem cargo. Os ajustes de cada canal (permitir/negar) continuam por cima.'),
      row(VIEW_LABEL, 'Desligado, quem não tem um cargo com "Ver os canais" entra no servidor mas não vê nenhum canal', manage ? toggle(vw, on => { vw = on; }) : lockedSwitch(vw, 'Precisa de Gerenciar cargos')),
      h('div', CH_LABELS.map(([bit, label, desc]) => row(label, desc, manage ? toggle(ev & bit, on => { ev = on ? ev | bit : ev & ~bit; }) : lockedSwitch(ev & bit, 'Precisa de Gerenciar cargos')))),
      row('Convidar pessoas', 'Membros sem cargo criam convites', canInv ? toggle(inv, on => { inv = on; }) : lockedSwitch(inv, 'Precisa de Gerenciar servidor')),
      manage && h('div.btns', { style: { marginTop: '16px' } },
        h('button.btn', { 'data-k': 'ev-save', onclick: async () => { if (await tryApi('PATCH', `/guilds/${gid}/everyone`, { perms: ev, view: vw, ...(canInv ? { invite: inv } : {}) })) toast('@everyone salvo!'); setTimeout(draw, 200); } }, 'Salvar'),
        h('button.btn.grey', { 'data-k': 'ev-clear', onclick: async () => {
          if (!await confirmBox('Limpar permissões do @everyone', 'Todo membro sem cargo ' + (gg.everyone_view !== 0 ? 'vai poder só ler os canais de texto' : 'continua sem ver os canais') + ': sem escrever, anexar, reagir, entrar nas salas de voz' + (canInv ? ' nem convidar' : '') + '. Quem tem um cargo que devolve essas permissões (Cargos › Nos canais) continua igual. Dá para ligar de novo aqui.', 'Limpar permissões')) return;
          if (await tryApi('PATCH', `/guilds/${gid}/everyone`, { perms: 0, ...(canInv ? { invite: false } : {}) })) { toast('Permissões do @everyone limpas'); setTimeout(() => { draw(); editEveryone(); }, 250); }
        } }, 'Limpar permissões do cargo'))));
  };
  // assistente "Deixar servidor privado" (server/routes/guilds.js POST /private): confirmação com tudo o que vai mudar
  const makePrivate = async () => {
    const gg = guild(gid), n = gg.member_count || gg.members.size, membro = gg.roles.find(x => x.name.trim().toLowerCase() === 'membro' && roleBelow(gid, x));
    const evAllows = Object.values(gg.channel_perms || {}).filter(l => l.some(o => o.target === 'everyone' && o.allow)).length;
    const body = h('div.priv-steps',
      h('p', 'O que vai mudar:'),
      h('ol',
        h('li', h('b', '@everyone perde tudo, até ver os canais: '), 'ler, escrever, anexar, reagir, entrar nas salas de voz, falar, vídeo e convidar.' + (evAllows ? ` Os "permitir" do @everyone em ${evAllows === 1 ? '1 canal' : evAllows + ' canais'} passam para o Membro.` : '')),
        h('li', membro ? h('span', 'O cargo ', h('b', membro.name), ' (que já existe) ganha o que o @everyone tinha, e ver os canais.') : h('span', 'É criado o cargo ', h('b', 'Membro'), ', com o que o @everyone tinha e ver os canais.')),
        h('li', h('b', `${n === 1 ? 'A pessoa que já está' : 'As ' + n + ' pessoas que já estão'} no servidor ganham o Membro`), ': para elas nada muda.')),
      h('div.priv-warn', { 'data-k': 'priv-warn' }, h('b', 'Atenção: quem entrar depois não vê nenhum canal'), ' (nem ler) até ganhar um cargo. ',
        h('b', 'O Membro não é dado sozinho a quem entra:'), ' alguém da moderação precisa dar, em Membros › Cargos.'),
      h('p.mut', 'Para desfazer: Cargos › @everyone, ligue de novo "Ver os canais" e as outras permissões e salve.'));
    const go = await new Promise(res => modal('Deixar servidor privado', '', body, [{ label: 'Cancelar', cls: 'link', fn: () => res(false) }, { label: 'Deixar privado', cls: 'red', fn: () => res(true) }]));
    if (!go) return;
    const r = await tryApi('POST', `/guilds/${gid}/private`);
    if (r) { toast(`Servidor privado: Membro para ${r.members === 1 ? '1 pessoa' : r.members + ' pessoas'}`); setTimeout(() => { draw(); editEveryone(); }, 300); }
  };
  draw();
  const everyoneRow = h('div.role-row', { 'data-k': 'everyone', onclick: editEveryone, title: 'Todo membro, com ou sem cargo' }, h('i.dot', { style: { background: '#99aab5' } }),
    h('span.role-nm', '@everyone', h('small.role-n', ' · todos os membros')), h('span.role-go', icon('chevdown', 16)));
  const canPrivate = manage && can(gid, PERM.MANAGE_GUILD);
  return h('div', h('h2', 'Cargos'), manage && hint('Cargos mais altos mandam nos mais baixos: você só expulsa, bane, põe de castigo e muda cargos de quem está abaixo do seu cargo mais alto, e só dá permissões que tem. Cargo novo entra no fim da lista.'),
    h('div.btns', { style: { margin: '8px 0 16px' } }, manage && h('button.btn', { onclick: async () => { await tryApi('POST', `/guilds/${gid}/roles`, { name: 'novo cargo' }); setTimeout(draw, 250); } }, 'Criar cargo'),
      canPrivate && h('button.btn.grey', { 'data-k': 'make-private', title: 'Tira tudo do @everyone (até ver os canais), cria o cargo Membro e dá a quem já está', onclick: makePrivate }, icon('lock', 16), ' Deixar servidor privado')),
    box, everyoneRow, editor);
}
const everyoneAll = (g) => ((g?.everyone_perms ?? CH_ALL) & CH_ALL) === CH_ALL && g?.everyone_view !== 0;
const VIEW_LABEL = 'Ver os canais', VIEW_DESC = 'Ver a lista de canais e ler as mensagens quando o @everyone não vê (servidor privado)';
export function membersPage(gid) {
  const g = guild(gid), box = h('div'), q = h('input.fsearch', { placeholder: 'Buscar membro', oninput: debounce(() => draw(), 120) });
  const draw = () => {
    box.replaceChildren(...[...g.members.values()].filter(m => nameOf(m.user_id, gid).toLowerCase().includes(q.value.toLowerCase())).map(m => {
      const u = user(m.user_id);
      return h('div.frow', { style: { cursor: 'default' } }, avatar(u, 36, { ring: 'var(--bg-pri)' }), h('div.fn', h('b', nameOf(m.user_id, gid)), h('small', '@' + u.username + (g.owner_id === u.id ? ' • Dono' : '') + (timedOutUntil(gid, u.id) ? ' • de castigo até ' + new Date(timedOutUntil(gid, u.id)).toLocaleString('pt-BR') : ''))),
        can(gid, PERM.MANAGE_ROLES) && g.roles.length > 0 && (u.id === S.me.id || outranks(gid, u.id)) && h('button.btn.grey', { onclick: () => rolePicker(g, m) }, 'Cargos'),
        can(gid, PERM.MODERATE) && outranks(gid, u.id) && h('button.btn.grey', { onclick: () => (timedOutUntil(gid, u.id) ? removeTimeout(gid, u.id) : timeoutDialog(gid, u.id)) }, timedOutUntil(gid, u.id) ? 'Tirar castigo' : 'Castigo'),
        can(gid, PERM.BAN) && outranks(gid, u.id) && h('button.btn.red', { onclick: () => banDialog(gid, u.id, () => setTimeout(draw, 300)) }, 'Banir'),
        can(gid, PERM.KICK) && outranks(gid, u.id) && h('button.btn.red', { onclick: async () => { if (await confirmBox('Expulsar', `Expulsar ${u.display_name}?`, 'Expulsar')) { await tryApi('DELETE', `/guilds/${gid}/members/${u.id}`); setTimeout(draw, 300); } } }, 'Expulsar'));
    }));
  };
  const title = h('h2', `Membros — ${g.member_count || g.members.size}`);
  if (g.partial) { box.append(h('div.qinfo', 'Carregando a lista de membros…')); loadMembers(gid).then(() => { if (!box.isConnected) return; title.textContent = `Membros — ${g.members.size}`; draw(); }).catch(() => { }); }
  else draw();
  return h('div', title, q, box);
}
function rolePicker(g, m) {
  const sel = new Set(m.roles);
  // cargos do seu nível para cima aparecem travados (o servidor também recusa)
  modal(`Cargos de ${nameOf(m.user_id, g.id)}`, '', h('div', g.roles.map(r => {
    const ok = roleBelow(g.id, r);
    return row(r.name, ok ? null : 'Igual ou acima do seu cargo mais alto: só quem está acima pode dar ou tirar', ok ? toggle(sel.has(r.id), on => (on ? sel.add(r.id) : sel.delete(r.id))) : lockedSwitch(sel.has(r.id)));
  })),
    [{ label: 'Cancelar', cls: 'link' }, { label: 'Salvar', fn: () => tryApi('PATCH', `/guilds/${g.id}/members/${m.user_id}`, { roles: [...sel] }) }]);
}
void channelById;
