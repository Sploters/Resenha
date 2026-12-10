// Portão do controle remoto e do "jogar junto" (public/remote.js, ~40 KB): a abertura do app só leva isto. O resto baixa
// quando é usado: evento do servidor (REMOTE_*, PERF_HOST*), pedir para jogar, abrir Jogadores ou Desempenho. Antes de
// baixar não há sessão nenhuma, então as leituras respondem "nada" (sem controle, sem jogadores, sem pedidos).
// remoteCtx: o contexto que o app passa (initRemote); o remote.js usa o mesmo objeto.
import { lazy } from './lazy.js';

export const remoteCtx = {};
export const initRemote = (c) => { Object.assign(remoteCtx, c); };
const R = lazy('remote', () => import('./remote.js'));
let chain = Promise.resolve();
// eventos em ordem: o primeiro baixa o módulo, os seguintes esperam por ele
export function onRemoteEvent(t, d) { chain = chain.then(() => R.load()).then(m => m.onRemoteEvent(t, d), () => { }); }
export const remoteReconnected = () => { R.m?.remoteReconnected(); };
export const controlling = (uid) => !!R.m?.controlling(uid);
export const myPlay = (uid) => R.m?.myPlay(uid) || null;
export const playersOf = (uid) => R.m?.playersOf(uid) || [];
export const playRequests = () => R.m?.playRequests() || [];
export const requestPlay = (uid) => R.call('requestPlay', uid);
export const leavePlay = (uid) => R.call('leavePlay', uid);
export const stopControl = () => R.call('stopControl');
export const openPlayers = (o) => R.call('openPlayers', o);
export const openPerf = (uid) => import('./perfpanel.js').then(m => m.openPerf(uid));
