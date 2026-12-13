// "Entrar na partida": abre a Steam direto no grupo de jogo (lobby) ou no servidor do amigo. O servidor só manda `join`
// na atividade da Steam quando a própria Steam diz que dá para entrar (perfil público, grupo aberto ou servidor de um jogo
// que aceita o "conectar"; server/integrations/steam.js). Sem isso, nada de botão: LoL, Valorant, Fortnite, partida
// oficial e perfil privado não mostram nada. Só no PC (o celular não abre jogo de PC).
// No navegador: link steam:// direto. No app de PC: ele só abre http(s) no navegador do sistema, então passa pela página
// /api/steam/entrar, que manda para a Steam.
import { h, icon } from './util.js';
import { S, toast } from './state.js';
import { nativeApp } from './pwa.js';
import { touchOnly } from './phone.js';

const pcOnly = () => !nativeApp() && !touchOnly(); // celular/tablet só de toque: não (mesma regra do resto da interface)
export const joinOf = (uid) => { for (const a of S.activities?.values() || []) if (a.user_id === uid && a.join?.app) return a; return null; };
const steamUrl = (j) => (j.lobby ? `steam://joinlobby/${j.app}/${j.lobby}/${j.sid}` : `steam://connect/${j.server}`);
const pageUrl = (j) => '/api/steam/entrar?' + new URLSearchParams(j.lobby ? { app: j.app, lobby: j.lobby, sid: j.sid } : { app: j.app, server: j.server });

// botão (ou null). cls: classes extras ('.sm' nos cartões pequenos)
export function joinBtn(uid, cls = '') {
  const a = joinOf(uid); if (!a || !pcOnly()) return null;
  const j = a.join, desk = !!window.lcDesktop;
  return h('a.btn.joingame' + cls, {
    href: desk ? pageUrl(j) : steamUrl(j), ...(desk ? { target: '_blank', rel: 'noopener noreferrer' } : {}),
    title: `Abre a Steam e entra na partida de ${a.game?.title || 'jogo'} (precisa ter o jogo; partida só para amigos pede amizade na Steam)`,
    onclick: (e) => {
      e.stopPropagation();
      if (desk) return;
      // navegador sem a Steam instalada: o link não faz nada; sem a janela perder o foco em 2,5 s, avisa
      let left = false; const off = () => { left = true; }; window.addEventListener('blur', off, { once: true });
      setTimeout(() => { window.removeEventListener('blur', off); if (!left && document.hasFocus()) toast('Se a Steam não abriu, confira se ela está instalada neste PC.'); }, 2500);
    },
  }, icon('gamepad', 14), 'Entrar na partida');
}
