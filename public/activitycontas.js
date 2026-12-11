// Configurações → Contas vinculadas (Steam, Xbox etc.). Usado por public/activity.js
import { h, icon, skeleton } from './util.js';
import { api, S, tryApi, toast, confirmBox, savePrefs, menu } from './state.js';
import { toggle } from './ui.js';
import { gamesBlock } from './games.js';
import { liveIn, boraCard, openBoraModal } from './bora.js';
import { myLiveIntent, openIntentModal } from './intents.js';
import { sameGameOn } from './activity.js';

// ---------------------------------------------------------------- Configurações → Contas vinculadas
const SYNC = { pending: 'Sincronizando…', ok: 'Sincronizado', private: 'Perfil privado: deixe o perfil e os "Detalhes do jogo" públicos',
  not_found: 'Perfil não encontrado', error: 'Steam fora do ar; tentando de novo', unavailable: 'Servidor sem acesso à Steam. Fale com o admin.' };
// logotipos dos cartões (desenho simples, sem asset de terceiros)
const LOGO = {
  steam: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="15.4" cy="8.6" r="4.3" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="15.4" cy="8.6" r="1.9" fill="currentColor"/><path d="M11.6 11.7 9.9 14.6M2.8 12.9l4.9 2.1" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/><circle cx="8.6" cy="16.1" r="2.7" fill="currentColor"/></svg>',
};
const logo = (id, ic) => { const el = h('span.lk-logo.lk-' + id); if (LOGO[id]) el.innerHTML = LOGO[id]; else el.append(icon(ic || 'link', 26)); return el; };
const pill = (tone, text) => h('span.lk-pill.' + tone, h('i'), text);
const feats = (list) => h('ul.lk-feats', list.filter(Boolean).map(([ic, t]) => h('li', icon(ic, 16), h('span', t))));
export function connectionsPage(reg) {
  const box = h('div.lk-steamslot', h('div.lk-card', skeleton('rows', 2)));
  const draw = async () => {
    let ints;
    try { ints = await api('GET', '/integrations'); S.integrations = ints; }
    catch (e) { return box.replaceChildren(h('div.lk-card', h('p.lk-err', icon('warn', 16), 'Não foi possível carregar: ' + e.message))); }
    box.replaceChildren(...ints.map(i => {
      const a = i.account;
      if (!a) return h('div.lk-card',
        h('div.lk-top', logo(i.id), h('div.lk-name', h('b', i.name), h('small', 'Conta de jogos')), pill('off', 'Não vinculada')),
        feats([['lock', 'Login oficial da ' + i.name + ', sem pedir sua senha'], ['gamepad', 'Mostra aos amigos o jogo que você está jogando'], ['gift', 'Traz sua biblioteca e a wishlist']]),
        h('p.lk-note', icon('eye', 14), 'Precisa do perfil e dos "Detalhes do jogo" públicos na ' + i.name + '.'),
        !i.configured && h('p.lk-note.warn', icon('warn', 14), 'O jogo atual só aparece quando o admin configurar a chave da ' + i.name + ' no servidor.'),
        h('div.lk-foot', h('button.btn.lk-main', { onclick: async () => { const r = await tryApi('POST', `/integrations/${i.id}/link`); if (r?.url) { window.open(r.url, '_blank', 'noopener'); toast('Conclua o login na janela que abriu e volte aqui.'); } } }, icon('link', 16), 'Vincular com a ' + i.name)));
      const patch = (body) => tryApi('PATCH', `/integrations/${i.id}`, body).then(r => { if (r) draw(); });
      const sync = !i.configured ? ['warn', 'Falta a chave no servidor'] : a.sync_state === 'ok' ? ['ok', 'Conectada'] : a.sync_state === 'pending' ? ['info', 'Sincronizando'] : ['warn', 'Atenção'];
      return h('div.lk-card.linked',
        h('div.lk-top', logo(i.id), h('div.lk-name', h('b', i.name), h('small', 'Conta de jogos')), pill(sync[0], sync[1])),
        h('div.lk-acc', a.avatar ? h('img.lk-av', { src: a.avatar, alt: '' }) : h('span.lk-av.ph', icon('user', 20)),
          h('div.lk-acct', h('b', a.display_name || 'Conta vinculada'), h('small', SYNC[a.sync_state] || '')),
          a.profile_url && h('a.btn.grey.sm.lk-open', { href: a.profile_url, target: '_blank', rel: 'noopener noreferrer' }, 'Abrir perfil', icon('external', 14))),
        h('div.lk-opts',
          h('div.lk-opt', h('span', h('b', 'Mostrar aos amigos que vinculei esta conta'), h('small', 'Aparece no seu perfil para os amigos.')), toggle(a.link_visibility === 'friends', (on) => patch({ link_visibility: on ? 'friends' : 'off' })))),
        h('div.lk-foot', h('button.btn.link.lk-unlink', { onclick: async () => { if (await confirmBox('Desvincular ' + i.name, 'Para de consultar e apaga o histórico desta conta.', 'Desvincular')) { await tryApi('DELETE', `/integrations/${i.id}`); draw(); } } }, 'Desvincular')));
    }));
  };
  S.refreshConnections = draw; reg?.(() => { S.refreshConnections = null; });
  draw();
  return h('div.lk-page', h('h2', 'Contas vinculadas'),
    h('p.lk-lead', 'Mostre aos amigos o que você está jogando e traga sua biblioteca da Steam.'),
    h('div.lk-grid', pcActivityBlock(), box), gamesBlock());
}
// jogo aberto no PC (app desktop detecta, como na transmissão): quem pode ver
// 'off' era "Ninguém" até 24/11/2026: agora só os amigos veem (o valor guardado continua 'off'; server/activity.js)
// jogo aberto no PC (app desktop): aparece sempre para amigos e quem divide servidor (sem opção desde 24/11/2026)
function pcActivityBlock() {
  const on = !!window.lcDesktop?.detectGame;
  const ctl = h('p.lk-note', icon('users', 14), 'Aparece para seus amigos e para quem está nos seus servidores. Para não aparecer, use o status Invisível.');
  return h('div.lk-card',
    h('div.lk-top', logo('pc', 'screen'), h('div.lk-name', h('b', 'Jogo aberto no PC'), h('small', 'App desktop do Resenha')), on ? pill('ok', 'Ativo neste PC') : pill('off', 'Só no app desktop')),
    feats([['gamepad', 'Reconhece qualquer jogo aberto, não só os da Steam'], ['link', 'Não precisa vincular nenhuma conta'], ['lock', 'Só o nome do jogo é enviado']]),
    !on && h('p.lk-note', icon('info', 14), 'Funciona no app desktop para Windows (1.0.24 ou mais novo).'),
    ctl,
    h('div.lk-opt.sg-opt', h('span', h('b', 'Avisar quando um amigo jogar o mesmo que eu'), h('small', 'Um aviso no canto para entrar na sala dele ou chamá-lo para a sua. Não toca em "não perturbe".')), toggle(sameGameOn(), (on) => { S.prefs.sameGameAlert = on; savePrefs(); })),
    h('p.lk-note', icon('clock', 14), 'As horas só contam enquanto você está numa call (servidor ou DM, mesmo mutado). No modo invisível, só você vê o jogo, mas as horas entram na semana da galera sem seu nome.'));
}

// "Bora?" no topo do Ativo agora: os vivos dos meus servidores (com o contador) e o botão de chamar a turma
export function boraSection() {
  const list = liveIn(null);
  return h('section.an-bora', list.length > 0 && h('div.an-cap', list.length === 1 ? 'Bora' : `Bora · ${list.length}`), ...list.slice(0, 3).map(b => boraCard(b)));
}
// botão único para chamar gente para jogar (eram dois: "Bora?" e "A fim de jogar?"): abre as duas formas de chamar
export function playCta() {
  const canIntent = !myLiveIntent(), canBora = S.guilds.size > 0;
  if (!canIntent && !canBora) return null;
  return h('button.in-cta.play-cta', { type: 'button', 'aria-haspopup': 'menu', onclick: (e) => menu(e, [
    canBora && { label: 'Chamar a turma do servidor', hint: 'Agora ou mais tarde, com quem topar', icon: 'megaphone', fn: () => openBoraModal() },
    canIntent && { label: 'Chamar só quem tem o jogo', hint: 'Avisa quem joga e forma o grupo', icon: 'gamepad', fn: () => openIntentModal() }]) },
    h('span.in-ctaic', icon('megaphone', 20)), h('span.in-ctatx', h('b', 'Bora jogar?'), h('small', canIntent ? 'Chama a turma ou só quem tem o jogo' : 'Chama a turma do servidor')), icon('chevr', 16));
}
