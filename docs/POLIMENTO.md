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
- **Entrar na chamada logo ao abrir o app de PC:** criar a conexão de voz já espera a placa de vídeo. O app pergunta à
  placa na abertura. Pular a espera pediria desligar a codificação por hardware da transmissão.
- **Prévia do canal (`peek`, ~1 s):** espera o aparelho de quem transmite mandar a imagem, de propósito.
- **Sugestões (1,9 s):** só a 1ª consulta à Steam; depois fica guardada.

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
