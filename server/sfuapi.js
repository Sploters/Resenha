// O SFU que o app usa: no processo da voz (server/voz.js, IPC: server/sfuproxy.js) quando o app roda como filho dele,
// ou no mesmo processo (server/sfu.js) com `node server/index.js` sozinho (desenvolvimento e testes).
// LC_VOZ_SOCK: a voz roda no próprio container e o app conecta por um socket (server/vozcanal.js)
const split = !!process.env.LC_VOZ_SOCK || (process.env.LC_VOZ_IPC === '1' && typeof process.send === 'function');
const impl = split ? await import('./sfuproxy.js') : await import('./sfu.js');
const none = () => null;
export const sfuSplit = split;
export const { startSfu, sfuEnabled, sfuJoin, sfuLeave, sfuModerate, sfuDropVideo, sfuSetTeams, sfuRequest, sfuAttachRtp, sfuAttachNative, sfuLoad, sfuWorkers, sfuEvents, onSfuEvent, sfuLastVoice } = impl;
// só no modo separado (no mesmo processo não há o que retomar: reiniciar o app derruba as chamadas, como antes)
export const sfuRestore = impl.sfuRestore || (async () => null);
export const sfuAdopt = impl.sfuAdopt || none;
export const sfuSnapshot = impl.sfuSnapshot || (async () => null);
export const sfuRtpAdopt = impl.sfuRtpAdopt || (async () => null);
export const sfuRtpDrop = impl.sfuRtpDrop || none;
