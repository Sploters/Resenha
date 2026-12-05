// Quando a interface é a do celular: tela estreita (até 640 px) ou celular deitado (até 500 px de altura com tela de
// toque). Deitado, a largura passa de 640 e antes caía no layout do computador, com botões de 30 px e a lista de canais
// apertada ao lado. O mesmo critério está nos @media do CSS: (max-width: 640px), (max-height: 500px) and (pointer: coarse).
// No computador (mouse) nada muda, mesmo numa janela baixa.
export const PHONE_MQ = '(max-width: 640px), (max-height: 500px) and (pointer: coarse)';
export const phoneMq = typeof matchMedia === 'function' ? matchMedia(PHONE_MQ) : { matches: false, addEventListener() { }, removeEventListener() { } };
export const isPhone = () => phoneMq.matches;
