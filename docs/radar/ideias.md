# Radar: ideias de features
Rodada de 2026-11-29 (2ª) · foco: o que o grupo mais usa (aba Jogos, soundboard) e onde quem chega trava (entrar num servidor, criar anúncio) · fontes: estatísticas de uso de 23–29/11 (15 ativos, 5 novos; Jogos e Início no topo; soundboard muito usado; funil "criar ou entrar num servidor" 40%, "criar anúncio em Jogos" 0 de 1), `docs/RECURSOS.md`, `docs/radar/decisoes.md`, rodada anterior, `docs/historico/CONCORRENTES.md` (decisões de 16/11), `docs/CHECKLIST-CONCORRENTES.md`, `docs/radar/noite-2026-11-29.md` (ideias para decidir), `git log --oneline -60`, código (`public/rail.js` addServerModal, `public/lfg.js` createModal, `public/soundboard.js`, `public/discover.js` notícias e torneios, `server/achievements.js`, `server/signup.js`, `server/onboarding.js`, `server/lobby.js`, `public/events.js` eventModal), pesquisa genérica sobre pedidos antigos de usuários do Discord.

Fora daqui de propósito: o que já está decidido no CONCORRENTES.md e no checklist (API de bots, threads/fórum, voz em vários aparelhos, ping por pessoa, vários times no evento, automod), as ideias da noite de 29/11 que esperam o dono (histórico de edições, ausente automático, avisar quando ficar online) e I1–I5, I7–I9 (rodada 1, em "Depois": mantidas abaixo sem mudança).

## Top 3 (as que eu faria primeiro)
- **I12 · Platinou! A turma fica sabendo** (M): Conquistas é uma das abas mais abertas, mas cada um só vê as suas; mostrar a platina do amigo puxa conversa e visita ao perfil, com dados que já sincronizam.
- **I14 · Pedir para entrar no servidor de um amigo** (M): ataca direto o funil de 40% em "criar ou entrar"; quem chega sem convite na mão hoje fica sem saída e desiste.
- **I10 · Som de entrada na call** (P): o soundboard é muito usado e o "som de entrada" é coisa paga no Discord; aqui sai numa tarde com o que já existe.

## Ideias

### I11 · "Virar som" a partir do chat  — valor médio · esforço P
**Para quem / quando:** alguém manda um áudio, mensagem de voz, vídeo ou clipe com uma frase marcante e a turma quer aquilo no soundboard. Hoje é preciso baixar o arquivo e subir de novo pelo "Novo som".
**Como funciona:** clique direito num áudio, mensagem de voz, vídeo ou clipe → "Virar som…". Abre o mesmo editor de trecho do soundboard já com o arquivo carregado: escolhe os até 15 s, nome e emoji, e "Meus sons" ou "Sons do servidor" (para quem pode). O som novo leva um link para a mensagem de onde veio ("de onde é esse som?").
**Encaixe no código:** `pickAudio` em `public/soundboard.js` já recebe um arquivo, decodifica e chama `trimAudio` (`public/soundtrim.js`); falta uma entrada que busca o arquivo pela URL do anexo em vez da janela de arquivos. O item entra no menu de anexos (`public/msgactions.js`/`public/media.js`) e na galeria de clipes (`public/clipsgallery.js`).
**Riscos / dúvidas:** mensagem de voz de outra pessoa virando som do servidor: avisar o autor ("Fulano fez um som com o seu áudio") ou exigir que ele não tenha bloqueado/ignorado quem fez? Anexos protegidos (E2EE) ficam de fora.

### I12 · Platinou! A turma fica sabendo  — valor alto · esforço M
**Para quem / quando:** Conquistas é uma das abas mais abertas, mas é um espelho: cada um vê só as próprias. Quando alguém fecha um jogo 100% depois de semanas, ninguém fica sabendo, a não ser que ele mande print.
**Como funciona:** na aba Conquistas, uma faixa "Da turma" no topo: platinas e conquistas raras (menos de 5% dos jogadores) dos amigos e de quem divide servidor nos últimos 30 dias, com a arte do jogo e um botão de reagir (🏆 🔥 👏). No perfil de um amigo, em cada jogo que os dois têm, "Você 64% · Fulano 100%". Opcional por servidor: quem gerencia escolhe um canal onde a platina vira um cartão automático ("Fulano platinou Hollow Knight").
**Encaixe no código:** as conquistas já sincronizam com data em `server/achievements.js` (tabela `ach_unlocks`, cálculo de `perfect` com `last_unlock`) e a regra de quem vê já existe (`canSee`, a mesma da biblioteca). A sincronização periódica pode marcar "virou 100% agora" e mandar um evento para o feed. Tela em `public/achievements.js`; o cartão no canal pode seguir o desenho dos cartões de evento (`public/events.js`). A Noite já põe conquistas na linha do tempo (`server/routes/sessions.js`), então a consulta existe.
**Riscos / dúvidas:** a primeira sincronização de quem vincula a Steam traz anos de platinas de uma vez: só contar o que foi desbloqueado depois do vínculo. Platina "informada" (PlayStation/Xbox, sem prova) aparece com o selo de informado ou fica fora do canal automático? Quem está com jogos em "Ninguém" não entra.

### I16 · Campeonato da turma (chaveamento)  — valor médio · esforço G
**Para quem / quando:** Torneios é aberto toda semana, mas os de fora quase nunca cabem no horário ou na região. A turma já faz 5v5 interno com Times e fila; falta um formato de campeonato de fim de semana entre os próprios amigos (mata-mata de duplas no CS, X1 de luta, torneio de Rocket League).
**Como funciona:** em Torneios, aba "Da turma" → "Criar campeonato": jogo, formato (mata-mata simples ou duplo), tamanho do time (1 a 5), data. Inscrição por um cartão no canal (como o evento, com Vou); no dia, "Sortear chave" monta os confrontos (pode usar a força do Times e fila para não juntar os dois mais fortes na 1ª rodada). Cada confronto tem "Entrar na sala" e quem joga marca o vencedor; a chave anda sozinha e o campeão ganha um cartão no canal e um selo no perfil por 30 dias.
**Encaixe no código:** inscrição e aviso pelo modelo de `server/events.js` (Vou, lista de espera, aviso 15 min antes); força por jogo na tabela `team_ratings` de `server/lobby.js`; salas temporárias como as do "A fim de jogar" (`server/intentmatch.js`). A aba entra em `public/discover.js` (tournamentsTab) e em `GAME_TABS` de `public/gamestabs.js`.
**Riscos / dúvidas:** é grande; fatiar em (1) chave com resultado marcado à mão, (2) inscrição pelo cartão, (3) salas por confronto. Encosta no item aprovado "vários times no mesmo evento" do checklist: fazer aquele primeiro e reaproveitar. Disputa de resultado: qualquer um dos dois lados marca, o outro pode contestar e quem organizou decide.

## Esperando o dono (rodada 1, em "Depois" no decisoes.md)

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

### I7 · Torcida na transmissão  — valor médio · esforço M
**Para quem / quando:** alguém transmitindo um lance (boss, clutch) e o resto assistindo: hoje a reação fica só na voz ou no chat ao lado, e quem joga em tela cheia não vê nada.
**Como funciona:** no quadro de uma transmissão, uma barrinha de reações rápidas (🔥 😂 😱 👏 💀 e os emojis do servidor). O emoji sobe flutuando por cima do vídeo para todos que assistem, com o nome de quem mandou, e quem transmite vê a contagem num canto. Muitas reações em poucos segundos ("a call explodiu") podem acionar o clipe automático que já existe. Opção de desligar as animações (Acessibilidade).
**Encaixe no código:** mensagens leves pela sala (mesmo caminho dos traços de `public/board.js` sobre a transmissão), desenho no quadro de `public/stage.js`; ligação com `public/autoclip.js` como mais um sinal. Para quem transmite com o jogo na frente, dá para usar a mesma janela nativa da I1.
**Riscos / dúvidas:** limite por pessoa (como a soundboard) para não cobrir o vídeo; não entrar na gravação do clipe (desenhar só na tela).

### I9 · Rivalidades do grupo  — valor médio · esforço M
**Para quem / quando:** depois do 5v5 interno (Times e fila), a resenha de "quem carrega quem" fica só na conversa; os resultados já são marcados, mas só viram a força V-D de cada um.
**Como funciona:** em Times e fila e no perfil, "Rivalidades": por jogo, quem mais ganhou jogando contra você, sua melhor dupla (mais vitórias juntos), maior sequência de vitórias do grupo e as últimas 10 partidas com os times. A página da Noite ganha "Partidas da noite" com o placar. Sem ranking geral do servidor, só comparações entre pessoas que jogaram juntas.
**Encaixe no código:** `server/lobby.js` já registra `result` e `undo_result` e guarda `team_ratings`; falta guardar cada partida (times e vencedor) numa tabela, e a tela em `public/lobby.js` e `public/nights.js` (que já monta a linha do tempo da noite).
**Riscos / dúvidas:** pode gerar provocação demais; deixar desligável por servidor. Só conta partida marcada pelo próprio Times e fila.
