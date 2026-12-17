// Ícones (SVG) da interface: I.nome é o desenho; public/util.js icon() monta o elemento.
// Três arquivos, para a abertura baixar só o que desenha: aqui, os da tela de entrar e dos avisos; em iconesapp.js, os
// pequenos e os da 1ª tela do app; em iconesmais.js, os grandes que só aparecem depois (menus, clipes, configurações).
// Ícone novo: no iconesmais.js, a não ser que apareça na 1ª tela (scripts/icones-test.mjs confere).

export const I = {
  info: { parts: ['M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Zm-1 8v7h2v-7Zm0-3v2h2V7Z'] },
  x: 'M18.4 4L12 10.4 5.6 4 4 5.6l6.4 6.4L4 18.4 5.6 20l6.4-6.4 6.4 6.4 1.6-1.6-6.4-6.4L20 5.6z',
  star: 'M12 2l3 6.3 6.9.9-5 4.8 1.3 6.9-6.2-3.3-6.2 3.3 1.3-6.9-5-4.8 6.9-.9Z',
  clock: 'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20Zm0 2a8 8 0 1 0 0 16 8 8 0 1 0 0-16Zm-1 3h2v4.6l3.2 3.2-1.4 1.4L11 12.4Z',
  upload: 'M11 15V5.8l-3.3 3.3L6.3 7.7 12 2l5.7 5.7-1.4 1.4L13 5.8V15Zm-6 2h14v4H5Z',
  screen: 'M3 4h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-7v2h3v2H7v-2h3v-2H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm1 2v9h16V6Z',
  chevdown: 'M6.3 8.3 12 14l5.7-5.7 1.4 1.4-7.1 7.1-7.1-7.1Z',
  invite: 'M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0v1H2Zm17-12h2v3h3v2h-3v3h-2v-3h-3v-2h3Z', // pessoa com +
  check: 'm9 16.2-3.5-3.5L4 14.1 9 19 20 8l-1.4-1.4Z',
  eyeoff: 'M2.3 3.7 3.7 2.3l18 18-1.4 1.4-3.2-3.2A11.7 11.7 0 0 1 12 20C7 20 2.7 16.9 1 12.5a12.4 12.4 0 0 1 4-5.2Zm7.4 7.4a2.5 2.5 0 0 0 3.2 3.2ZM12 5c5 0 9.3 3.1 11 7.5a12.6 12.6 0 0 1-2.9 4.3l-3.6-3.6A5 5 0 0 0 11.8 7.5L9 4.7A12 12 0 0 1 12 5Z',
  phone: 'M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1Z',
  refresh: 'M12 4a8 8 0 0 1 7.4 5H17a1 1 0 1 0 0 2h4a1 1 0 0 0 1-1V6a1 1 0 1 0-2 0v1.4A10 10 0 0 0 2.1 10.6a1 1 0 0 0 2 .3A8 8 0 0 1 12 4Zm9 8.5a1 1 0 0 0-1.1.9A8 8 0 0 1 4.6 15H7a1 1 0 1 0 0-2H3a1 1 0 0 0-1 1v4a1 1 0 1 0 2 0v-1.4a10 10 0 0 0 17.9-3.2 1 1 0 0 0-.9-1.1Z',
  eye: 'M12 5C7 5 2.7 8.1 1 12.5 2.7 16.9 7 20 12 20s9.3-3.1 11-7.5C21.3 8.1 17 5 12 5Zm0 12.5a5 5 0 1 1 0-10 5 5 0 0 1 0 10Zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  lock: 'M18 8h-1V6A5 5 0 0 0 7 6v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2Zm-6 9a2 2 0 1 1 0-4 2 2 0 0 1 0 4Zm3.1-9H8.9V6a3.1 3.1 0 0 1 6.2 0v2Z',
  chevl: 'M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12Z',
  chevr: 'M8.6 16.6 10 18l6-6-6-6-1.4 1.4 4.6 4.6Z',
  warn: 'M1 21h22L12 2Zm12-3h-2v-2h2Zm0-4h-2v-4h2Z',
};
