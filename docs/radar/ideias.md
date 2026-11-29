# Radar: ideias de features
Rodada de 2026-11-29 · foco: amplo (jogar junto, chamadas, transmissão, RPG de mesa, clipes) · fontes: `docs/RECURSOS.md`, `docs/radar/decisoes.md` (vazio), `docs/historico/CONCORRENTES.md` (decisões de 16/11), `docs/CHECKLIST-CONCORRENTES.md`, `git log --oneline -60`, código (`public/userbar.js` atividades, `public/board.js`, `server/rpg.js`/`public/rpg.js`, `server/lobby.js`, `server/routes/sessions.js` noites e pérolas, `desktop/helper.js` + `native/lc-audio/src/serve.rs` toast), pesquisa genérica sobre pedidos antigos de usuários do Discord.

Fora daqui de propósito (já decidido no CONCORRENTES.md ou no checklist): API de bots, threads/fórum, voz em vários aparelhos, ping por pessoa/modo competitivo, vários times no evento e "chamar quem falta", automod, E2EE em grupo, "O que eu perdi?" (está em "a decidir").

## Top 3 (as que eu faria primeiro)
- **I6 · Sino na sala de voz** (P): resolve o "tem alguém aí?" de todo dia sem ninguém precisar chamar; dá para fazer numa tarde com o que já existe (estado de voz, notify, ntfy).
- **I1 · Quem está falando, por cima do jogo** (G): o maior buraco para quem joga em tela cheia; o programa nativo já desenha uma janela por cima do jogo (aviso do clipe).
- **I2 · Desenha e adivinha na lousa** (M): transforma a lousa, hoje pouco usada, num jogo de festa para a call; tudo roda na sala, sem serviço de fora.

## Ideias

### I1 · Quem está falando, por cima do jogo  — valor alto · esforço G
**Para quem / quando:** a turma jogando em tela cheia na call. Hoje não dá para saber quem falou ("quem disse 'cuidado'?") nem ver que alguém entrou ou saiu da sala sem dar alt+tab.
**Como funciona:** no app desktop, Configurações → Voz e vídeo → "Mostrar por cima do jogo": uma faixa pequena num canto (escolhido pela pessoa) com os avatares de quem está na sala, aceso quando a pessoa fala, e avisos curtos de entrou/saiu/começou a transmitir. Opção "só quem está falando" para ficar mínimo. Some sozinho quando a Resenha está na frente.
**Encaixe no código:** `native/lc-audio/src/toast.rs` e a operação `toast` de `serve.rs` já abrem uma janela nativa por cima do jogo e fora da captura; daria uma operação nova (`overlay` com a lista de avatares/estado de fala) que o `desktop/helper.js` alimenta. Quem fala já é conhecido no app (indicador de fala de `public/voice.js`/`public/side.js`); o desktop só repassa por IPC no máximo umas 10 vezes por segundo.
**Riscos / dúvidas:** tela cheia exclusiva (DirectX) não deixa janela por cima, só em janela sem borda; anti-cheat costuma tolerar janela por cima (não é injeção), mas é bom avisar. Custo de CPU precisa ser medido (o pico em Modo leve ajuda). Começar só com quem fala, sem chat.

### I2 · Desenha e adivinha na lousa  — valor alto · esforço M
**Para quem / quando:** noite em que metade do grupo não tem o jogo da vez, ou o intervalo entre partidas; o grupo hoje sai para um site de fora para jogar isso.
**Como funciona:** nas Atividades (foguete), "Desenha e adivinha". Abre a lousa; na vez de cada um, ele escolhe entre 3 palavras e desenha por 80 s; os outros chutam no chat da sala. Quem acerta ganha pontos (mais rápido, mais pontos), a mensagem que acerta não aparece para os outros ("Fulano acertou!"), e chute quase certo mostra "tá perto". No fim, placar e o desenho mais engraçado vai para o chat como imagem. Pacotes de palavras: geral, jogos, memes do servidor (lista editável por quem gerencia o servidor).
**Encaixe no código:** `public/board.js` (traços já sincronizados pela sala, `ROOM_ACT`), a entrada nova em `activityEntries()` de `public/userbar.js`, estado da rodada na memória da sala como o `acts.lobby` de `server/lobby.js` (mesmo modelo: some quando a sala esvazia). O servidor guarda a palavra e confere os chutes antes de repassar a mensagem do chat da sala.
**Riscos / dúvidas:** a palavra não pode chegar a quem chuta (só o servidor e quem desenha). Lista de palavras em PT-BR precisa ser montada (umas 500). Bloquear borracha/limpar para quem não está desenhando.

### I3 · "Quem disse isso?" com as pérolas  — valor médio · esforço P
**Para quem / quando:** o mural de pérolas cresce e ninguém volta lá; na call, dá um minijogo de 5 minutos que puxa história do grupo.
**Como funciona:** nas Atividades, "Quem disse isso?". O app mostra uma pérola do servidor sem o nome (e sem a data), cada um da sala vota em quem disse entre 4 opções (o autor e 3 membros que falaram naquela época); depois de todos votarem, revela o autor, a data e o link para a noite em que foi dito. 10 rodadas, placar no fim.
**Encaixe no código:** pérolas em `server/routes/sessions.js` (`GET /api/guilds/:id/pearls`, já filtrado pelos canais que a pessoa vê); rodada na memória da sala como o lobby; tela parecida com a de enquete (`public/polls.js`). Link para a noite via `public/nights.js`.
**Riscos / dúvidas:** só usar pérolas de canais que **todos** da sala veem; pérola de quem saiu do servidor ou pediu para não aparecer fica de fora. Precisa de umas 15 pérolas para valer a pena (abaixo disso, a entrada fica apagada explicando).

### I4 · Mapa tático na Mesa de RPG  — valor alto · esforço G
**Para quem / quando:** combate na mesa: hoje fichas, iniciativa e inimigos estão lá, mas "onde cada um está" fica na cabeça do mestre ou numa lousa à parte, sem ligação com as fichas.
**Como funciona:** aba "Mapa" na Mesa. O mestre sobe uma imagem (ou usa uma cena já preparada), liga a grade e ajusta o tamanho do quadrado. Cada ficha e cada inimigo revelado vira um token com avatar e barra de vida (respeitando o modo de vida escondido/narrativo); jogador arrasta só o próprio token, mestre arrasta tudo. Régua de distância em quadrados/metros, névoa que o mestre vai revelando com o pincel, e o token de quem está no turno pisca.
**Encaixe no código:** fichas, inimigos, iniciativa e permissões já estão em `server/rpg.js` (`view()` decide o que cada um vê); imagem pelas cenas (`scene.save`, `imgUrl`). Desenho e zoom podem reaproveitar a lógica de `public/board.js` (coordenadas de 0 a 1, zoom e arrastar). Operações novas `map.*` no mesmo `RPG_STATE`.
**Riscos / dúvidas:** é grande; dá para fatiar em (1) imagem + tokens arrastáveis, (2) grade e régua, (3) névoa. A névoa não pode ir para o jogador como "imagem inteira com uma camada por cima" (dá para espiar): o servidor manda só o que foi revelado.

### I5 · "Anteriormente na campanha" e a próxima sessão  — valor médio · esforço M
**Para quem / quando:** começo de cada sessão de RPG, quando ninguém lembra o que aconteceu duas semanas atrás; e o "quando é a próxima?" que se perde no chat.
**Como funciona:** ao abrir a mesa numa sala, o mestre vê um rascunho de "Anteriormente…" montado da última sessão: missões novas/concluídas, decisões, cenas mostradas, críticos e falhas críticas, inimigos derrotados. Ele edita e mostra para todos como uma cena (e posta no canal de cenas da campanha). No fim da sessão, botão "Marcar a próxima" abre o evento já preenchido (nome da campanha, sala, quem jogou) e o cartão do evento fica no topo da mesa.
**Encaixe no código:** diário e registro já existem (`T.journal`, `log()` com `crit`/`fumble` em `server/rpg.js`); o corte "última sessão" pode usar `voice_sessions` (`server/routes/sessions.js`). Evento via o formulário de `public/events.js` com campos preenchidos, como o Bora já faz para "outro dia".
**Riscos / dúvidas:** nada de IA: é um resumo por regras, então o texto fica de lista; o mestre precisa revisar. Guardar a ligação mesa ↔ evento para o "Entrar na sala" levar à sala certa.

### I6 · Sino na sala de voz ("me avise quando tiver gente")  — valor alto · esforço P
**Para quem / quando:** o amigo que quer jogar mas não quer ficar sozinho na sala nem chamar ninguém; hoje ele fica abrindo o app para ver se a call encheu.
**Como funciona:** clique direito numa sala de voz (ou o sino ao passar o mouse) → "Me avise quando…": tiver 2+ pessoas, tiver 3+ pessoas, ou uma pessoa específica entrar (também no clique direito de um amigo: "Avisar quando entrar numa call"). Vale até o fim do dia ou uma vez só. O aviso chega com som e, com o app fechado, pelo ntfy; tocar abre a sala. Respeita "não perturbe".
**Encaixe no código:** o servidor já sabe quem entra em cada sala (estado de voz que alimenta `public/side.js`); uma tabela pequena de pedidos e um gancho na entrada da sala. Aviso com `notify` no app e `server/push.js` (ntfy) como o Bora; o menu entra em `public/chmenu.js`/`public/usermenu.js`.
**Riscos / dúvidas:** "avisar quando Fulano entrar" só para quem pode ver Fulano em voz (mesmas regras de presença/invisível/bloqueio). Limitar avisos por hora para não virar spam quando alguém entra e sai.

### I7 · Torcida na transmissão  — valor médio · esforço M
**Para quem / quando:** alguém transmitindo um lance (boss, clutch) e o resto assistindo: hoje a reação fica só na voz ou no chat ao lado, e quem joga em tela cheia não vê nada.
**Como funciona:** no quadro de uma transmissão, uma barrinha de reações rápidas (🔥 😂 😱 👏 💀 e os emojis do servidor). O emoji sobe flutuando por cima do vídeo para todos que assistem, com o nome de quem mandou, e quem transmite vê a contagem num canto. Muitas reações em poucos segundos ("a call explodiu") podem acionar o clipe automático que já existe. Opção de desligar as animações (Acessibilidade).
**Encaixe no código:** mensagens leves pela sala (mesmo caminho dos traços de `public/board.js` sobre a transmissão), desenho no quadro de `public/stage.js`; ligação com `public/autoclip.js` como mais um sinal. Para quem transmite com o jogo na frente, dá para usar a mesma janela nativa da I1.
**Riscos / dúvidas:** limite por pessoa (como a soundboard) para não cobrir o vídeo; não entrar na gravação do clipe (desenhar só na tela).

### I8 · Apelido e nota só seus  — valor médio · esforço P
**Para quem / quando:** aquele amigo que troca de nome todo mês, ou o cara do servidor que você nunca lembra quem é ("primo do João, joga de suporte"). Pedido antigo de usuários do Discord (apelidos para amigos).
**Como funciona:** no perfil de qualquer pessoa, "Nota" (texto livre) e "Apelido para você". O apelido aparece no lugar do nome em todo lugar só para você (com o nome real ao passar o mouse); a nota aparece no cartão de perfil. Sincroniza entre aparelhos.
**Encaixe no código:** guardar nas configurações da conta (`S.prefs`, que já sincronizam via `SETTINGS_UPDATE`) e aplicar em `nameOf` (`public/state.js`), que já é o ponto único dos nomes. Campo no cartão de perfil (`public/card.js`).
**Riscos / dúvidas:** decidir a ordem: apelido seu > apelido do servidor > nome. Não aplicar em menções que você escreve (o texto enviado continua com o id).

### I9 · Rivalidades do grupo  — valor médio · esforço M
**Para quem / quando:** depois do 5v5 interno (Times e fila), a resenha de "quem carrega quem" fica só na conversa; os resultados já são marcados, mas só viram a força V-D de cada um.
**Como funciona:** em Times e fila e no perfil, "Rivalidades": por jogo, quem mais ganhou jogando contra você, sua melhor dupla (mais vitórias juntos), maior sequência de vitórias do grupo e as últimas 10 partidas com os times. A página da Noite ganha "Partidas da noite" com o placar. Sem ranking geral do servidor, só comparações entre pessoas que jogaram juntas.
**Encaixe no código:** `server/lobby.js` já registra `result` e `undo_result` e guarda `team_ratings`; falta guardar cada partida (times e vencedor) numa tabela, e a tela em `public/lobby.js` e `public/nights.js` (que já monta a linha do tempo da noite).
**Riscos / dúvidas:** pode gerar provocação demais; deixar desligável por servidor. Só conta partida marcada pelo próprio Times e fila.
