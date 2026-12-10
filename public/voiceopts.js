// Opções da voz que as telas da abertura mostram (Configurações, barra da transmissão, medidor de ping) sem precisar da
// voz inteira: public/voice.js (com voicemic.js e voicegov.js, ~110 KB) só baixa depois da primeira tela (gateway.js
// loadVoice). voice.js e voicemic.js reexportam daqui.

export const NOISE_MODES = {
  off: 'Nenhuma',
  standard: 'Padrão (navegador)',
  rnnoise: 'Alta — RNNoise (IA)',
  gtcrn: 'Máxima — GTCRN (IA, mais pesado)',
};
// método de captura (Configurações > Transmissão): 'auto' escolhe entre WGC e DXGI pelo que a captura entrega de verdade;
// 'wgc'/'dxgi' forçam um; 'chromium' nunca usa o programa nativo; 'classic' = o caminho da versão anterior (só WGC).
export const CAPTURE_METHODS = { auto: 'Automático', wgc: 'Forçar WGC', dxgi: 'Forçar DXGI', chromium: 'Forçar Chromium', classic: 'Clássico (versão anterior)' };
export const captureMode = (prefs) => (CAPTURE_METHODS[prefs?.captureMethod] ? prefs.captureMethod : 'auto');
export const VOICE_BITRATES = [['auto', 'Automático'], [32, '32 kbps'], [64, '64 kbps'], [128, '128 kbps'], [256, '256 kbps'], [384, '384 kbps']];
