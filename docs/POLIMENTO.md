# Polimento: números de partida (etapa 1)

Medido em 16/12/2026, antes de mexer em qualquer coisa. Cada etapa seguinte compara com esta tabela.
O PC usado tem uma placa AMD com driver de 2022. Tudo roda sem janela na tela: o navegador é headless e o app de PC fica fora da tela (`desktop/testhide.js`).
"CPU 4x" quer dizer a página desacelerada 4 vezes, simulando um PC fraco.

## Abrir

| O quê | Número | Como |
|---|---|---|
| Site em produção, 1ª visita (tela de entrar) | 1ª resposta 85 ms, 1ª pintura 128 ms, pronta 224 ms | `scripts/medir-abertura-producao.mjs` |
| App logado (servidor de teste local) | pronto em 313 ms; com CPU 4x, 1261 ms | `scripts/perf-open.mjs` |
| App de PC, processo novo até a tela de entrar | 540 ms (a 1ª abertura do PC: 1,6 s) | `scripts/desktop-firstjoin-bench.mjs` |
| App de PC já logado, recarregar até os servidores na tela | 244 ms | idem |

## Tamanho baixado na 1ª visita

| O quê | Número |
|---|---|
| Tela de entrar (produção) | 303 KB em 16 arquivos |
| App logado | 0,7 a 0,8 MB em 55 a 57 arquivos |
| Código JS carregado na abertura | 1,4 a 1,6 MB (descomprimido); só 21% é usado na 1ª tela |
| CSS carregado na abertura | 728 KB (descomprimido); só 3 a 4% é usado na 1ª tela |

## Trocar de canal e de servidor

Tempo do clique até as mensagens na tela (igual à telemetria `channel_switch`).
Script: `scripts/medir-etapa1.mjs`; a linha "em chamada" sai de `scripts/perf-switch.mjs`.

| O quê | CPU normal | CPU 4x |
|---|---|---|
| Trocar de canal, sem chamada | 33 ms | 163 ms |
| Trocar de servidor, sem chamada | 34 ms | 158 ms |
| 1ª visita a um canal (busca no servidor) | 384 ms | — |
| Trocar de canal em chamada, assistindo uma transmissão | — | 341 ms (palco: 368 ms) |
| Entrar na voz | — | 1ª vez 1175 ms; 2ª vez 423 ms |

**Entrar na chamada no app de PC.** Logo ao abrir, leva 12,7 s neste PC. Esperando 20 s depois de abrir, leva 276 ms.
- A demora vem da placa de vídeo: ela leva cerca de 14 s para dizer ao Chromium quais codificadores de vídeo tem, e a entrada espera essa resposta.
- A tela não trava enquanto isso (maior trava: 169 ms).
- **18/12:** agora leva 5,3 s (antes 12,7 s; `scripts/desktop-firstjoin-bench.mjs`, entrando logo ao abrir, uma rodada de cada). Duas mudanças no app de PC: ele não pergunta mais pelo codificador HEVC, que o Resenha não usa, e com isso a placa responde em 7 s em vez de mais de 10 s; e a pergunta sai já no `preload`, antes de a página carregar e do login. O que sobra é a placa respondendo pelo H.264, que a transmissão usa. Sem essa resposta, cada passo da conexão de voz trava a tela por até 3 s, então a entrada continua esperando por ela.

## Memória e CPU

CPU em % de um núcleo.

| O quê | Memória | CPU |
|---|---|---|
| App de PC parado, canal com 300 mensagens | 460 MB | 0,2% |
| App de PC em chamada de 2 pessoas, uma falando | 758 MB | 22,3% |
| Navegador parado | heap 6,1 MB | 0,1% |
| Navegador em chamada | — | 1% |
| Navegador assistindo 1080p60, direto | — | 2% |
| Navegador assistindo 1080p60, pelo túnel | — | 9,4% |
| Navegador transmitindo 1080p60 | — | 16% |

Na chamada do app de PC, a CPU vai quase toda para a página: 17,4%. Também abre um processo de captura de vídeo de 102 MB, mesmo sem câmera ligada.

Scripts: `desktop-weight-bench.mjs` (`CALL=1` para medir em chamada) e `weight-bench.mjs`.

**Não medido: app de PC em chamada com um jogo aberto.**
- Neste PC não há jogo que rode sem janela.
- Abrir um jogo poria uma janela na tela de quem usa o PC, e isso não pode.
- Esse número tem de vir de uso real.

## Atraso da voz

Chamada de 2 pessoas pelo SFU, em rede local, medida em `scripts/medir-etapa1.mjs`:
- espera no buffer de quem ouve: 22 a 31 ms;
- variação (jitter): 2 ms;
- pacotes perdidos: 0;
- atraso estimado da boca ao ouvido: 62 a 71 ms, mais metade do ping de cada pessoa até o servidor.

A estimativa soma buffer, quadro Opus de 20 ms, cerca de 20 ms de captura e saída do som, e o caminho de rede.

## Travadas registradas (produção, `freeze.log`, últimos 7 dias)

Uma travada é a página parada mais de 1 s.

- **Total:** 32 travadas em 6 pessoas; 3 nas últimas 24 h.
- **Duração:** mediana 1,29 s; p95 2,72 s.
- **Aparelho:** app de PC 21, celular 10, navegador de PC 1.
- **Tela:**
  - canal com o palco: 21, todas em chamada;
  - servidor: 9;
  - início: 2.
- **Origem:**
  - desconhecida: 11;
  - mensagem do gateway (WebSocket): 6;
  - timers: 6.

**Causa, lida no freeze.log em 18/12 (desde 4/12):**
- Celular: 34 travadas, todas do mesmo aparelho; 22 em chamada.
- App de PC em chamada: 15, sendo 10 transmitindo a tela, de 3 pessoas. Código de milissegundos aparece "levando" mais
  de 1 s: a medição de travadas (1,4 s), o aviso de um botão (1,5 s, só posicionar) e 4 sem script nenhum. A página não
  ganhava vez na CPU: jogo costuma rodar as threads acima do normal, e o Windows só dá vez às normais que esperam há
  uns 4 s (travadas de 1 a 5 s).
- Correção: em chamada, os processos do app sobem para "acima do normal" (desktop/main.js setCallPriority) e voltam
  ao sair. A medição no CI do Windows (scripts/desktop-starve-bench.mjs) roda um processo ocupado por núcleo, acima
  do normal, por 30 s, com e sem a prioridade.
- O registro passa a dizer o passo do próprio app que travou (clique em qual botão, qual evento do servidor, qual
  redesenho), a pintura do quadro e a prioridade do app na hora. Antes, todo clique aparecia como o mesmo despachante.

## Respostas lentas do servidor (produção, `slow.log`, últimos 7 dias)

694 respostas passaram de 500 ms.

| Rota | Vezes | Média | Observação |
|---|---|---|---|
| `/api/desktop/update` | 529 | 1,2 s | download do instalador, vem do GitHub |
| `/api/steam-art` | 44 | 0,6 s | serviço de fora |
| `/api/uploads/:code` | 20 | 0,8 s | |
| `/api/channels/:id/peek/:id` | 19 | 1,0 s | |
| `/api/guilds/:id/suggestions` | 6 | 1,9 s | |

## Piores números: o que a etapa 2 ataca

1. **App de PC em chamada:** a página usa 17% de CPU e abre a captura de vídeo (102 MB) sem câmera.
   - É também onde estão as travadas: 21 de 32 foram em chamada, com o palco aberto.
2. **Código e CSS da abertura:** só 21% do JS e 3 a 4% do CSS são usados na 1ª tela. A ideia é carregar só o que a tela usa.
3. **Entrar na chamada logo ao abrir o app de PC:** 12,7 s em placas que demoram a responder.
   - A voz não precisa da resposta sobre vídeo: o som pode entrar primeiro.
4. **Servidor:** a prévia do canal (`peek`, cerca de 1 s) e as sugestões do servidor (1,9 s).
5. **Assistir pelo túnel:** 9,4% de CPU, contra 2% direto.

Números de produção vindos de quem usa: o RUM (`/api/perf`) fica na memória do servidor e só o administrador vê. Não foi lido aqui.

## Etapa 2, passo 1: filtros do microfone (16/12)

Onde a página gasta em chamada (`desktop-weight-bench.mjs` com `CALL=1 PROF=1`): a thread principal fica em 0,6%. O resto
é áudio, fora dela. Desligando um filtro por vez (`PREFS=`, 1 medição cada, variação de ±3 pontos):

| Voz | Página (% de um núcleo) |
|---|---|
| padrão (RNNoise + porta + ventoinha) | 20,9 |
| sem o filtro de ventoinha | 14,6 |
| sem a porta guiada por voz | 16,1 |
| modo "Padrão (navegador)", sem IA | 11,1 |

Mudança, com o som idêntico bit a bit (`scripts/filtros-voz-bench.mjs`):
- **Filtro de ventoinha:** FFT com fatores por etapa e só as trocas necessárias; mínimo das janelas refeito só quando uma
  janela fecha. De 20,9 para 16,1 ms por segundo de áudio.
- **Altura da voz (porta):** a janela anda uma vez por quadro, não a cada amostra. De 3,6 para 2,9 ms por segundo.

No app inteiro, alternando 3 medições de cada (página): antes 16,4 / 16,1 / 16,3; depois 14,1 / 15,3 / 16,7. A diferença
fica dentro da variação: o que mais pesa é o RNNoise e a soma dos nós de áudio, não a conta em JS.

Também: as medições do app de PC apagam no fim o instalador (102 MB) que o app de teste baixa para a pasta temporária (`scripts/tmpsetup.mjs`): a página pede a atualização mesmo com `LC_TEST_NO_UPDATE`, e mudar `desktop/` soltaria uma versão nova do app para todos.

Itens da etapa 2 que não têm conserto do nosso lado:
- **Entrar na chamada logo ao abrir o app de PC (melhorado em 18/12, ver acima):** criar a conexão de voz já espera a placa de vídeo. O app pergunta à
  placa na abertura. Pular a espera pediria desligar a codificação por hardware da transmissão.
- **Prévia do canal (`peek`, ~1 s):** espera o aparelho de quem transmite mandar a imagem, de propósito. Em 18/12: enquanto
  alguém olha, o aparelho deixa o quadro seguinte pronto antes do pedido (no teste, o aparelho passou de 38 ms para 1 ms
  por pedido; no jogo, tirar o quadro pesa mais). O slow.log agora diz quanto foi no aparelho e quanto foi rede.
- **Sugestões (1,9 s):** a conta completa vai 3 vezes seguidas à Steam, e o cache da memória sumia a cada atualização do
  servidor. Em 18/12: a última lista de cada turma fica em `sugestoes.json`; a resposta sai na hora (sem o que a turma
  passou a jogar) e a nova é feita por trás.

## Etapa 2, passo 2: a tela de entrar baixa só o CSS dela (16/12)

A 1ª visita (sem conta logada) baixava o CSS do app inteiro: 728 KB descomprimidos (103 KB pela rede), dos quais a tela de entrar usa 1%.
Agora ela baixa um CSS só dela, montado sozinho a cada versão (`server/csssubset.js`):
- fica a regra cujo seletor pode valer na tela: toda classe e id dele aparece no JavaScript da tela de entrar ou no `index.html`;
- é folgado de propósito: sobra regra, nunca falta;
- ao entrar, o `preauth.js` põe o CSS inteiro no lugar e baixa os pacotes do app ao mesmo tempo; o app só monta com o CSS pronto.

Quem está logado continua com o CSS inteiro, como antes.

| Tela de entrar, 1ª visita | Antes | Depois |
|---|---|---|
| CSS (descomprimido / pela rede) | 728 KB / 103 KB | 87 KB / 17 KB |

O `scripts/precss-test.mjs` confere que a tela sai igual à com o CSS inteiro: compara o estilo calculado de cada elemento em 18 estados (entrar, criar conta, senha errada, recuperar senha, QR e campo em foco; no computador, no celular e com o tema claro do sistema). Ele falha quando falta uma regra (conferido tirando a classe `btn` do filtro: 18 falhas).

O `scripts/medir-abertura-producao.mjs` agora também dá a cobertura (quanto do JS e do CSS baixado a tela usa).

Fica para depois: o JS da tela de entrar (241 KB, 52% usado). A maior parte é o pacote de ícones do app inteiro (116 KB); separar por tela é uma mudança maior.

## Etapa 3, item 1: imagens só quando aparecem (16/12)

Quase toda imagem do app já nascia com `loading="lazy"`: o `h()` do `util.js` põe isso em todo `<img>`, e as capas de fundo usam o `lazyBg`. Ficavam de fora:
- **Emojis do servidor nas mensagens:** o `markdown.js` monta o `<img>` em texto, sem passar pelo `h()`.
- **Capas dos vídeos enviados no chat:** o navegador baixa o `poster` na hora, mesmo longe da tela, e o `prepVideo` ainda baixava a capa de novo para saber se o vídeo é em pé.
- **Capas da galeria de clipes:** o mesmo caso do `poster`.
- **Banner do servidor no cartão de convite.**

Agora os emojis têm `loading="lazy"`. As capas entram quando o vídeo chega a 600 px da tela (`whenNear` no `util.js`), e o banner do convite usa o `lazyBg`.

Medido com `scripts/imagens-visiveis-bench.mjs`: um canal com 150 mensagens, das quais o chat desenha as últimas 50. Ali há 10 emojis diferentes, 6 vídeos e 3 convites. Na tela cabem 2 emojis, 1 convite e nenhum vídeo.

| Ao abrir o canal | Antes | Depois |
|---|---|---|
| Emojis baixados | 10 | 2 |
| Capas de vídeo baixadas | 8 | 1 |
| Banners de convite baixados | 2 | 1 |

Rolando para cima, tudo o que passa pela tela carrega.
O teste da galeria (`clips-chat-test`) agora confere a capa nos cartões visíveis e, rolando até o fim, nos 12.

## Etapa 3, item 2: chat com histórico longo (16/12)

Já estava feito de outro jeito: o chat guarda no máximo 300 mensagens. Lendo para cima, as mais novas saem de baixo (`HIST_MAX` no `chat.js`, conferido pelo `history-window-test`).

Medido com `scripts/rolagem-chat-bench.mjs`: canal com 5.000 mensagens (`MSGS=5000 scripts/load/seed.mjs`), rolagem rápida para cima por 12 s (~2.400 px/s).

| | Quadros/s | Quadro p95 | Quadros acima de 50 ms |
|---|---|---|---|
| CPU normal | 60 | 17 ms | 0 |
| CPU 4x mais lenta | 56 | 17 ms | 7 (na chegada das páginas antigas) |
| CPU 4x, com `content-visibility: auto` nas mensagens (experimento) | 47 | 33 ms | 7 |

Desenhar só o visível, como na lista de membros, piorou a rolagem: cada mensagem que entra na tela muda de altura e o chat corrige a posição. Também cortaria a barra de ações que fica acima da mensagem. Não foi aplicado.

## Etapa 3, item 3: bibliotecas pesadas só quando usadas (16/12)

- **mediabunny (704 KB) e jsQR (130 KB):** já vinham com `import()` só na hora de usar (envio de vídeo e leitura de QR sem o leitor do navegador). Não baixam na abertura.
- **mediasoup-client (33 KB pela rede) e o filtro de ruído por IA (108 KB pela rede):** também com `import()`, mas o app pré-carregava os dois 4 s depois de abrir, para todo mundo.

Agora só pré-carrega para quem entrou na voz nos últimos 30 dias, neste aparelho (`lc_voz_usada`). Para os outros, o download começa quando o mouse ou o dedo passa numa sala de voz, ou ao entrar.

| Abrir o app sem ter usado a voz, 12 s | Antes | Depois |
|---|---|---|
| Bibliotecas da voz baixadas | 3 arquivos, ~141 KB | nenhuma |

Com o mouse numa sala de voz, as três baixam. A entrada na voz funcionou (158 ms no servidor local) e o app marcou o uso. Na abertura seguinte, o pré-carregamento volta.

## Etapa 3, item 4: velocidade percebida (16/12)

Medido com `scripts/velocidade-percebida-bench.mjs` no servidor local.

| | Antes | Depois |
|---|---|---|
| Mensagem enviada, do Enter até aparecer (rede com 300 ms de ida e volta) | 5 a 10 ms | igual (já era otimista) |
| Queda curta da conexão: tempo até voltar | 0,8 a 1,3 s | 0,6 a 1,5 s |
| Queda curta: tempo com a faixa amarela "Conexão perdida" na tela | 0,7 a 1,2 s (quase a queda toda) | nenhum |
| Reabrir o app sem endereço depois de ler um canal | abria nos Amigos, no fim | abre no mesmo canal, com a mesma mensagem no alto |

O que mudou:
- **Faixa de conexão (`gateway.js`):** só aparece se a volta passar de 3 s. A voz já tinha a retomada dela (o servidor segura a sala e a rede reinicia sozinha).
- **Reabrir onde parou (`lastspot.js`, novo):** guarda a última tela de chat (`lc_rota`) e, quando a pessoa rola para cima, a mensagem do alto (`lc_pos`).
  - Abrindo sem endereço, volta para a tela e para a mensagem guardadas. No F5, volta para a mensagem.
  - Com mensagens não lidas, quem manda é o "Retomar de onde parou" de antes.
  - No celular não muda nada (lá o `mobile.js` cuida da pilha de telas).

## Etapa 3, item 5: erros reais (16/12)

Fonte: a telemetria de produção dos últimos 14 dias, de 2 a 16/12 (`ux_daily`, só leitura). São 388 avisos de erro mostrados às pessoas (`error_shown`) e 36 erros de JavaScript (`js_error`). O registro de erros do servidor (`errors.log`) não tem nada desde 10/12.

| # | Erro | Vezes | O que mudou |
|---|---|---|---|
| 1 | "Soundboard em espera: volta em N s." | 237 | Sai uma vez a cada 4 s, não a cada clique na mesma espera |
| 2 | "Permission denied" / "Permission dismissed" (microfone ao entrar na sala) | 29 | Diz que a pessoa entrou só ouvindo, por quê e onde liberar (`micErrText`). Outras mensagens cruas de permissão também saem traduzidas |
| 3 | "Failed to fetch" / "NetworkError when attempting to fetch resource." | 22 | "Sem conexão com o servidor. Confira a internet e tente de novo." (no `api()` e em qualquer aviso) |
| 4 | "ResizeObserver loop completed…" (`js_error`) | 27 | É aviso do navegador, não falha; não conta mais como erro |
| 5 | "Sua transmissão está saindo preta…" | 16 | Nada: é o aviso certo, com o que fazer |
| 6 | "Calma aí! Muitos sons seguidos…" | 14 | Nada: é o limite anti-spam |
| 7 | Robô de música: "configure YTDLP_COOKIES, veja o README" e "Resposta inválida do yt-dlp" | 11 | Texto para a pessoa ("tente outro link"); a dica técnica vai para o registro do servidor |
| 8 | Avisos "⚠️ … respondeu em N s" | 16 | Nada: são avisos de lentidão para quem administra |
| 9 | `addTrack` de `undefined` (voz voltando do SFU para a malha) | 3 | `p2pAdd` pula quem não tem conexão própria |
| 10 | "AudioWorklet does not have a valid AudioWorkletGlobalScope" (áudio do jogo no app de PC) | 3 | O módulo carrega de novo quando o contexto de áudio muda (sair e voltar da sala) |

Também apareceram, uma vez cada: "Não autenticado" (8 avisos num dia só, sessão encerrada), um "reading voice" e um "reading #" sem lugar no código atual, e uma falha de rede ao baixar uma tela.

O `scripts/erros-comuns-test.mjs` confere cada conserto. O efeito na contagem só aparece na telemetria dos próximos dias.

## Etapa 3, item 6: app de PC e Android, abrir, memória e CPU parado (16/12)

App de PC, contra um servidor de teste local, com o app fora da tela:

| O quê | Antes | Depois |
|---|---|---|
| Abrir já logado até o último canal na tela (mediana de 5) | 480 a 680 ms | 479 a 492 ms |
| Igual, recarregando com 100 ms de atraso de rede | 489 ms | 385 ms |
| 1ª abertura do PC até a tela de entrar | 465 a 604 ms | 523 ms |
| Memória parado, canal aberto | 431 a 452 MB | sem mudança |
| CPU parado | 0,3 a 0,5% de um núcleo | sem mudança |

Os dois "Antes" da 1ª linha são de duas sessões no mesmo dia; a variação entre sessões é de cerca de 100 ms.

**Onde vai o tempo de abrir já logado.** Os números são marcos desde o início do processo:
- o Electron fica pronto em 85 a 110 ms;
- a página é pedida em 125 a 145 ms;
- a página é montada em 230 a 330 ms;
- o app aparece com a cópia guardada do READY em 370 a 520 ms.

**O que mudou.**
- **Mensagens pedidas na abertura.** As mensagens do canal que a 1ª tela abre (o do endereço ou, no PC, o último) agora são pedidas junto com a conexão (`lastspot.js` `openingChannel` e o `prefetch` do `app.js`). Antes esperavam a tela montar. No servidor local não muda nada; com 100 ms de rede, o canal aparece cerca de 100 ms antes. No celular, sem endereço, nada é pedido de antemão: lá a 1ª tela é a lista.
- **Sem busca de mensagens antigas ao abrir.** A cada abertura do app, quando o READY de verdade remontava a tela, o rolar pendente da caixa antiga (já fora da tela, com `scrollTop` 0) buscava 50 mensagens antigas e as guardava sem desenhar. Agora a caixa fora da tela não busca nada (`chat.js`).

**Memória e CPU.** Medidos com `desktop-weight-bench.mjs`.
- A memória se divide em: principal 113 a 122 MB, placa de vídeo 125 a 152 MB, rede 54 a 56 MB e página 130 MB.
- Parado, a CPU fica quase toda no processo principal do Chromium. O JS do app nesse processo usou 0 ms em 30 s (perfil de CPU); os 49 ms medidos foram código nativo.
- Cortar mais exigiria mudar `desktop/`, o que solta uma versão nova do app para todos. Não foi feito.

**Android.** O tempo de abrir e a bateria parado precisam de um celular de verdade: este PC não tem `adb` nem emulador, e a bateria de um emulador não vale como medida.

Scripts:
- `scripts/app-pc-abrir-bench.mjs`: abertura do app de PC;
- `scripts/abrir-ultimo-canal-test.mjs`: teste das duas mudanças, com a conexão atrasada.

## Etapa 3, item 7: passada tela a tela e estabilidade (16/12)

**`screen-over-test` no Windows.** O teste falhava em 3 de 5 rodadas no passo "jogo de volta: a transmissão volta para quem assiste". Era um defeito de verdade, não do teste.
- Quando o jogo volta para a frente, o servidor retoma a transmissão (`pause_producer`). Nos segundos de pausa, a estimativa de banda de quem assiste tinha caído.
- O vídeo retomado não ganhava o piso de subida (`rampFloor`), que o `resume` de um consumidor já dava. Por isso o mediasoup não escolhia camada nenhuma até a banda subir, e quem assistia via a imagem parada por até ~5 s.
- O que mudou: a retomada dá o piso a cada consumidor dessa transmissão (`server/sfu.js`).
- Resultado: o `screen-over-test` passou 8 de 8. O `borderless-test` testa o mesmo caso com uma janela menor (1,5 s); na main ele falhou 2 de 2, e com a mudança falhou 2 de 6. Uma tentativa de pedir quadros-chave depois da retomada não mudou isso e saiu.
- Uma vez, a câmera de mentira do Chrome não abriu ("Could not start video source"). Isso aconteceu só na 1ª rodada do dia.

**Passada tela a tela** (`scripts/passada-telas.mjs`). Cobre 49 telas:
- 13 telas abertas pelo endereço (rotas);
- as 21 seções das configurações da conta;
- as 15 seções das configurações do servidor.

Cada tela foi aberta no computador e no celular, nos temas escuro e claro. Resultado: nenhum erro de JS, nenhuma resposta de erro da API, nada cortado na borda direita, nenhuma rolagem lateral e nenhuma tarefa acima de 200 ms.

**Estabilidade.** São 4 voltas pelas 49 telas no computador, medindo depois de limpar a memória:
- a memória do JS ficou em 6,2 a 6,8 MB;
- os nós do DOM crescem cerca de 550 por volta (1.348 → 3.010);
- os ouvintes de eventos crescem cerca de 80 por volta (370 → 610).

Isso era um vazamento pequeno, consertado em 17/12 (sobra 2, abaixo). Telas que deixam nós a cada visita, medindo da tela inicial de volta à tela inicial:

| Tela | Nós | Ouvintes |
|---|---|---|
| Configurações: contas vinculadas | 326 | 52 |
| Canal de texto | 324 | 136 |
| Conversa direta | 187 | 73 |
| Conquistas | 128 | 20 |
| Sala de voz | 122 | 48 |
| Jogos | 103 | 13 |
| Eventos | 99 | 17 |
| Wishlist | 73 | 18 |
| As outras rotas | 24 | 9 |

Parte disso é cache que se renova, já que a soma passa dos 550 por volta.

**Produção.** O `freeze.log` registra 32 travadas em 7 dias, as mesmas da etapa 1. A última foi em 16/12 às 00:25 UTC.

## Etapa 3, item 7, sobra 1: imagem volta logo depois do Alt+Tab (17/12)

O `borderless-test` falhava no passo "jogo de volta" em 2 de 6 rodadas. Medindo pausas curtas seguidas (2,8 s, o tempo de um Alt+Tab), em 8 de 14 voltas a imagem **não chegava em 3,7 s**. Três causas, todas no app:

1. **Nenhuma camada escolhida.** O mediasoup escolhe a camada de vídeo de cada um no instante do `resume`, quando nenhum pacote chegou ainda; camada sem banda medida não é opção, e ele só refaz a conta quando a estimativa de banda muda. Como nada saía, ela não mudava. Agora o servidor pede a conta de novo até a camada sair do zero (`wakeLayers`, `server/sfu.js`). Vale também para quem abre uma transmissão ou câmera.
2. **1 s perdido por quadro-chave.** O Chromium ignora um pedido de quadro-chave feito menos de 300 ms depois do anterior, e o mediasoup só repete 1 s depois. Os pedidos agora saem com 350 ms de intervalo (`keyFrameRequestDelay`).
3. **Envio refeito sem precisar.** Com a placa de vídeo na imagem cheia e só a camada pequena no processador ("OpenH264, MediaFoundation…"), o app entendia "a placa caiu", ia para o VP8 no processador e parava a transmissão por ~1 s. Agora só troca quando tudo foi para o processador (`encWatchStart`, `public/voicetela.js`).

| | Antes | Depois |
|---|---|---|
| 1º quadro depois da volta (pausa de 2,8 s) | 0,8 a 1,7 s; em 8 de 14, mais de 3,7 s | 0,51 a 0,54 s em 12 de 12 |
| `borderless-test` | falhava em 2 de 6 | 10 de 10 |
| `screen-over-test` | 8 de 8 | 10 de 10 |

## Etapa 3, item 7, sobra 2: telas saem da memória ao fechar (17/12)

Contas vinculadas, conquistas, eventos e wishlist punham um ouvinte em `window` a cada visita e só o tiravam no próximo evento daquele tipo, que podia nunca vir. O ouvinte segurava a tela inteira. Agora ele sai junto com a tela (`listenWhile`, `public/markdown.js`). As boas-vindas e o resumo do servidor tinham o mesmo desenho e foram trocados também.

Canal de texto, conversa direta, sala de voz e jogos **não vazavam**: o número da tabela acima era a 1ª visita enchendo caches, que não se repete.

| Por visita, depois das duas primeiras | Antes | Depois |
|---|---|---|
| Contas vinculadas | 326 nós, 52 ouvintes | 0 |
| Conquistas | 104 nós, 11 ouvintes | 0 |
| Eventos | 78 nós, 8 ouvintes | 0 a 3 nós |
| Wishlist | 49 nós, 9 ouvintes | 0 |

| Voltas pelas 49 telas | 1ª | 2ª | 3ª | 4ª | 5ª |
|---|---|---|---|---|---|
| Nós, depois | 794 | 794 | 794 | 794 | 794 |
| Ouvintes, depois | 289 | 289 | 289 | 289 | 289 |

Antes, os nós iam de 1.348 a 3.010 em 4 voltas. O `scripts/vazamento-telas-test.mjs` guarda isso: sem o conserto, ele falha nas quatro telas.

## Etapa 4, item 8: ícones sob demanda (17/12)

Todo mundo baixava os 167 ícones antes da 1ª tela. A tela de entrar usa um; a 1ª tela do app, 54. Agora são três arquivos:
- `icones.js`: os da tela de entrar e dos avisos;
- `iconesapp.js`: os da 1ª tela do app e os pequenos;
- `iconesmais.js`: os 16 grandes que só aparecem depois. Vêm 1,5 s depois da abertura, ou na hora em que um deles é pedido; o ícone pedido antes sai no tamanho certo e é desenhado quando o arquivo chega.

As coordenadas dos desenhos foram arredondadas para 2 casas (a grade é de 24 unidades). Comparei cada ícone antes e depois a 96 px: só mudam alguns pixels de borda (no pior, 27 de 4.482).

| JS da abertura (pela rede / descomprimido) | Antes | Depois |
|---|---|---|
| Tela de entrar | 87 KB / 242 KB | 60 KB / 160 KB |
| App, já logado | 443 KB / 1.381 KB | 432 KB / 1.345 KB |

No app logado o ganho é pequeno: os ícones eram 6% do total. O teste novo (`scripts/icones-test.mjs`) achou um ícone que não existia, o do botão "Baixar diagnóstico" na saúde do servidor, que aparecia em branco; consertado.

## Etapa 4, item 9: CSS mais enxuto (17/12)

Saiu o que dava para provar que não fazia diferença:
- **regra morta:** seletor com classe ou id que não existe em nenhum arquivo do app (132 regras: caixa de entrada antiga, lista "gnav", banner com clipe e outros). Nomes montados por pedaços (`'lv' + n`) contam como vivos;
- **declaração repetida:** outra, mais adiante, com o mesmo seletor, sempre vencia (119 declarações);
- **`!important` sem rival:** 16 a menos.

| CSS do app | Antes | Depois |
|---|---|---|
| Minificado | 735 KB | 723 KB |
| Pela rede | 104 KB | 103 KB |
| Regras | 8.734 | 8.603 |
| `!important` | 161 | 145 |

O ganho é pequeno porque quase tudo está em uso: são mais de 8 mil regras para muitas telas, não regra repetida. Os `!important` que ficaram vencem algo de verdade: tamanho escrito no próprio elemento (fotos, emojis), `hidden`, "reduzir movimento" e folhas do celular.

Conferência: nas 49 telas, no computador e no celular, escuro e claro, comparei o estilo final de cada elemento (cerca de 69 mil, com `::before` e `::after`) com o CSS antigo e o novo na mesma página: nenhuma diferença. Menus e estados do mouse ficaram só com a prova pelas regras.
## Etapa 4, item 10: entrar na voz mais rápido (17/12)

Medido do clique em "Entrar" ao primeiro som de quem já está falando, com `scripts/voice-join-bench.mjs` (rede simulada de 50 ms até o servidor; a mídia vai direto). Onde o tempo ia embora:
- **idas e voltas:** o app pedia cada coisa depois da outra (canais, lista de quem fala, cada voz, conectar, ligar). Eram 3 a mais do que precisa;
- **caminhos testados um por vez:** o navegador testa um caminho a cada ~50 ms, para cada placa de rede do PC vezes cada endereço do servidor. Com VPN, Hyper-V ou Radmin instalados, o caminho certo podia ser o último da fila (~0,7 s).

O que mudou:
- a resposta da entrada já leva os canais de mídia, o que está no ar e as vozes da sala ligadas (`sfuPrepare`, `fastAsk`). App antigo com servidor novo, e o contrário, seguem passo a passo;
- a biblioteca de voz se prepara junto com o pedido, e a conexão começa sem esperar a confirmação;
- o caminho direto que funcionou da última vez vai primeiro;
- app de PC: usa a placa de rede que o Windows escolhe para cada endereço, em vez de testar todas. Vai num PR separado, porque precisa de versão nova do app.

| Do clique ao primeiro som (mediana) | Antes | Depois (site) | Depois (app de PC novo) |
|---|---|---|---|
| 1ª entrada, um endereço do servidor | 802 ms | 465 ms | — |
| 2ª entrada, um endereço | 681 ms | 457 ms | — |
| 1ª entrada, com um endereço que não responde na frente | 1129 ms | 954 ms | 265 ms |
| 2ª entrada, idem | 1090 ms | 905 ms | 234 ms |
| Sua voz no ar (2ª entrada) | 312 ms | 162 ms | 165 ms |

Medido neste PC, que tem 5 placas de rede (com uma ou duas, o ganho do site é maior). Na produção, antes: no app de PC a etapa "conectar o áudio" levava mais de 0,5 s em 43% das entradas, e no celular, mais de 1 s em 68%.

## Etapa 4, item 11: voz em internet ruim (17/12)

Medido com `scripts/voice-badnet-bench.mjs`: duas pessoas na voz, uma transmite a tela, e a internet de quem ouve passa por um relé que corta banda, perde e atrasa pacotes (`scripts/netrelay.mjs`). Com `FALA=arquivo.wav` usa uma gravação de voz de verdade no lugar do tom. O pior caso era a transmissão: a conta de banda do servidor leva 4 a 5 s para baixar, e nesse tempo o vídeo ocupava a conexão e a voz picotava; quem tinha menos de ~800 kbps ficava com o vídeo acima da internet até fechar a transmissão.

O que mudou:
- **voz primeiro:** o app de quem ouve olha a voz de quem fala a cada 0,5 s (`public/voiceguard.js`). Faltou voz por falta de banda, avisa o servidor (op `slow`), e o vídeo cede na hora; volta em tentativas espaçadas (6 s, 20 s, 1 min, 3 min). Perda comum que a correção de erros segura, mutar no meio da fala e silêncio não contam;
- o piso de banda menor (quem tem internet fraca) sai sozinho depois de um tempo, em vez de ficar para sempre;
- **troca de rede (Wi-Fi ↔ 4G):** o app percebe a troca mesmo sem ficar sem rede, confere a conexão com espera curta na chamada (6× o ping, de 1 a 5 s) e a mídia reinicia sem esperar o navegador desistir do caminho velho;
- o bilhete da conexão não espera numa ligação morta.

| Voz perdida por quem ouve (primeiros 6 s / depois) | Antes | Depois |
|---|---|---|
| Abre a transmissão com 150 kbps | 80% / 79% | 17% / 0,2% |
| Abre a transmissão com 400 kbps | 60% / 39% | 14% / 0% |
| Banda cai para 150 kbps com a transmissão aberta | 81% / 70% | 20% / 0,6% |
| 4G ruim (600 kbps, 3% de perda, 60±40 ms) | 43% / 8% | 14% / 0,3% |

O vídeo também melhora onde cabe: no 4G ruim, depois, 16 quadros/s em vez de parado; abrindo com 400 kbps, 20 quadros/s em vez de parado. Com 150 kbps ele para, e a voz fica. Testes: `scripts/voiceguard-unit-test.mjs`, `scripts/voice-recover-unit-test.mjs` e `scripts/voz-primeiro-test.mjs`.

## Etapa 4, item 12: envio de arquivos (17/12)

Já existiam: barra de progresso (`public/videopost.js`, upEl), envio em pedaços que continua de onde parou para arquivos acima de 8 MB (`public/upload.js`, `server/uploads.js`) e foto reduzida antes de subir (até 2560 px, WebP; `compressImage` em `public/composer.js`). Faltavam dois buracos, achados com uma queda de verdade no teste (um repasse que corta as ligações abertas e recusa as novas por 1,5 s):
- **arquivo até 8 MB** (quase toda foto, depois de reduzida) com a ligação caindo no meio: dava "Falha ao enviar" e o anexo sumia. Agora mostra "Sem conexão — continua quando voltar" e manda de novo sozinho quando a internet volta;
- **a reconexão apagava o que estava sendo escrito:** ao reconectar, o app abria a mesma tela de novo e isso limpava os anexos (mesmo os grandes, no meio do envio em pedaços), a resposta e a edição em andamento. Agora só limpa ao trocar de canal.

| Queda de ~1,5 s no meio do envio de um arquivo de 3 MB | Antes | Depois |
|---|---|---|
| O que a pessoa vê | "Falha ao enviar" e o anexo some | "Sem conexão — continua quando voltar" |
| Quando a internet volta | precisa anexar de novo | termina sozinho, arquivo idêntico |

Teste: `scripts/upload-test.mjs` (parte "pequeno").

## Etapa 4, item 13: PC e celular sincronizados (17/12)

Já existiam: o lido vai para os outros aparelhos (evento `READ_STATE`, `onReadState` em `public/gateway.js`), o rascunho acompanha (`server/drafts.js`) e, com outro aparelho em uso, os avisos e sons do app aberto ficam em silêncio (`quietHere`, evento `DEVICES`). Medido (`scripts/drafts-test.mjs`): lido no PC, o celular tira a marca de não lida em ~0,1 s; o rascunho chega ao outro aparelho ~3 s depois de parar de digitar (espera de propósito, para não gravar a cada tecla).

O buraco estava no aviso do celular vindo do servidor (Firebase, Web Push, ntfy): mensagem direta e menção iam mesmo com a pessoa usando o PC naquela hora, então o PC avisava e o celular vibrava junto. Agora, com outro aparelho em uso (janela em foco e mexida nos últimos 2 min), esses dois não vão para o celular; parou de mexer, o celular volta a avisar. Ligação continua tocando em todos. A opção "Silenciar quando estiver em outro aparelho" desligada mantém os dois avisos (`server/push.js`, `inUse`).

| Mensagem direta chegando com a pessoa usando o PC | Antes | Depois |
|---|---|---|
| Avisos | PC e celular | só o PC |

Testes: `scripts/webpush-unit-test.mjs` (aviso em dobro) e `scripts/drafts-test.mjs` (lido entre aparelhos). Sem fazer: o aviso que já está na tela do celular não some quando a conversa é lida no PC (precisaria de mudança no app Android).

## Etapa 4, item 14: busca enquanto digita, em servidor grande (17/12)

Já existia: a busca na coluna das conversas mostra as conversas pelo nome na hora e as mensagens 300 ms depois da última tecla (`public/gsearch.js`), pedindo ao servidor a lista (`/api/search`) e as contagens por servidor (`/api/search/groups`) juntas. Hoje a produção tem cerca de mil mensagens, e a busca já é instantânea. Para servidor grande, medi com `scripts/busca-bench.mjs`: 300 mil mensagens, digitando "jogo ranked" e "valorant" letra a letra, no escopo Tudo e num servidor.

O que pesava: com texto comum ("j" bate em 135 mil mensagens), a lista juntava e ordenava todas as que batem para pegar as 50 mais novas, e a contagem de um servidor passava por todas as mensagens dos canais dele. Agora a lista anda da mais nova para a mais antiga e para nas 50 primeiras (quando o texto bate em mais de mil mensagens), e a contagem começa pelo índice de busca. Mesmo resultado, conferido consulta a consulta.

| Resposta do servidor por letra (300 mil mensagens) | Antes | Depois |
|---|---|---|
| Pior letra | 627 ms | 204 ms |
| Mediana | 295 ms | 133 ms |
| Lista, Tudo, "j" | 237 ms | 45 ms |
| Contagem, um servidor, "j" | 627 ms | 185 ms |

O que sobra é a contagem ("Mensagens · N"), que precisa passar por todas as que batem.

## Etapa 4, item 15: textos e erros (17/12)

A etapa 3, item 5 já tinha traduzido os erros mais vistos (rede e permissão, quando vinham sozinhos). Sobravam três caminhos para texto em inglês ou sem o que fazer:
- **mensagem do navegador no fim de uma frase nossa** ("Sem acesso ao microfone: Permission denied", "NotSupportedError", "The operation was aborted", "Cannot read properties of undefined"…): agora o pedaço em inglês vira português com o que fazer, e a nossa frase do começo fica (`public/errtext.js`, `plainErr`, usado por todo aviso de erro). Inglês no meio de uma frase em português não é mexido, para não cortar o resto;
- **resposta sem texto** (o túnel devolve uma página no 502/503 enquanto o servidor reinicia): aparecia "Erro 502". Agora diz o que houve e o que fazer, por tipo de resposta (`httpErrText`);
- **frases curtas do servidor** que só diziam o problema ("Sem permissão", usada em 74 lugares, "Não encontrado", "Erro interno", "Espere um pouco"…): o `bad()` do servidor entrega a frase completa (`server/httperror.js`, `helpful`); quem chama continua escrevendo a curta.

| Avisos de erro | Antes | Depois |
|---|---|---|
| Mensagens do navegador em inglês (14 casos reais) | 11 chegavam em inglês | 0 |
| Resposta sem texto (9 tipos) | "Erro NNN" | dizem o que fazer |
| Frases curtas do servidor sem o que fazer (9) | 9 | 0 |

Termos: conferi os pares mais comuns (Configurações/Ajustes, e-mail, upload, Apagar/Excluir). "Ajustes" só aparece onde é o nome do sistema da Apple ou nos ajustes da transmissão, e "upload" só no painel técnico de administração. Apagar (84) e Excluir (53) convivem; não mudei, porque mexeria em cerca de 140 textos sem ganho claro. Teste: `scripts/textos-erro-unit-test.mjs`.

## Etapa 4, item 16: acessibilidade e teclado (17/12)

Medido com `scripts/passada-telas.mjs` no modo `AXE=1 SO_PC=1`: as 49 telas no computador, escuro e claro, com o axe-core (instalado só para medir: `npm i --no-save axe-core`). Ele também conta os controles que o Tab não alcança e, com `REDUZIR=1`, o que continua animando com "reduzir movimento" ligado.

O que mudou:
- **sem mouse:** elementos com papel de botão, aba, chave ou link que não são de formulário (ex.: "Adicionar um servidor" e "Seus clipes" na barra) não entravam no Tab. Agora entram, e Enter/Espaço clicam uma vez só (`public/util.js`; quem já trata a tecla fica com ela). O "⋯" dentro do botão de um arquivo virou atalho só do mouse; pelo teclado, a tecla de menu no arquivo abre as mesmas opções;
- **leitor de tela:** as chaves liga/desliga das configurações dizem se estão ligadas e o nome da linha (`public/ui.js`); logo do Resenha na barra, abas do fórum e dos Jogos, barra de progresso dos primeiros passos e seletores de cor com nome e papel certos;
- **contraste:** no tema claro, o número de pacotes perdidos (amarelo sobre cinza, 1,5:1) e a etiqueta verde da redução de ruído (2,4:1) ficaram mais escuros, só nesses componentes;
- **reduzir movimento:** já era respeitado (o do sistema e o das configurações); medido: nenhuma animação rodando nas 49 telas com ele ligado.

| Problemas de acessibilidade (49 telas × escuro/claro) | Antes | Depois |
|---|---|---|
| Total (axe + teclado) | 843 | 229 |
| Controles fora do Tab | 198 | 0 |
| Chaves sem estado ou nome para o leitor de tela | 224 | 0 |
| Outros de papel/nome (logo, abas, cor, progresso) | 188 | 0 |
| Contraste | 133 | 129 |

O que sobra:
- **contraste da paleta (129):** texto branco sobre o azul de destaque (#4b8bff, 3,3:1) e sobre os verdes dos botões (#3ecf8e 2,0:1, #23a559 3,2:1). Precisa de 4,5:1 e só se resolve mexendo na paleta geral, que está fora do polimento; ficou com o CTO;
- **zoom no celular (98):** a página trava o zoom (`maximum-scale=1, user-scalable=no`), de propósito, para o app não dar zoom sozinho ao tocar. Liberar é decisão de produto;
- **1 área rolável** sem nada focável dentro (2 avisos).

Teste: `scripts/teclado-test.mjs` (Tab, Enter e Espaço uma vez só, estado e nome da chave).

## Etapa 4, item 17: testes das telas principais e aviso de queda (17/12)

Como estava:
- **suíte completa vermelha desde o #346** (20 junções seguidas na main): o `media-test` pegou um erro de verdade. Desde que a capa dos vídeos passou a vir só perto da tela, a "Tela vertical" deixava de fora os vídeos em pé enviados que ainda não tinham aparecido (mostrava "1 / 3" em vez de "2 / 4"). A publicação só olha o `test:fast`, então ninguém viu;
- **o `test:fast`**, que roda antes de cada publicação, não abria nenhuma tela do app;
- **o aviso de queda:** o workflow "Site no ar" pede a cada 10 min, mas o GitHub rodou de 4 em 4 a de 21 em 21 horas. O segredo `NTFY_ALERTA` não existe (só o e-mail do GitHub avisa). O monitor de PC (`deploy/pc/monitor.mjs`, a cada minuto) não está rodando em lugar nenhum. O `ALERT_WEBHOOK` do servidor está vazio.

O que mudou:
- **Tela vertical** (`public/media.js`): ao abrir, confere a miniatura dos vídeos enviados que ainda não passaram perto da tela (até 1,5 s, só quando alguém abre), e a lista volta a ter todos os vídeos em pé da conversa;
- **capa perto da tela** (`public/util.js` `whenNear`): só começa a observar quando o elemento já está na página. Observado ainda solto, ele saía da lista na primeira conferência e a capa nunca vinha se entrasse na página depois. Medido com um teste de bancada: antes não vinha, depois vem;
- **`scripts/telas-smoke-test.mjs`** (novo, no `test:fast`, ~30 s): abre 36 telas no computador (13 telas principais, 14 páginas das configurações da conta e 9 do servidor, tema escuro) e as 13 principais no celular (tema claro). Em cada uma confere que abriu com conteúdo, sem erro de JS, sem 5xx do próprio servidor e sem rolagem para o lado. Conferido com uma tela quebrada de propósito: o teste reprova e diz qual;
- **`media-test`**: rola até o vídeo antes de conferir o "em pé" (a capa só vem perto da tela) e confere que a Tela vertical lista o vídeo que ainda não apareceu;
- **"Site no ar"**: roda nos minutos 4, 14, 24…, fora da virada da hora, quando o GitHub pula mais rodadas. O texto diz o intervalo medido, para ninguém contar com 10 min.

| | Antes | Depois |
|---|---|---|
| Telas abertas pelo `test:fast` | 0 | 49 (36 no computador + 13 no celular) |
| Suíte completa na main | vermelha desde o #346 (`media-test`) | `media-test` passa aqui (tudo ok; com o código antigo, 1 falha) |
| Aviso de queda em minutos | nenhum funcionando | nenhum ainda: precisa do dono (abaixo) |

O que sobra:
- **aviso no celular quando o servidor cai:** só o dono pode criar um tópico no app ntfy e assiná-lo. Depois:
  1. pôr o tópico no segredo `NTFY_ALERTA` do repositório;
  2. pôr no servidor `ALERT_WEBHOOK=https://ntfy.sh/<tópico>` (alertas do próprio servidor: CPU, disco, voz);
  3. ligar o `deploy/pc/monitor.mjs --garantir` num PC que fica ligado, para avisar em minutos;
- **`clip-stems-test` instável no CI (resolvido):** eram defeitos do app. (1) Parar e recomeçar a transmissão em menos de 5 s fazia o vigia do áudio comparar os pacotes do som novo com os do velho, achar que estava parado e refazer a conexão inteira ~10 a 15 s depois. (2) Com a conexão refeita, o clipe ligado no meio da transmissão trocava de gravador ("tap") e perdia o já gravado. (3) Com a placa de vídeo ocupada, o 1º pedaço do gravador vinha sem o cabeçalho e nenhum clipe saía. Limite que continua: com os clipes ligados desde o começo da transmissão, uma queda de rede de verdade ainda recomeça a gravação do clipe.

A etapa 4 (itens 8 a 17: ícones sob demanda, CSS, entrar na voz, voz em rede ruim, envio de arquivos, PC e celular, busca, textos, acessibilidade, rede de testes) foi pausada pelo dono no fim do dia 16/12 e **retomada em 17/12**.

Feito e publicado nesta rodada (main e servidor):

| PR | O quê |
|---|---|
| #343, #344 | etapa 2, passo 1: filtros do microfone |
| #345 | etapa 2, passo 2: a tela de entrar baixa só o CSS dela |
| #346 | etapa 3, item 1: imagens e pôsteres só perto da tela |
| #347 | itens 2 e 3: rolagem de 5 mil mensagens medida; bibliotecas da voz só para quem usa voz |
| #348 | item 4: aviso de reconexão só depois de 3 s; reabrir no último canal e na mesma posição |
| #349 | item 5: os erros mais vistos |
| #350 | item 6: abrir no último canal; sem busca de mensagens antigas ao abrir |
| #351 | item 7: transmissão volta logo depois do jogo voltar para a frente; passada tela a tela |
| #352, #353 | item 7, sobras: imagem volta logo depois do Alt+Tab; telas saem da memória ao fechar |
| #354 | etapa 4, item 8: ícones sob demanda |
| #355 | item 9: CSS mais enxuto |
| #356, #357 | item 10: entrar na voz com menos espera; app de PC por uma saída de rede só |
| #358 | menu próprio na linha da conversa direta |
| #359 | nada de som nem microfone antes de entrar na voz; testes do app de PC rodam mudos (scripts/audio-parado-smoke-test.mjs) |
| #360 a #365 | itens 11 a 16: voz em rede ruim, envio de arquivos, PC e celular, busca, textos e erros, acessibilidade |
| este | item 17: Tela vertical volta a listar todos os vídeos em pé (o `media-test` volta a passar); fumaça das telas principais no `test:fast`; "Site no ar" com o intervalo real |

Pendências:
1. **Android, abrir e bateria parado:** precisa de um celular de verdade.
2. **Contagem dos erros depois do item 5:** precisa de alguns dias de telemetria (`ux_daily`, eventos `error_shown` e `js_error`).
3. **Sem rodar aqui:**
   - os testes de música, porque falta o ffmpeg neste PC (rodam no CI);
   - o Firefox real;
   - o app de PC instalado contra o servidor real.

Como publicar (o que foi usado em cada PR):
1. `npm run test:fast`.
2. Backup no servidor:
   - a imagem em uso com uma etiqueta própria (`docker tag <imagem> resenha:antes-<nome>`);
   - o código (`~/resenha` e `~/.resenha-deploy` num `.tgz` em `~/resenha-backups`);
   - o banco (`docker exec resenha node server/backup.js copiar /data`).
3. `sh deploy/umbrel.sh umbrel@<servidor>`, **nunca** com `FORCAR=1`.
4. Conferir `https://resenha.io/healthz` e o estado do container.

Medições e testes sem janela e sem som no PC do dono:
- o navegador é headless, e o Puppeteer já põe `--mute-audio`;
- o app de PC usa `LC_TEST_APPDATA` (fora da tela, `desktop/testhide.js`) e `--mute-audio` em cada script; desde o #368, toda página do app também nasce muda nesse modo (`setAudioMuted`), mesmo se um script esquecer;
- o que precisa de janela de verdade importa `scripts/comjanela.mjs` (agora também o `desktop-share-test`): é pulado no Windows e roda no CI;
- o `testhide-unit-test` reprova script (em `scripts/` e `spikes/`) que abre o app ou o navegador com som, que abre navegador com janela sem o `comjanela.mjs` e que abre o app sem `LC_TEST_APPDATA` nem `comjanela.mjs`. O `spikes/wgc-capture/run.mjs` (Edge em tela cheia) ganhou a trava e o mudo.

## Chegada de quem foi convidado (18/12)

Onde a pessoa convidada para, do link até a primeira conversa. Só contagens no nosso servidor, sem serviço de fora e sem
dado pessoal (`server/chegada.js`, `public/chegada.js`, teste `scripts/chegada-convite-test.mjs`).

- **O que conta, por dia e tipo de link** (convite de servidor, código de cadastro, servidor público): abriu o link sem
  estar logado, viu o cadastro, foi para "Entrar", apertou "Criar conta", erro (nome, senha, código, limite, rede, outro),
  conta criada, entrou com conta antiga, entrou no servidor, convite não valeu, 1ª mensagem, entrou na voz.
- **O que não guarda:** conta, nome, e-mail ou IP. O IP só limita envios, na memória. Cada passo conta uma vez por chegada
  (marca no navegador, 7 dias). Some em 60 dias; `UX_TELEMETRY=0` desliga. Totais: `GET /api/chegada` (só o administrador).
- **Antes da contagem (banco em 18/12, só totais):** 30 contas, todas desde outubro. 24 entraram num servidor e mandaram a
  1ª mensagem no 1º dia; 6 não entraram em servidor nem mandaram nada. 22 entraram num servidor nos 10 min depois de
  criar a conta. Convites de servidor: 24 criados, 8 usados, 15 entradas. Códigos de cadastro: 5, com 12 usos. O que
  acontece antes da conta (quem abre o link e desiste) não era contado: é o que a contagem nova mostra.
