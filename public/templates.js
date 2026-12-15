// Modelos do Resenha (server/templates.js): o link com a estrutura de um servidor (cargos, categorias, canais e permissões;
// nunca mensagens nem membros).
// - templatePage: Config. do servidor › Modelo do servidor (gerar, copiar, sincronizar quando o servidor muda, apagar)
// - templateStep: Adicionar um servidor › Criar a partir de um modelo (colar o link ou o código)
// - openTemplate: o link #/modelo/<código> aberto (nav.js)
import { h, icon, publicOrigin } from './util.js';
import { api, tryApi, toast, modal, confirmBox, can, guild, PERM } from './state.js';
import { go } from './nav.js';

export const templateLink = (code) => `${publicOrigin().replace(/\/+$/, '')}/#/modelo/${code}`;
export const codeOf = (s) => { const t = String(s || '').trim(); return (/modelo\/([A-Za-z0-9]{12})\b/.exec(t) || /^([A-Za-z0-9]{12})$/.exec(t))?.[1] || null; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const countsLine = (c) => [plural(c.roles, 'cargo', 'cargos'), plural(c.categories, 'categoria', 'categorias'), plural(c.channels, 'canal', 'canais')].join(' · ');
const KEEPS = 'Leva cargos (nome, cor e permissões), categorias, canais (nome, tópico, ordem, modo lento, limite da sala, tags e regras do fórum) e as permissões de cada canal. Não leva mensagens, membros, convites, emojis, sons, imagens nem senhas de sala.';

// ---------- Config. do servidor › Modelo do servidor ----------
export function templatePage(gid) {
  const box = h('div.tpl-body');
  const page = h('div.tpl-page', h('h2', 'Modelo do servidor'), h('div.hintline.keep', 'Um link para outras pessoas criarem um servidor com a mesma estrutura deste. ' + KEEPS), box);
  const draw = async () => {
    if (!can(gid, PERM.MANAGE_GUILD)) return box.replaceChildren(h('div.hintline.keep', 'Só quem gerencia o servidor gera e muda o modelo.'));
    let t; try { t = await api('GET', `/guilds/${gid}/template`); } catch (e) { return box.replaceChildren(h('div.hintline.keep', e.message)); }
    if (!t) {
      const name = h('input', { value: guild(gid)?.name || '', maxLength: 100, 'aria-label': 'Nome do modelo' });
      const desc = h('textarea', { rows: 2, maxLength: 300, placeholder: 'Para que serve (opcional). Ex.: "Servidor de time de CS com salas por mapa".', 'aria-label': 'Descrição do modelo' });
      return box.replaceChildren(h('div.card2.tpl-card',
        h('label.f', 'Nome do modelo', name), h('label.f', 'Descrição', desc),
        h('button.btn', { type: 'button', 'data-k': 'tpl-create', onclick: async () => { if (await tryApi('POST', `/guilds/${gid}/template`, { name: name.value, description: desc.value })) { toast('Link de modelo gerado'); draw(); } } }, icon('link', 16), ' Gerar link de modelo')));
    }
    const link = h('input.tpl-link', { value: templateLink(t.code), readOnly: true, 'aria-label': 'Link do modelo', onclick: (e) => e.target.select() });
    const name = h('input', { value: t.name, maxLength: 100, 'aria-label': 'Nome do modelo' });
    const desc = h('textarea', { rows: 2, maxLength: 300, value: t.description || '', 'aria-label': 'Descrição do modelo' });
    box.replaceChildren(h('div.card2.tpl-card',
      h('label.f', 'Link do modelo'), h('div.tpl-linkrow', link, h('button.btn', { type: 'button', 'data-k': 'tpl-copy', onclick: () => { navigator.clipboard?.writeText(link.value); toast('Link do modelo copiado'); } }, icon('copy', 16), ' Copiar')),
      h('div.tpl-meta', h('span', countsLine(t.counts)), h('span', `usado ${plural(t.uses, 'vez', 'vezes')}`), h('span', 'sincronizado em ' + new Date(t.updated_at).toLocaleString('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))),
      h('div.tpl-sync' + (t.dirty ? '.dirty' : ''), { 'data-k': 'tpl-state' }, icon(t.dirty ? 'refresh' : 'check', 16),
        h('span', t.dirty ? 'O servidor mudou desde a última sincronização: quem usar o link agora recebe a estrutura antiga.' : 'Em dia: o modelo tem a estrutura de agora.')),
      h('label.f', 'Nome do modelo', name), h('label.f', 'Descrição', desc),
      h('div.btns',
        h('button.btn' + (t.dirty ? '' : '.grey'), { type: 'button', 'data-k': 'tpl-sync', title: 'Grava a estrutura de agora (e o nome e a descrição) no mesmo link', onclick: async () => { if (await tryApi('PUT', `/guilds/${gid}/template`, { name: name.value, description: desc.value })) { toast('Modelo sincronizado'); draw(); } } }, icon('refresh', 16), ' Sincronizar'),
        h('button.btn.red', { type: 'button', 'data-k': 'tpl-delete', onclick: async () => {
          if (!await confirmBox('Apagar o modelo', 'O link para de funcionar. Este servidor e os servidores já criados com o modelo não mudam.', 'Apagar modelo')) return;
          if (await tryApi('DELETE', `/guilds/${gid}/template`)) { toast('Modelo apagado'); draw(); }
        } }, 'Apagar modelo'))));
  };
  draw();
  return page;
}

// ---------- prévia e criar ----------
function preview(t) {
  const cats = t.channels.filter(c => c.type === 4), loose = t.channels.filter(c => c.type !== 4 && !c.parent);
  const ic = (c) => icon({ 0: 'hash', 2: 'voice', 5: 'announcefill', 15: 'forumfill', 16: 'galleryfill', 17: 'doc' }[c.type] || 'hash', 14);
  const chRow = (c) => h('div.tpl-ch', ic(c), h('span', c.name));
  return h('div.tpl-prev',
    t.description && h('p.tpl-desc', t.description),
    h('div.tpl-meta', h('span', countsLine(t.counts)), t.uses > 0 && h('span', `usado ${plural(t.uses, 'vez', 'vezes')}`)),
    t.private && h('div.hintline.keep', 'Servidor privado: quem entrar sem cargo só lê os canais de texto até ganhar um cargo.'),
    h('div.tpl-tree', ...loose.map(chRow), ...cats.map(k => h('div.tpl-cat', h('b', k.name), ...t.channels.filter(c => c.parent === k.key && c.type !== 4).map(chRow)))),
    t.roles.length > 0 && h('div.tpl-roles', h('b', 'Cargos'), h('div.chips', ...t.roles.map(r => h('span.chip', h('i.dot', { style: { background: r.color || '#99aab5' } }), r.name)))),
    h('small.mut', 'Vem só a estrutura: nenhuma mensagem nem membro. Você será o dono e o único membro até convidar.'));
}
async function useTemplate(t, name) {
  const r = await tryApi('POST', `/templates/${t.code}/use`, { name });
  if (!r) return false;
  toast('Servidor criado a partir do modelo'); setTimeout(() => go(r.id), 200);
  return true;
}
// o link aberto: prévia num diálogo, com o nome do servidor novo
export async function openTemplate(code) {
  let t; try { t = await api('GET', `/templates/${code}`); } catch (e) { return toast(e.message, true); }
  const name = h('input', { value: t.name, maxLength: 100, 'aria-label': 'Nome do servidor novo' });
  modal(`Modelo: ${t.name}`, 'Criar um servidor com esta estrutura', h('div.tpl-open', preview(t), h('label.f', 'Nome do servidor novo', name)),
    [{ label: 'Cancelar', cls: 'link' }, { label: 'Criar servidor', fn: () => useTemplate(t, name.value.trim()) }], { width: '520px' });
}
// passo do "Adicionar um servidor" (rail.js): colar o link ou o código, ver a prévia e criar
export function templateStep(body, back, done) {
  const inp = h('input', { placeholder: 'Ex.: https://…/#/modelo/Ab3dEf6hJk7m', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', enterkeyhint: 'go', 'aria-label': 'Link ou código do modelo' });
  inp.spellcheck = false;
  const out = h('div.tpl-step-out');
  const look = async () => {
    const code = codeOf(inp.value);
    if (!code) { toast('Cole o link do modelo (termina em /modelo/ e 12 letras e números) ou só o código', true); return inp.focus(); }
    let t; try { t = await api('GET', `/templates/${code}`); } catch (e) { return out.replaceChildren(h('div.hintline.keep', e.message)); }
    const name = h('input', { value: t.name, maxLength: 100, 'aria-label': 'Nome do servidor novo' });
    const go2 = h('button.btn.block', { type: 'button', 'data-k': 'tpl-use', onclick: async () => { go2.disabled = true; if (await useTemplate(t, name.value.trim())) done(); else go2.disabled = false; } }, 'Criar servidor');
    out.replaceChildren(h('h3.tpl-t', t.name), preview(t), h('label.f', 'Nome do servidor novo', name), go2);
  };
  body.replaceChildren(back(), h('form.addsrv-step', { onsubmit: (e) => { e.preventDefault(); look(); } },
    h('label.f', 'Link ou código do modelo', inp, h('small.addsrv-hint', 'Quem tem o servidor gera o link em Configurações do servidor › Modelo do servidor.')),
    h('button.btn.block.grey', { type: 'submit' }, 'Ver o modelo')), out);
  inp.focus();
}
