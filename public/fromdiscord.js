// "Vindo do Discord?" (Configurações → Ajuda; checklist de concorrentes #22, item 7): como trazer o servidor e as
// conversas, onde fica cada coisa e o que muda. Texto curto, em tabelas (mantenha em dia quando um recurso mudar de lugar).
import { h, icon } from './util.js';

const MOVE = [
  ['Estrutura do servidor (canais, categorias, cargos, permissões)', 'Menu do servidor → Importar do Discord. No Discord: Configurações do servidor → Modelo de servidor → gere e copie o link.'],
  ['Emojis, figurinhas, ícone e banner', 'Menu do servidor → Importar do Discord → Adicionar o robô e trazer. O robô oficial entra sem permissão nenhuma, copia e sai na hora; figurinhas viram emojis.'],
  ['Membros e cargos', 'Importar do Discord → Gerar convite e texto, e poste no Discord. Quem entra toca em "Trazer meus cargos do Discord" (menu do servidor) e chega com os mesmos cargos (os de moderação o dono dá).'],
  ['Conversas antigas', 'Clique direito no canal (quem gerencia canais) ou + do campo de mensagem na DM → Importar conversa do Discord.'],
  ['Amigos', 'Amigos → Adicionar amigo, pelo nome de usuário de cada um aqui no Resenha.'],
];
const WHERE = [
  ['Caixa de entrada (menções)', 'Ícone no pé da barra da esquerda: Não lidas, Menções, Lembretes, Pedidos e Promoções.'],
  ['Ctrl+K (troca rápida)', 'Ctrl+K (Cmd+K no Mac) abre a busca rápida de qualquer tela: servidores, canais, pessoas e conversas, com setas e Enter (comece com # texto, ! voz, @ pessoas ou * servidores). Ctrl+Shift+F leva à busca no topo da coluna das conversas, que também acha mensagens (aceita de:, tem: e em:).'],
  ['Lembrete e salvar mensagem (Nitro)', 'Clique direito na mensagem → Me lembre disso / Salvar mensagem. De graça.'],
  ['Silenciar canal ou servidor', 'Clique direito no canal ou no ícone do servidor → Silenciar (15 min a 24 h, ou até reativar).'],
  ['Ignorar / Bloquear', 'Clique direito na pessoa. Ignorar recolhe as mensagens sem a pessoa saber.'],
  ['Soundboard', 'Na chamada, no painel de voz. Alt + teclado numérico toca os sons que você escolher.'],
  ['Atividades', 'Foguete na chamada: Watch Together, bot de música, lousa, Mesa de RPG, Chamar pra jogar.'],
  ['Clipes', 'F8 durante uma transmissão salva os últimos segundos (até 2 min, 60/120 FPS).'],
  ['Eventos, fórum e anúncios', 'Na lista de canais do servidor; os eventos aceitam vagas por função (raid, times).'],
  ['Push-to-talk e o jogo em tela cheia', 'App desktop: Configurações → Voz e vídeo. Funciona com o jogo em foco.'],
];
const DIFF = [
  ['Sem Nitro', 'Arquivos até 500 MB, transmissão em 1440p (até 120 FPS no app desktop), temas de perfil, lembretes: tudo liberado para todo mundo.'],
  ['O servidor é de vocês', 'Roda na máquina de alguém da turma. Nada é vendido nem usado para treinar IA (Privacidade e segurança → Como seus dados são tratados).'],
  ['Mensagens diretas protegidas', 'Criptografia de ponta a ponta opcional nas DMs (Privacidade e segurança).'],
  ['Avisos no celular', 'Pelo app ntfy (Configurações → Notificações → Bora? e celular). No celular, o Resenha abre no navegador e pode ser instalado na tela inicial.'],
  ['Bots', 'Ainda não há API para bots de fora; o bot de música e a Mesa de RPG já vêm junto.'],
];
const table = (rows, a, b) => h('table.fd-t', h('thead', h('tr', h('th', a), h('th', b))), h('tbody', rows.map(([x, y]) => h('tr', h('td', h('b', x)), h('td', y)))));
export function fromDiscordPage() {
  return h('div.fd',
    h('h2', 'Vindo do Discord?'),
    h('p.mut', 'O Resenha funciona do jeito que você já conhece. Aqui está como trazer a turma e onde fica cada coisa.'),
    h('h3', icon('upload', 16), ' Trazer o servidor'), table(MOVE, 'O quê', 'Como'),
    h('h3', icon('compass', 16), ' Onde fica cada coisa'), table(WHERE, 'No Discord', 'No Resenha'),
    h('h3', icon('sparkle', 16), ' O que muda'), table(DIFF, 'Diferença', 'Como é aqui'));
}
