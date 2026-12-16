// Importar a estrutura de um servidor do Discord (server/discordimport.js): cola o link do modelo (discord.new/…), vê o
// resumo (cargos, categorias, canais e o que não tem equivalente) e confirma. Nada do que já existe é apagado.
// Mais duas partes (server/discordbot.js): o robô oficial traz emojis, figurinhas, ícone e banner e liga os cargos; e o
// convite pronto para postar no Discord. Quem chega traz os próprios cargos (bringRoles).
import { h, icon, publicOrigin } from './util.js';
import { tryApi, toast, modal } from './state.js';

const TYPE_ICON = { 0: 'hash', 2: 'voice', 4: 'chevdown', 5: 'announcefill', 15: 'forumfill', 16: 'galleryfill' };
export function discordStructureModal(g) {
  const link = h('input', { placeholder: 'https://discord.new/AbCdEf123', maxLength: 200, name: 'discord-template' });
  const out = h('div.dsi-out'), roles = h('input', { type: 'checkbox', checked: true }), chans = h('input', { type: 'checkbox', checked: true });
  let ready = null;
  const preview = async () => {
    ready = null; out.replaceChildren(h('small.mut', 'Lendo o modelo no Discord…'));
    const r = await tryApi('POST', `/guilds/${g.id}/discord-structure/preview`, { template: link.value });
    if (!r) { out.replaceChildren(); return; }
    ready = link.value;
    out.replaceChildren(
      h('div.dsi-sum', h('b', r.name || 'Modelo'), h('span', `${r.counts.roles} cargos · ${r.counts.categories} categorias · ${r.counts.text} canais de texto · ${r.counts.voice} salas de voz`)),
      h('div.dsi-cols',
        h('div.dsi-list', r.roles.slice(0, 40).map(x => h('div', h('i.dot', { style: { background: x.color } }), x.name))),
        h('div.dsi-list', r.channels.slice(0, 60).map(c => c.type === 4 ? h('div.dsi-cat', c.name) : h('div' + (c.parent ? '.dsi-in' : ''), icon(TYPE_ICON[c.type] || 'hash', 14), c.name)))),
      h('div.dsi-opts', h('label', roles, ' Cargos (com as permissões)'), h('label', chans, ' Categorias e canais (com as permissões por canal)')),
      h('ul.dsi-warn', r.warnings.map(w => h('li', w))));
  };
  const body = h('div.dsi', h('b', '1. Cargos, canais e permissões'),
    h('p.mut', 'No Discord: Configurações do servidor → Modelo de servidor → gere o modelo e copie o link. Os cargos, categorias, canais e permissões entram aqui, ', h('b', 'somados'), ' ao que o servidor já tem (nada é apagado).'),
    h('label.f', 'Link do modelo', h('div.dsi-row', link, h('button.btn.grey', { type: 'button', onclick: preview }, 'Ver o que entra'))),
    out, botPart(g), invitePart(g));
  link.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); preview(); } });
  modal('Importar do Discord', g.name, body, [
    { label: 'Fechar', cls: 'link' },
    { label: 'Importar estrutura', fn: async () => {
      if (!link.value.trim()) { toast('Cole o link do modelo do Discord (parte 1)', true); return false; }
      if (!ready || ready !== link.value) { await preview(); return false; }
      if (!roles.checked && !chans.checked) { toast('Escolha cargos, canais ou os dois', true); return false; }
      const r = await tryApi('POST', `/guilds/${g.id}/discord-structure`, { template: link.value, roles: roles.checked, channels: chans.checked });
      if (!r) return false;
      const c = r.created; toast(`Importado: ${c.roles} cargos, ${c.categories} categorias e ${c.channels} canais`);
    } }], { width: 'min(640px, 94vw)' });
}

const step = (t, ...kids) => h('div.dsi-step', { style: { marginTop: '18px', paddingTop: '14px', borderTop: '1px solid var(--bg-mod-strong, rgba(127,127,127,.25))' } }, h('b', t), ...kids);
// o robô oficial: abre a autorização do Discord numa aba e espera o resultado (o robô sai do servidor do Discord na hora)
function botPart(g) {
  const st = h('small.mut', 'Conferindo…'), btn = h('button.btn', { type: 'button', disabled: true }, 'Adicionar o robô e trazer');
  tryApi('GET', '/discord-bot/status').then(r => {
    if (!r?.on) { st.textContent = 'Ainda não ligado neste Resenha: o dono da instalação precisa configurar o robô do Discord.'; return; }
    st.textContent = 'O robô entra no seu servidor do Discord sem nenhuma permissão, copia e sai na hora. Ícone e banner só entram se este servidor ainda não tiver.'; btn.disabled = false;
  });
  btn.onclick = async () => {
    const r = await tryApi('POST', `/guilds/${g.id}/discord-bot/start`); if (!r?.url) return;
    window.open(r.url, '_blank', 'noopener'); btn.disabled = true; st.textContent = 'Termine no Discord (escolha o servidor e autorize). Esperando…';
    for (let i = 0; i < 120 && st.isConnected; i++) {
      await new Promise(ok => setTimeout(ok, 2500));
      const x = await tryApi('GET', `/guilds/${g.id}/discord-bot/result`); if (!x || x.pending) continue;
      btn.disabled = false;
      if (x.error) { st.textContent = x.error; return; }
      st.textContent = `Pronto: ${x.emojis} emojis, ${x.stickers} figurinhas${x.icon ? ', ícone' : ''}${x.banner ? ', banner' : ''} e ${x.roles} cargos ligados.` + (x.skipped.length ? ' Ficou de fora: ' + x.skipped.join('; ') + '.' : '');
      toast('Trazido do Discord: ' + x.name); return;
    }
    btn.disabled = false; if (st.isConnected) st.textContent = 'Não chegou resposta do Discord. Tente de novo.';
  };
  return step('2. Emojis, figurinhas, ícone e banner', h('p.mut', 'Figurinhas viram emojis (fig_nome). Os cargos do Discord ficam ligados aos daqui com o mesmo nome, para quem chegar trazer os seus.'), h('div.dsi-row', btn), st);
}
// convite que não vence, com um texto pronto para postar no Discord
function invitePart(g) {
  const txt = h('textarea', { rows: 4, readOnly: true, style: { width: '100%', display: 'none' } }), copy = h('button.btn.grey', { type: 'button', style: { display: 'none' } }, 'Copiar texto');
  const make = h('button.btn', { type: 'button', onclick: async () => {
    const r = await tryApi('POST', `/guilds/${g.id}/invites`, { new: true, max_age: 0, max_uses: 0 }); if (!r?.code) return;
    const link = `${publicOrigin().replace(/\/+$/, '')}/invite/${r.code}`;
    txt.value = `🎮 O ${g.name} agora também está no Resenha!\nEntre por aqui: ${link}\nDepois de entrar, toque em "Trazer meus cargos do Discord" para chegar com os mesmos cargos.`;
    txt.style.display = copy.style.display = ''; make.textContent = 'Gerar de novo';
  } }, 'Gerar convite e texto');
  copy.onclick = () => { navigator.clipboard?.writeText(txt.value); toast('Texto copiado: cole num canal de avisos do Discord'); };
  return step('3. Chamar o pessoal', h('p.mut', 'Um convite que não vence, com um texto pronto para postar no Discord. Quem entra vê as boas-vindas e pode trazer os próprios cargos.'), h('div.dsi-row', make, copy), txt);
}

// quem chega (ou quem já está): lê os cargos da pessoa no servidor do Discord e dá os daqui com o mesmo nome
export async function bringRoles(g) {
  const r = await tryApi('POST', `/guilds/${g.id}/discord-roles/start`); if (!r?.url) return;
  window.open(r.url, '_blank', 'noopener'); toast('Autorize no Discord: os cargos chegam aqui sozinhos');
}
// boas-vindas de quem entra num servidor que veio do Discord
export function welcomeFromDiscord(g, name) {
  modal(`Bem-vindo(a) ao ${g.name}!`, name ? `Este servidor veio do Discord (${name}).` : 'Este servidor veio do Discord.',
    h('p', 'Traga os seus cargos do Discord em um toque: o Resenha lê só os seus cargos naquele servidor e dá os mesmos aqui.'),
    [{ label: 'Agora não', cls: 'link' }, { label: 'Trazer meus cargos do Discord', fn: () => bringRoles(g) }]);
}
