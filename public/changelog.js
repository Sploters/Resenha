// Novidades: o que mudou no mês, mostrado uma vez para cada pessoa (fica gravado na conta, vale em todos os aparelhos) e
// guardado em Configurações -> Novidades.
// UMA EDIÇÃO POR MÊS (id 'AAAA-MM'). Não abre sozinha: fica em Configurações → Novidades e no menu do perfil. Durante o mês, acrescente na
// edição do mês só o que a pessoa nota e usa (recurso novo, mudança de comportamento, algo de privacidade), em poucas
// palavras; correções, ajustes de desempenho e detalhes NÃO entram. Mire em 8-12 itens por mês, agrupados por "sec".
// "try" liga o botão "Experimentar" a uma ação registrada pelo app (setNewsActions, public/userbar.js newsActions).
import { h, icon } from './util.js';
import { S, modal, savePrefs } from './state.js';

export const NEWS = [
  {
    id: '2026-11', title: 'Novembro de 2026',
    items: [
      { sec: 'Visual', i: 'palette', t: 'Resenha 2.0', d: 'Grafite com azul elétrico e a fonte Geist. No servidor: capa nova, botão para entrar na call de quem já está lá e contador de mensagens não lidas em cada canal. Prefere como era? Aparência → Layout → Visual clássico.', try: 'appearance' },
      { sec: 'Visual', i: 'sparkle', t: 'Mais fácil para quem está começando', d: 'Botão "Criar uma conta" na entrada, "Adicionar um servidor" que pergunta se você quer criar ou entrar com convite, nomes embaixo dos ícones do servidor e da chamada, um guia de primeiros passos no servidor novo e os botões da chamada sempre à vista numa sala só de voz.' },
      { sec: 'Visual', i: 'devphone', t: 'Celular', d: 'Barra embaixo com Servidores, Amigos, Jogos, Caixa de entrada e Você, como nos apps.' },
      { sec: 'Jogar com a turma', i: 'megaphone', t: 'Bora?', d: 'Chame a turma do servidor para jogar ou só resenhar, agora ou mais tarde, com o contador de quem topou ao vivo. Fica no "+" da barra dos servidores.', try: 'bora' },
      { sec: 'Jogar com a turma', i: 'bell', t: 'Sino nas salas de voz', d: 'Não quer ficar sozinho na call? Clique com o botão direito numa sala → Me avise quando… (2+ a 5+ pessoas), ou numa pessoa → Avisar quando entrar numa call. Vale uma vez, e chega no celular se você configurou.' },
      { sec: 'Jogar com a turma', i: 'gamepad', t: 'Seção Jogos', d: 'Procurar jogadores com conversa em cada anúncio, "A fim de jogar" que forma o grupo sozinho e as suas Conquistas.', try: 'lfg' },
      { sec: 'Jogar com a turma', i: 'users', t: 'Ativo agora', d: 'O que cada amigo está jogando, quem está em chamada e o que você perdeu. Se adapta a você: quem está chegando vê os primeiros passos; quem já usa, só o que está rolando (dá para escolher no ⋯).' },
      { sec: 'Jogar com a turma', i: 'eye', t: 'Seu jogo do PC aparece para a turma', d: 'O jogo que você abre no PC aparece para seus amigos e para quem está nos seus servidores, inclusive no Ativo agora. A opção de esconder saiu; para não aparecer, use o status Invisível.' },
      { sec: 'Jogar com a turma', i: 'screen', t: 'Jogar junto', d: 'Na sua transmissão, até 3 amigos entram como jogador 2, 3 e 4, com controle, teclado ou mouse que você libera.' },
      { sec: 'Transmissão e clipes', i: 'screen', t: 'Transmissão de jogos', d: 'Pela placa de vídeo até 120 FPS, só a janela e o áudio do jogo. O Modo leve deixa mais folga para o jogo.', try: 'stream' },
      { sec: 'Transmissão e clipes', i: 'clip', t: 'Clipes', d: 'F8 salva os últimos segundos (até 2 min, 60 ou 120 FPS), no seu aparelho. Corte, mande para o servidor e veja os Clipes da semana.', try: 'clipsettings' },
      { sec: 'Transmissão e clipes', i: 'play', t: 'Watch Together e música', d: 'Vídeos do YouTube em Full HD, sincronizados, com playlists. E um bot de música na sala de voz.' },
      { sec: 'Servidores', i: 'sparkle', t: 'Central de boas-vindas', d: 'Quem entra vê a apresentação, as regras e perguntas que já dão os cargos certos. Configure em Configurações do servidor → Boas-vindas.' },
      { sec: 'Servidores', i: 'voice', t: 'Salas de voz para raid', d: 'Limite de pessoas e senha na sala, pedir a vez com fila, sussurro para algumas pessoas ou um cargo e o orador prioritário, que abaixa as outras vozes enquanto fala. Clique direito no botão da mão, na chamada.' },
      { sec: 'Servidores', i: 'users', t: 'Times na mesma call', d: 'Clique direito na sala → Separar por times: azul e vermelho na mesma sala, e um time não ouve, não vê a transmissão e não ouve o soundboard do outro. Quem está sem time ouve todo mundo.' },
      { sec: 'Servidores', i: 'calendar', t: 'Eventos com funções', d: 'Vagas por função (tanque, cura, rotas do LoL, Valorant…), lista de espera que sobe sozinha quando abre vaga, evento que se repete toda semana e, na hora, "Chamar quem falta" para avisar quem confirmou e não entrou na sala.' },
      { sec: 'Servidores', i: 'compass', t: 'Vindo do Discord?', d: 'Configurações → Ajuda tem um guia: como trazer o servidor e as conversas, onde fica cada coisa e o que muda. E a denúncia de mensagem agora vai com o motivo para a moderação.', try: 'fromdiscord' },
      { sec: 'Servidores', i: 'upload', t: 'Vindo do Discord?', d: 'Cole o link do modelo do seu servidor do Discord e os cargos, categorias, canais e permissões entram aqui. Menu do servidor → Importar estrutura do Discord.' },
      { sec: 'Servidores', i: 'calendar', t: 'Mais coisas no servidor', d: 'Eventos com aviso antes da hora, Wishlist da turma, aba Arquivos, canais de galeria e documento e permissões por categoria.' },
      { sec: 'Conversas', i: 'clock', t: 'Me lembre disso', d: 'Clique direito numa mensagem → Me lembre disso: ela volta para você na hora escolhida (e no celular, se o app estiver fechado). Os lembretes ficam na Caixa de entrada → Lembretes. E no + do campo: Enviar mais tarde, para a mensagem sair sozinha na hora marcada. Também dá para silenciar um canal ou servidor por um tempo, direto no clique direito.' },
      { sec: 'Conversas', i: 'moon', t: 'Silêncio do seu jeito', d: 'Horário de silêncio todo dia (Configurações → Notificações) e Ignorar alguém (as mensagens ficam recolhidas, sem aviso, e a pessoa não fica sabendo).', try: 'notifications' },
      { sec: 'Conversas', i: 'pin', t: 'Salvar, marcar como não lida e link', d: 'No clique direito da mensagem: Salvar mensagem (fica na Caixa de entrada → Lembretes), Marcar como não lida e Copiar link da mensagem, que abre direto nela.' },
      { sec: 'A turma', i: 'star', t: 'A semana, o Rewind e A Noite', d: 'O que a turma jogou na semana, a retrospectiva do mês e do ano e as noites que viraram história.' },
      { sec: 'Voz e privacidade', i: 'mic', t: 'Voz', d: 'Filtro "Só a minha voz", efeitos de voz, push-to-talk com o jogo em foco e o microfone que volta sozinho se cair. No soundboard, qualquer áudio vira som: você escolhe o trecho no próprio app. Pelo endereço do site, a chamada funciona sem VPN em qualquer internet: voz, câmera e transmissão de tela (com o som).', try: 'voice' },
      { sec: 'Voz e privacidade', i: 'lock', t: 'Privacidade', d: 'Conversas diretas protegidas de ponta a ponta, e você escolhe quem pode te ligar e quem vê seu status.', try: 'privacy' },
    ],
  },
];

let actions = {};
export const setNewsActions = (a) => { actions = a; };
const latest = () => NEWS[0]?.id;

function card(it, close) {
  const go = it.try && actions[it.try];
  return h('div.newsitem', h('span.newse', it.i ? icon(it.i, 22) : it.e), h('div.newst', h('b', it.t), h('p', it.d)),
    go && h('button.btn.sm', { onclick: () => { close?.(); setTimeout(() => go(), 50); } }, 'Experimentar'));
}

// itens agrupados pelo tema (sec): um título pequeno quando o tema muda
const list = (items, close) => h('div.newslist', items.flatMap((it, i) => [it.sec && it.sec !== items[i - 1]?.sec && h('h4.newssec', it.sec), card(it, close)]).filter(Boolean));

// janela de novidades de uma atualização (a mais nova, por padrão)
export function openNews(id = latest()) {
  const n = NEWS.find(x => x.id === id) || NEWS[0]; if (!n) return;
  markSeen();
  let m;
  const close = () => m?.close();
  const body = h('div.newsbody', h('p.newsintro', `O que chegou em ${n.title.toLowerCase()}:`), list(n.items, close));
  m = modal(`Novidades — ${n.title}`, null, body, [{ label: 'Ver todas as novidades', cls: 'link', fn: () => { setTimeout(() => actions.settings?.(), 50); } }, { label: 'Legal!', cls: 'green' }], { width: '620px' });
}
export function markSeen() { if (S.prefs.newsSeen !== latest()) { S.prefs.newsSeen = latest(); savePrefs(); } }

// chamado depois que as preferências da conta chegam: as Novidades não abrem mais sozinhas (ficam em Configurações →
// Novidades e no menu do perfil)
export function maybeShowNews() { }

// página em Configurações
export function newsPage() {
  markSeen();
  return h('div.newspage', h('h2', 'Novidades'),
    ...NEWS.map(n => h('div.newsrel', h('h3', n.title), list(n.items, () => document.querySelector('#settings .close')?.click()))));
}
