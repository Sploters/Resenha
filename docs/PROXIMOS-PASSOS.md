# Próximos passos: passagem para a próxima sessão (atualizado em 29/11/2026)

Guia para quem continuar (outra sessão do Claude ou uma pessoa). Resume o que as sessões de nov/2026 fizeram, com os
números medidos, como medir de novo, o que aprenderam e o que falta. **Leia antes de começar.** O que entrou depois de
26/11 está na seção logo abaixo; as seções mais antigas continuam valendo como histórico.

## Como o dono gosta de trabalhar (desde 27/11)

- **Ao terminar cada mudança: commit só dos caminhos mexidos, push na `main` e deploy no Umbrel** (`sh deploy/umbrel.sh`,
  skill `/deploy`). Nunca `FORCAR=1` sem ele pedir naquele pedido; atualização esperando chamada acabar não é erro.
- **Medir antes e depois**, com a mesma ferramenta e na mesma máquina, e não exagerar números. Separar o comprovado do
  estimado.
- **Qualidade e estabilidade primeiro.** Nada de regressão em áudio, vídeo ou transmissão.
- Preservar Electron, Rust, mediasoup e a arquitetura. Nada de reescrever tudo.
- Subagentes só quando ele pedir (o radar abaixo é o caso combinado).
- Build do desktop (`npm run dist`) só quando ele pedir.
- O que só dá para medir no Windows dele (app desktop, GPU, VRAM, bateria): dizer exatamente o que ele precisa rodar.

## Estado do repositório (29/11)

- Trabalho direto na `main`, na máquina Windows do dono (`E:DesktopPROJETOSDiscord`). Não há branch de sessão.
- Testes de ponta a ponta: `node scripts/<nome>-test.mjs`, um por vez (portas fixas), com
  `BROWSER="C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"` para os que abrem navegador.
  Conferência geral: `node scripts/check.mjs`. Não há Python na máquina.
- Endereço do servidor só em `deploy/servidor.conf` (fora do git). Nunca escrever em arquivo versionado.
- **Antes de analisar: `git fetch origin`** e confira se a `main` local está em dia.

## Situação em 29/11/2026

**27–29/11:**
| Commit | O quê |
|---|---|
| `976a567` | Transmissão travando: relatório automático para o administrador (`stream.log`, `/api/rum/stream`) |
| `de3d8fe` | Clipe comprimido antes de enviar para quem tem upload lento; corte exato não trava no fim de clipes longos |
| `059becc` | App mais leve: aparelhos de áudio/vídeo só consultados na chamada (**−190 MB** no desktop parado, medido); vídeo do túnel agrupado por quadro |
| `5b1304b` | Mesa de RPG: sistemas (D&D 5e, Ordem Paranormal, 2d6, do zero) e atributos editáveis; condições benéficas com efeito à vista; cenas e canais da campanha |
| pastas | Categorias com cor, ícone e "canais nesta categoria" (`scripts/folders-test.mjs`) |
| radar | Três especialistas (`.claude/agents/radar-*.md`) e o comando `/radar`; relatórios e decisões em `docs/radar/` |

**Noite de 29/11 (sessão sozinha, ~8 h):** recursos de dia a dia que o Discord não tem ou cobra no Nitro. Tudo em
[`docs/radar/noite-2026-11-29.md`](radar/noite-2026-11-29.md) (o que entrou, onde clicar, commits, testes, o que ficou
para o dono decidir). Módulos novos: `server/voicewatch.js` (sino, radar I6), `server/reminders.js` (lembretes e salvas),
`server/scheduled.js` (enviar mais tarde, usa `sendAs` de `server/routes/messages.js`: mesmas regras do envio normal),
`server/drafts.js` (rascunho entre aparelhos), `public/quiet.js` (horário de silêncio, usado também pelo `server/push.js`),
`public/banners.js` (avisos flutuantes empilhados), `public/fromdiscord.js` (guia). Cada um tem o seu `scripts/*-test.mjs`.
Lições: menus/popouts medem com `offsetWidth/Height` (a animação de entrada encolhe o `getBoundingClientRect`);
`(hover: none)` sozinho esconde coisas no Chrome sem tela do CI (use junto `(pointer: coarse)`); muitos testes
estavam atrasados em relação ao app e foram atualizados (o CI completo agora só falha em `native-live` e `clip-shrink`,
que dependem da máquina do GitHub).

Antes de propor melhoria, ideia ou ajuste visual, veja `docs/radar/decisoes.md` (o que o dono aprovou, fez ou descartou).

## Situação em 26/11/2026 (histórico)

Este documento era de 21/11. Desde então entrou muita coisa que as seções abaixo não descrevem:

**Entre 23 e 26/11 (o dono e outras sessões, 64 commits):**
- **Voz fora da VPN** ([VOZ-FORA-DA-VPN.md](VOZ-FORA-DA-VPN.md), [TURN.md](TURN.md)): a casa do servidor tem CGNAT. A voz tenta
  VPN (Tailscale) → IPv6 público (porta 40030, `server/ipv6watch.js`) → **túnel pela conexão do site** (`/voz-tunel`,
  `server/voztunnel.js`, `public/voztunnel*.js`), com voz, câmera e tela (até 1080p, ~60% da taxa direta; o nativo de 120
  FPS não passa pelo túnel). O TURN da Cloudflare foi testado e descartado (só IPv4).
- **Clipes automáticos** (`public/autoclip*.js`): quando a call explode, o lance da própria transmissão é salvo sozinho
  (sempre no aparelho, nunca posta sozinho).
- **Resenha 2.0** (visual): grafite frio, azul elétrico, fonte Geist (`public/v2.css`); atividades num botão só (foguete)
  com lançador; menus e categorias no estilo do Discord. "Visual clássico" em Aparência → Layout.
- Central de **boas-vindas** do servidor (`server/onboarding.js`), **cadastro por código de convite**, Administração →
  Usuários e Servidores, abertura sem esperar o WebSocket, sorteio de times e fila do lobby, "retomar de onde parou",
  soundboard com corte no app, filtro Forte sem picotar.

**Nesta sessão (26/11, pedido do dono):**
| Commit | O quê | Teste |
|---|---|---|
| `6a53c0d` | Decisões do dono: `VOICE_JOIN` rajada 10 e 2/s; aviso de amizade desfeita **desligado** por padrão; instalador sem `dxcompiler.dll` (`desktop/afterpack.js`) e WebGPU desligado (`disable-blink-features=WebGPU`) | — (dxcompiler: só no Windows) |
| `81329e3` | Salas de voz: limite, senha, orador prioritário (permissão `PRIORITY = 2048`), pedir a vez, sussurro (o SFU pausa a voz para quem não é alvo; mídia direta e túnel) — `server/voicerooms.js`, `public/voicerooms.js` | `voice-rooms-test` (3 navegadores, kbps de verdade) |
| `5415d73` | Eventos: vagas por função com modelos por jogo, lista de espera com promoção automática, evento semanal | `events-roles-unit-test`, `events-test` |
| `7cdac73` | Importar a estrutura de um servidor do Discord por **link de modelo** (discord.new): cargos, categorias, canais, permissões — `server/discordimport.js` | `discord-structure-test` (Discord falso) |
| `ceb2b9f` | Interface mais leve: Editor de código fora do foguete (opção em Recursos extras), Sons com grupos fechados; **navegação inferior no celular** (`public/mobile.js`) | `mobile-test`, `community5-test` |
| `45313f3` | Máxima (GTCRN): **pausar no silêncio**, opção experimental desligada | `gtcrn-pause-test`; `noise-cpu` (abaixo) |
| `edeec82` | App desktop: **atualização por diferença** (só o `app.asar`) com volta ao instalador completo — `desktop/boot.js`, `desktop/overlay.js` | `overlay-unit-test`; Electron carregando de um asar externo conferido aqui |

Medido (GTCRN pausado, `MODES=gtcrn,gtcrn-pausa PERIOD=8 TALK=2 SECS=16 ROUNDS=3 node scripts/noise-cpu.mjs`, 2 s de fala a
cada 8 s, 3 rodadas alternadas): total 11,91% → 11,03% de um núcleo; thread de áudio 10,08% → 8,31%. Menos que o teto
estimado (~6–7 pontos): o detector de voz (RNNoise) continua rodando e o GTCRN só pausa depois de 2 s de silêncio.

**O que depende do dono (desta sessão):**
1. **Teste de escuta** da "Pausar a Máxima no silêncio" (Configurações → Voz, com a Máxima): o começo da primeira
   palavra depois de um silêncio pode sair cortado (~30 ms). Se ficar bom, pode virar padrão.
2. **Atualização por diferença** (desligada no servidor): depois do próximo push para a `main`, a release passa a ter
   `Resenha-app-X.asar` e `.sig`. Instale essa versão pelo instalador normal; na release SEGUINTE, ligue com
   `echo 1 > ~/resenha-data/desktop-asar.txt` e confira no `main.log` do app: "atualização por diferença baixada e
   conferida" e, ao reabrir, "abrindo a versão X recebida por diferença". Se algo der errado, apague o arquivo
   `desktop-asar.txt` e tudo volta ao instalador completo. Precisa ser no Windows 10 e 11.
3. **`dxcompiler.dll` removido**: na próxima versão, conferir que o app abre, transmite e mostra vídeo normalmente (o
   WebGPU fica desligado). Se algo de vídeo quebrar, tirar `afterPack` do `desktop/package.json`.
4. Salas com senha/limite, sussurro e eventos com funções com a turma de verdade.

## O que foi feito (commits, do mais antigo ao mais novo)

Números em % de **um núcleo** (Xeon 2,1 GHz, 4 núcleos, sem GPU, Chromium 1243 sem janela), memória em PSS.

| Commit | O quê | Antes → depois (medido) |
|---|---|---|
| `deccd8e` | Mudo para a IA de ruído: a porta por voz (`vadgate-worklet.js`) rodava o RNNoise sobre zeros com o microfone fora da cadeia | Chamada mutada: RNNoise 17,7% → 14,0%; GTCRN 18,9% → 14,3% |
| `deccd8e` | Selo "AO VIVO" (`ux.css`): anel em `::after` com `transform`/`opacity` em vez de `box-shadow` | Thread principal de quem transmite: 7,0% → 4,2% |
| `deccd8e` | `electronLanguages: ["pt-BR", "en-US"]` (`desktop/package.json`) | Pacote do NSIS 125,98 → 117,45 MB; instalado 379,4 → 329,5 MB |
| `deccd8e` | `em-chamada.json` só gravado quando muda (com gente em chamada, continua a cada 10 s: o deploy exige) | 8.640 gravações/dia sem chamada → 0 |
| `7513e39` | A cadeia de IA para com o microfone fechado por **qualquer** motivo (PTT solto, moderação) | PTT solto: 16,5% → 12,7% |
| `df5089e` | Detector de tela preta (`meterBlack`) lê o quadro com `MediaStreamTrackProcessor` + `copyTo` | Renderer de quem transmite em 90 s: +168 MB → +6 MB |
| `acc8259` | Animações `lfgpulse` e `boteq` no compositor | 60 recálculos/s (+60 layouts/s no `boteq`) → 0 |
| `d45e6b1` | `lc-stream` (Windows 11, janela): fim do vai-e-volta WGC↔DXGI a cada ~5 min. Diagnóstico da captura registra quedas de mídia, de conexão e do controle de qualidade | Simulação de 30 min: 13 trocas → 5, todas nos primeiros 4 min |
| `a454209` | `lc-stream` DXGI: janela do jogo coberta por outra (Alt+Tab em "janela sem bordas") repete o último quadro em vez de mostrar a janela da frente | Não executado no Windows |
| `68bf041` | App desktop: versão baixada em segundo plano é instalada na próxima abertura (`desktop/updready.js`) | Não executado no Windows |
| `327ed9d` | **Queda do WebSocket não tira mais da chamada**: o servidor segura a sala 15 s (`holdVoice`, `VOICE_GRACE_MS`) e o app retoma (`VOICE_RESUME`, `voice.resume()`); a transmissão continua | Teste: com o código antigo o outro vê sair e a transmissão para; com o novo, nada |
| `c6034af` | Ferramentas de medição em `scripts/` e este documento | — |
| `5aa525b` `2977d97` | Testes: `ux-test`/`freeze-report-test` (CSP), `call-restart-test`, `voice-network-test`, `black-capture-test` | CI da `main` vermelho por eles → passam (rodando direto: `call-restart` 3 de 4 abaixo do limite antigo → 5 de 5 ok) |
| `f3902a1` | Estatísticas: quedas da mídia da chamada (`voice_reconnect`/`voice_recovered`) contadas, também minimizado | Eventos descartados → contados por motivo |
| `cccf096` | Modo reserva do Windows 10: Alt+Tab não mostra a janela da frente (`lc-audio` `over` + envio sem trilha) | Teste: 0 quadros para quem assiste com o jogo fora; não executado no Windows |
| `91b0a78` | Atualização numa abertura escondida reabre escondida | Não executado no Windows |
| `b43f82c` | `skShine` e `uoSlide` no compositor | Esqueletos 5,79% → 0,10% e barra 5,04% → 0,09% da thread principal |
| `b7eec79` | "Quem fala" dos outros pelo nível dos pacotes (sem Analyser por pessoa) | Por pessoa remota: Padrão 9,78% → 8,37%; RNNoise 11,43% → 10,73% |
| `2c676a7` | Clipes da própria transmissão pelo Chromium com os quadros do enviador (sem MediaRecorder) | Custo dos clipes: 1080p30 +14,9 → +0,5 ponto; 720p30 +10,1 → +4,6 |
| `e45e515` | Estatísticas: consumo real do app desktop por modo (faixas, a cada 5 min) | — (telemetria nova) |
| `a5b4714` | CI no Windows: nativos de verdade, atualização e instalador instalado em silêncio | Ainda não rodou (só depois do push) |

Testes novos: `mute-idle-test`, `emchamada-test`, `voice-resume-test`, `updready-test`, a leitura YUV/RGB no
`black-capture-test` e `janela_wgc_que_congela_nao_fica_trocando` no `lc-stream` (`cargo test`). Cada um falha no
código antigo.

**Precisa só atualizar o servidor:** mudo/PTT, animações, memória da transmissão, diagnóstico, `em-chamada.json`,
retomada da voz, quedas de mídia e consumo real nas estatísticas, "quem fala" pelos pacotes, clipes da própria
transmissão, esqueletos e barra de atualização, aviso `away` e `pause_producer` no servidor. **Precisa de nova versão do app desktop:** troca WGC/DXGI, janela coberta, atualização na abertura,
instalador menor (já na v1.0.54), modo reserva do Windows 10 (`lc-audio` novo + `appaudio.js`/`main.js`/`preload.js`),
atualização escondida (`main.js`/`updready.js`/`updsplash.js`).

## Chamada e transmissão: quedas e "sair e entrar" (nov/2026, 2ª passagem)

Pedido: o prompt 2 de [PROMPTS.md](PROMPTS.md) (gastar menos e se recuperar melhor, sem perder qualidade). Branch
`claude/jolly-galileo-cin4x4`. Comparações com o código de partida (`81489a8`) numa worktree, na mesma máquina
(container, 4 núcleos, Chromium 1243 sem janela, sem GPU).

**O que os números de partida já diziam:** os alvos de thread principal (`call3` ≤ 10%, `watching` ≤ 16%, `streamer`
≤ 16%) já estavam batidos antes de mexer: 1,7%, 2,2% e 4,2%. O custo de verdade é codificar e decodificar o vídeo no
Chromium (navegador inteiro, roteiro de 10 min: quem transmite 1080p ~70% de um núcleo, quem assiste ~30%), que no app
desktop vai para a placa de vídeo ou para o `lc-stream`. Nada foi mexido no caminho da mídia: a prioridade 1 era não
piorar qualidade.

| Commit | O quê | Antes → depois (medido) |
|---|---|---|
| `e066e3e` | `perf-roteiro.mjs`: roteiro fixo de 10 min (3 navegadores, 1080p60, 2 assistindo, mudo/desmudo a cada 20 s, relé UDP derrubando a rede do servidor 8 s e a de quem transmite 15 s) | — (ferramenta) |
| `3d1d2d5` | **Sair e entrar na mesma sala** (o `rejoin()` da recuperação faz isso): o aviso atrasado da própria saída tirava da entrada nova (`ownLeaveEcho`); passando do limite de entradas por segundo o servidor ignorava o `VOICE_JOIN` sem resposta e o app ficava "conectando" para sempre (agora `WS_KEEP`: guarda e aplica quando sobra ficha; `VOICE_LEAVE` cancela; `VOICE_STATE` espera a entrada); a mídia cancelada da entrada anterior virava "Falha ao conectar a voz" e `voice_fail` | Sonda de 40 ciclos: 20 ruins → 0. `voice-join-race-test`: antigo 15 de 30 ruins e o erro na tela; novo 0. `perf-stress` `joinLeave15`: 1.484 → 689 ms por ciclo (2 de 15 ciclos travavam 10 s) |
| `3d1d2d5` | **Queda de rede de até 15 s**: em chamada, no máximo ~2 s entre tentativas de reconectar (era até 10 s ±50%); a conferência da sessão (`GET /users/0`) não segura mais a reconexão; tentativa que não abre em 6 s é refeita; evento `online` reconecta na hora; tolerância do servidor 15 → 20 s | `voice-outage-test` (15 s sem rede, tolerância padrão): antigo falha em 5 itens (sai da sala para os outros, transmissão para); novo reconecta 1,3 s depois de a rede voltar. Roteiro de 10 min: antigo, os 2 que assistiam viram quem transmite sair e a transmissão terminou parada; novo, ninguém saiu e a transmissão seguiu |
| `8b8d654` | Testes: queda simulada por `/gateway-sem-rede` (outra porta a CSP bloqueia e a tentativa nunca avisa que fechou); cenários do selo AO VIVO no `perf-anim` | — |

**Roteiro de 10 min, mesmo trecho nas duas rodadas (0–385 s, antes da queda de quem transmite)** — CPU em % de um
núcleo do navegador inteiro (média / p99 / máximo) e áudio inventado para tapar buraco (inclui a queda de 8 s do servidor):

| | Antes | Depois |
|---|---|---|
| Quem transmite (fala + 1080p60) | 71,9 / 91,0 / 91,9 | 68,7 / 84,9 / 90,1 |
| Quem assiste (Bruno) | 32,7 / 38,4 / 45,7 | 31,3 / 39,1 / 47,1 |
| Quem assiste (Carla, muda/desmuta) | 30,7 / 37,6 / 41,7 | 29,5 / 37,2 / 44,5 |
| Áudio tapado (Bruno / Carla / quem transmite) | 2,04 / 2,00 / 2,14% | 2,06 / 2,01 / 2,13% |
| Vídeo recebido (10 min inteiros) | 1080p, 19,5 FPS, 0% perdido, 3 congelamentos (1,0 s) | 1080p, 19,7 FPS, 0% perdido, 0–1 congelamento (0–0,6 s) |
| Viu alguém sair / transmissão no fim | 2 viram / parada | 0 / no ar |

Ou seja: CPU e qualidade iguais dentro do ruído (nada mudou na mídia); a diferença é a queda. O container não codifica
1080p60 por software: ~20 FPS chegam a quem assiste nas duas versões. Os ~8 s "sem imagem" são as duas quedas (a de 8 s
do servidor é sem rede para todos).

**Não atingido:** `joinLeave15` ≤ 400 ms. Entrar leva 40–80 ms (sonda, com 3 pessoas e RNNoise); o `perf-stress` sai e
entra mais de uma vez por segundo e bate no limite contra abuso do `VOICE_JOIN` (rajada de 5, depois 1 por segundo,
`WS_RATE` em `server/index.js`). Antes a entrada passando do limite se perdia (ciclo de 10 s); agora espera a vez
(~1 s). Chegar a 400 ms exige afrouxar esse limite: **decisão do dono**.

**Medido, causa não achada:** com a pessoa transmitindo e olhando a sala, **toda** animação da página roda na thread
principal (o selo "AO VIVO", `livePulse`, faz 61 recálculos de estilo/s e ~3,4% da thread principal). Isolada, a mesma
animação fica no compositor (0/s); na página inicial, transmitindo, também. Esconder a sala, `#app` inteiro ou qualquer
quadro não muda; não há `<video>` no documento; não é o detector de tela preta nem o buffer de clipes (desligado por
padrão para a própria transmissão). Próximo passo: trace com `cc` e `viz` (`disabled-by-default-cc.debug`) para ver o
que pede um quadro principal a cada vsync, ou bissecar o que `stage.js` monta só com a própria transmissão no ar.

**Orçamento (`perf-budget --base`)**: três itens apareceram como "piorou" na primeira rodada e eram ruído, conferido
alternando as duas versões na mesma máquina (5 pares; 2 com a ordem invertida, porque o 2º de cada par saía pior):
abertura (thread principal, ms) antigo 223/413/323/265/349 × novo 369/440/379/283/329; mensagens enviadas no
`perf-stress` (`muteSpam/wsOutTotal`, é o total desde a abertura da página, não só do teste) antigo 1.738/2.412/2.086 ×
novo 2.734/2.145/2.416; quem transmite no `perf-audit` (janela de 5 s) antigo 4,2/7,7/5,7/5,7/6,1 × novo
9,4/10,1/6,5/6,5/7,0 — com o `perf-streamer` (janelas de 15 s, alternando): antigo 4,75/5,07% da thread principal e
46,9/49,3% do navegador × novo 4,31/4,44% e 46,0/46,6%. `perf-soak` de 10 min (tendência por hora): memória JS
1,72 → 1,94 MB/h, navegador 65,5 → 44,2 MB/h, servidor 61,1 → 54,1 MB/h, consumidores sobrando no SFU 0 → 0.
`idleChat/layoutsPerS` e `stylePerS` (2,3/s) já estouravam o orçamento antes, igual nas duas versões.

**Testes** (um por vez, `run-tests.mjs`): `check` 405 arquivos ok, lint 0 erros, rápidos 6 de 6; de ponta a ponta da
área (voz, chamada, transmissão, recuperação, `gateway-limits`, `account-security`, `ui-test`): **36 de 38**, com
`callinvite-test` instável (passou na 2ª). Os 2 que falham falham igual no código de partida: `screen-release-test`
("voltar ao Descobrir mostra as seções", já listado abaixo) e `reconnect-storm-test` ("todos de volta em menos de 6 s":
antigo 11.654 ms, novo 11.617 ms; usa `reconnectDelay` sem o teto novo, a mesma conta de antes).

### O que medir no Windows (dono)
Precisa só atualizar o servidor (`sh deploy/umbrel.sh`): tudo desta passagem está em `public/` e `server/`; o app
desktop pega a interface nova sozinho.
1. **Queda de verdade no meio da chamada, transmitindo**: em chamada com alguém assistindo, desligue o Wi-Fi (ou tire o
   cabo, ou desconecte a VPN) por ~10 s e religue. Esperado: ninguém vê você sair, a transmissão volta sozinha em
   poucos segundos. Depois, no servidor:
   `docker logs resenha 2>&1 | grep "\[voz\] conexão de quem está em chamada caiu"` — deve aparecer "aguardando 20 s".
2. **Mesmo teste com 25 s de queda**: aí deve sair da sala (passa da tolerância) e voltar sozinho quando a rede voltar.
3. **Consumo transmitindo, antes e depois de atualizar** (nada mudou na mídia; serve para confirmar que não piorou):
   `powershell -ExecutionPolicy Bypass -File medir-resenha.ps1 -Label transmitindo -Secs 120`, transmitindo um jogo
   com alguém assistindo, nas duas versões.
4. **Decidir o limite de entradas por segundo** (`VOICE_JOIN: [1, 5]` em `server/index.js`): hoje, passando de 5
   entradas seguidas, cada uma espera ~1 s. Para gente de verdade não faz diferença; só o `perf-stress` sente.

## Acabamento e pendências (nov/2026, 3ª passagem)

Pedido: fechar as pendências conhecidas (visual que o crítico ainda reprovava, lint, testes que falhavam neste ambiente e
uma varredura de bugs), sem recurso novo e sem mexer no que espera dados ([PROXIMAS-CORRECOES.md](PROXIMAS-CORRECOES.md)).

**Limpeza.** `npm run lint`: 58 avisos → **0** (só o que estava mesmo sem uso; a busca antiga de `inbox.js` não era mais
chamada). Os 3 testes que falhavam aqui passam, mexendo só nos testes: alertas de saúde da máquina desligados no servidor de
teste (`test-server.mjs`, 35 testes, e `community-test`) e `screen-release-test` comparando com as seções da 1ª visita ao
Descobrir (as de notícias e torneios vêm da internet).

**Visual (5 rodadas do crítico, o limite).** Entrar na chamada: o próprio quadro entra no clique (`roomVoice`, estado
local até o do servidor), quem já transmite tem o quadro reservado desde a prévia, os quadros deslizam quando alguém
entra ou sai (FLIP, só transform/opacity), vídeo sem o 1º quadro mostra o avatar ou "conectando" em vez de preto, os
controles e o "Voz conectada" sobem ao entrar e há um "Entrar" só. Abrir o app: o esqueleto tem o CSS inline no
`index.html` (os CSS vieram para o `<body>`, depois dele: pinta antes deles), a forma da tela real, e só sai quando a 1ª
tela está inteira (mensagens, avatares e imagens à vista; teto 1,5 s), de uma vez. Médios: perfil da DM com esqueleto e
guardado; "Administração" perguntada logo depois da abertura; setas de cargo desativadas com contorno; avatar sem círculo
vazio quando outro tamanho da mesma foto já carregou; lateral sem a transição de `padding-left` (o texto deslizava).

**O que o último crítico (rodada 5) ainda aponta**, com o motivo de ter ficado:
- corte seco ao abrir/fechar as configurações e trocar de tela: regra do dono (fade entre telas rejeitado; a 5ª rodada
  confirmou o motivo: o fade de saída do esqueleto deixava as barras por cima do texto, desfeito);
- microfone e câmera fora da barra da chamada (ficam no painel da esquerda): decisão de design anterior;
- rastros no vídeo transmitido e o "falando" piscando: o codificador por software do container e o bipe do microfone
  falso do teste, não o app;
- 600 ms de tela lisa no começo: o tempo de a página chegar (era ~900 ms);
- esqueleto da abertura com a forma exata do canal que vai abrir: exigiria montar o esqueleto a partir do canal (recurso
  novo). O de agora é o de uma tela típica (imagem e enquete);
- menores: "RE" × "RdG" no cartão "Em chamada", "ana, bruno e mai…" cortado, cores de botão principal (verde × índigo),
  abas de computador no celular, larguras dos botões "Alterar"/"Editar" na conta.
Depois da rodada 5 foram corrigidos, conferidos só nas capturas (sem 6ª rodada, a pedido do dono): troca seca do
esqueleto, `box-sizing` do esqueleto (as colunas saltavam 32 px), vídeo trocando com o aviso no mesmo quadro, medidas do
esqueleto do perfil da DM, um "Entrar" só, controles subindo, esqueleto do chat da DM.

**Bugs achados e corrigidos** (cada um com teste que falha no código antigo):

| Commit | Bug | Teste |
|---|---|---|
| `032fcbc` | Aba de canal: o ponto de não lida ficava na aba aberta depois de lida, e a aba de outro canal não ganhava ponto nem número (a barra só era redesenhada ao navegar). **Não era da janela sem foco do teste** | `tab-unread-test` (antigo 4 de 5 falham) |
| `e564087` | Servidor: `SFU_REJOIN` devolvia a voz a quem foi mutado ou ensurdecido pela moderação | `sfu-guard-test` (`producerPaused` false no antigo) |
| `e564087` | Servidor: vídeo marcado como `mic` (e áudio como `cam`) passava pela permissão Vídeo da sala | `sfu-guard-test` |
| `e564087` | Servidor (sem teste: exigem falha do mediasoup ou um par perdido por 3 min): roteador que falhou ficava preso na sala; transporte RTP do bot de música vazava se o produce falhasse; retrato da chamada para o processo de voz só ia quando mudava, e a limpeza de pares fantasmas nunca rodava em chamada parada | — |
| `fac7fcb` | Gateway: a rede voltando enquanto o socket antigo fechava deixava 2 conexões abertas (cada evento tratado 2 vezes) | `ws-dup-test` |
| `da41eff` | Preferências com o armazenamento do navegador cheio ou bloqueado: a exceção parava antes do envio à conta | `prefs-storage-test` |
| (app desktop) | `desktop/main.js`: `download()` não fechava nem apagava o `.part` nos caminhos de erro (no Windows a próxima tentativa podia não conseguir apagar/renomear); `set-settings` com `null` lançava | sem teste aqui: só no Windows (precisa de nova versão do app) |

**Achados duvidosos (não mexidos):**
- servidor: duas entradas seguidas na mesma sala tirando o par da 2ª do SFU (`sfuLeave` no `then` da 1ª) — não se
  reproduziu com 2 `VOICE_JOIN` seguidos (`sfu-guard-test` cobre o caso e passa);
- servidor: entrada no meio da morte de um worker fica numa sala órfã sem `SFU_RESET` (corrida estreita);
- servidor: o bot de música não volta depois que um worker do mediasoup morre (o `notify` dele é vazio);
- servidor: moderador tira o surdo e o servidor retoma consumidores de microfone que o app pausou (ensurdecido por conta
  própria): só banda, o app silencia na saída;

**Desempenho** (`perf-audit`, container, alternando as duas versões na mesma máquina; antigo = `b150ac0`):

| Medida | Antes | Depois |
|---|---|---|
| Abertura: thread principal (ms, 3 pares) | 206 / 191 / 234 | 204 / 190 / 197 |
| Abertura: até pronto (ms) | 1.202 / 1.195 / 1.212 | 1.076 / 1.060 / 1.191 |
| Abertura: KB baixados | 568 | 573 |
| Chat parado: CPU | 0,4% | 0,3% |
| Chamada com 3: CPU / layouts por s | 1,4% / 1 | 1,4% / 1 |
| Assistindo / transmitindo: CPU | 1,2% / 3,4% | 1,3% / 2,8% |
| Vazamento em 60 s (nós, listeners, heap) | 0 / 0 / +0,03 MB | 0 / 0 / +0,03 MB |

`perf-budget --base`: nada piorou de verdade; a 1ª rodada marcou "+55%" na thread principal da abertura (328 ms) e era
ruído (os 3 pares acima). `idleChat/layoutsPerS` e `stylePerS` (2,3/s) continuam acima do orçamento, iguais antes e depois.

**Bateria completa nesta máquina** (`node scripts/run-tests.mjs`, 143 testes, 54 min): **141 de 143.** Os 2 que falham
falham igual no código de antes (`b150ac0`, conferido na worktree `/home/user/base`): `gifs-test` (o seletor de GIFs não
carrega as imagens: "Waiting for selector .gifpicker .gtile img") e `community2-test` ("Marcar como spoiler só para mim
cobre a mensagem e fica guardado na conta"). Os 3 de antes (`community`, `focus-fly`, `screen-release`) agora passam.
Próximo passo: ver se os dois dependem da internet (GIFs) ou são defeito do app (spoiler), com o motivo na 1ª tentativa.

**Lição:** o banco preparado `.testdata-churn` é alterado pelo `perf-churn`/`perf-inp` rodados à mão (eles usam a pasta
direto) e o `namefx-emoji-test` passa a falhar ("Waiting for selector .cx-opt[title=Emoji]"). Apagar a pasta e deixar o
`run-tests` preparar de novo resolve.

### O que testar no Windows (dono)
Quase tudo desta passagem está em `public/` e `server/`: basta atualizar o servidor (`sh deploy/umbrel.sh`); o app desktop
pega a interface nova sozinho. Em `desktop/main.js` só os dois cuidados do download e do `set-settings` (entram na próxima
versão do app; **não executado no Windows**). Nada mudou nos nativos.
1. **Abrir o app** (fechado de vez, pela bandeja → Sair, e aberto de novo): o esqueleto aparece logo, com a forma da tela,
   e troca de uma vez pela tela inteira (sem mensagem sem foto nem imagem vazia aparecendo depois). Com a internet lenta,
   no máximo 1,5 s de esqueleto.
2. **Entrar numa sala com alguém transmitindo e alguém de câmera:** a grade monta uma vez (seu quadro junto), o quadro da
   transmissão mostra "Conectando…" até a imagem chegar e o da câmera mostra o avatar, nunca preto. Só um botão "Entrar".
3. **Moderação:** com outra conta, mute alguém pelo menu do participante (Mutar no servidor); essa pessoa desliga o Wi-Fi
   por ~5 s e religa. Esperado: continua mutada (ninguém a ouve). No servidor:
   `docker logs resenha 2>&1 | grep "sfu rejoin"` não deve mostrar erro.
4. **Abas:** deixe duas abas abertas (botão + na barra de abas), uma em cada canal. Mensagem no canal da outra aba: o ponto
   aparece nela; uma @menção vira número; ao abrir a aba, some. A aba do canal aberto nunca fica com ponto.
5. **Wi-Fi caindo e voltando** (troca de rede): depois de voltar, cada mensagem nova aparece uma vez só (antes podia
   aparecer duplicada, com som duplo).
6. Consumo (só para conferir que não piorou): `powershell -ExecutionPolicy Bypass -File medir-resenha.ps1 -Label chat -Secs 60`
   parado no chat, antes e depois de atualizar o servidor.

## Relatos dos amigos e "jogar junto" (nov/2026, depois da 3ª passagem)

- **Fechar pelo X com "Fechar para a bandeja" desligado** (`15cc853`): a janela era destruída mas o app seguia vivo só na
  bandeja (o `window-all-closed` só encerra com `quitting`), e clicar no ícone dava "TypeError: Object has been destroyed"
  (`main.js:265`). Agora o X encerra o app nesse caso; bandeja e atalhos conferem se a janela existe. Precisa de nova
  versão do app. **Não executado no Windows.**
- **Bot de música demorando, principalmente em playlist** (`677ec0c`): lista, áudio da 1ª faixa e entrada do bot agora
  correm juntos. `music-start-test` (yt-dlp falso, 2 s por chamada): até tocar 4.219 → 2.167 ms. Só servidor.
- **Transmissão preta/congelada no Windows 11 que volta reiniciando o app**: **não corrigido** (sem como reproduzir). O
  programa nativo já reconstrói tudo quando a placa de vídeo é perdida e recria o DXGI em troca de resolução/tela cheia; no
  caminho do Chromium a recuperação automática só existe para tela cheia exclusiva confirmada. Próxima vez, antes de
  reiniciar: botão de transmissão → "Diagnóstico da captura" → copiar; trocar o método de captura ali (reinicia só o vídeo,
  serve de contorno); e o `%APPDATA%\Resenha\main.log`.
- **Jogar junto** (pedido do dono, estilo Remote Play Together/Parsec): quem assiste entra como **jogador 2, 3 ou 4** com
  o próprio controle (Xbox, DualSense…, pela Gamepad API); no PC de quem transmite cada um vira um controle de Xbox 360
  virtual (ViGEmBus), o dono continua o jogador 1. Pedido + aceite, "aceitar os próximos nesta chamada", lista de jogadores
  no aviso com o botão de tirar, só controle (nunca mouse/teclado). O driver é instalado pelo app: instalador oficial
  v1.22.0 (último; projeto arquivado em 2023) conferido por SHA-256 e pela assinatura "Nefarius Software Solutions e.U."
  antes de abrir com o UAC. Peças: `server/remote.js` (kind `pad`, vagas), `native/lc-input` (vagas 0..3, `padoff`,
  `padcheck`), `desktop/remote.js` (várias sessões, instalação), `public/remote.js` e `share.js`. Testes: `remote-test`
  (+23 verificações) e `cargo test` do `lc-input` (12); `cargo check --target x86_64-pc-windows-gnu` passa. Precisa de
  nova versão do app desktop (o `lc-input.exe` e o `desktop/`). **Não executado no Windows.**

- **Valorant em "janela sem bordas" mostrando a janela de baixo** (relato do dono): a captura de JANELA do Chromium
  falha com jogo sem bordas. A correção de antes (`chromiumOnWindow`) só valia para tela cheia exclusiva com a captura
  nativa no Windows 10; a 30 FPS (padrão) no Windows 11 a transmissão ia direto pela captura de janela. Agora, jogo que
  cobre o monitor (`fullscreen`, ou o novo `nearFull` do `lc-audio --windows`: até 32 px a menos de cada lado, a mesma
  regra do recorte do DXGI) vai pela TELA do monitor do jogo também sem o nativo e no Windows 11, desde que o app tenha
  o vigia `over` (senão continua na janela) e haja SFU. A transmissão nasce sem trilha no envio até o 1º aviso do vigia
  (a Resenha costuma estar na frente ao começar) e pausa no Alt+Tab. Peças: `public/voice.js` (`gameCoversMon`,
  `gameWindowViaScreen`, `watchOver`, `sfuProduce`), `native/lc-audio` (`nearFull`), `desktop/main.js`,
  `public/userbar.js`. Teste: `borderless-test` (+ `screen-over-test`, `gameshare-test`). O `nearFull` precisa da nova
  versão do app; com o app atual já vale para jogo detectado como tela cheia. **Não executado no Windows.**
- **Vídeo do YouTube do chat piscando preto no app** (relato do dono): o player é um iframe, e as correções de piscada
  (`filter: opacity(.999)` e o ponto anti-VRR de `vrrfix.js`) só alcançavam `<video>` da página e o Watch Together. O
  iframe do cartão e da tela vertical recebem o filtro (`features.css`) e avisam o anti-VRR (`media.js`); com o próprio
  iframe em tela cheia o ponto sobe para a camada do topo (popover), já que dentro do iframe ele não é desenhado. Só
  servidor. Teste: `borderless-test`. **Não executado no Windows.**

### O que testar no Windows (jogar junto e bandeja)
1. **Bandeja:** desmarque "Fechar para a bandeja", clique no X: o ícone some e `Resenha.exe` sai do Gerenciador de Tarefas.
2. **Driver:** num PC sem o ViGEmBus, transmita um jogo; outra pessoa pede "Entrar como jogador". No pedido, "Instalar o
   driver": o Windows pede permissão, o instalador abre; ao terminar, o pedido libera "Deixar jogar" (sem reiniciar o app).
   Conferir no `main.log` que não aparece "ViGEmBus recusado".
3. **Jogadores:** com o seu controle ligado (jogador 1), aceite dois amigos: no jogo devem aparecer os jogadores 2 e 3
   (`joy.cpl` no Executar mostra os controles de Xbox 360 a mais). Testar com um controle de Xbox e um DualSense do lado de
   quem joga (pelo app ou pelo Chrome/Edge).
4. **Tirar e sair:** tirar um jogador pelo aviso, e um jogador sair por "Sair do jogo": o controle dele some no `joy.cpl`
   e o do outro continua. `Ctrl+Alt+Shift+Q` tira todos.
5. **Latência:** os comandos passam pelo servidor (WebSocket). Medir com um jogo de ritmo rápido se o atraso incomoda.

## Jogar junto reformulado e a bateria a 100% (nov/2026, 4ª passagem)

**Plano, medições e checklist completos em [REMOTE-PLAY.md](REMOTE-PLAY.md).** Resumo:
- Bateria: `gifs-test` e `community2-test` falhavam pelo aviso "Disco quase cheio" desta máquina, que cobria o menu e
  segurava o clique (`38ad009`): o aviso só de texto deixa o clique passar e o `run-tests` desliga o alerta de disco.
- Bot de música volta ao SFU depois que o worker do mediasoup morre (`9fbc97f`): `music-worker-test` passa (mata o
  worker de verdade; quem refaz a mídia volta a receber o produtor do bot).
- `captura-metodo-test` passou a falhar no passo 11 ("nativo falhou com jogo em TELA CHEIA → quem assiste vê pelo
  Chromium"), nas 2 tentativas, depois do `47b22d8` (Valorant sem bordas). **Não investigado.** Comparar com a worktree
  `/home/user/audit` (commit anterior).
- Jogar junto (etapas 1–6 de REMOTE-PLAY.md): comandos sem a fila de 16 ms; participação única com permissões
  independentes e janela Jogadores; perfil de jogo a 60 FPS; painel Desempenho; mouse travado (nova versão do app). O
  receptor com `jitterBufferTarget = 0` foi medido sem efeito e não entrou. DataChannel: só se o teste com 2 PCs mostrar
  o TCP segurando comandos (critério em REMOTE-PLAY.md, seção 8).
- **Bateria completa depois de tudo: 147 de 148** (57 min); só o `captura-metodo-test` (acima).
- **Falta o dono:** validação com 2 PCs nos dois sentidos e em redes diferentes (REMOTE-PLAY.md, seção 8); nova versão do
  app desktop para o mouse travado; push e deploy quando autorizar.

## Como medir (ferramentas em `scripts/`)

| Ferramenta | Mede |
|---|---|
| `perf-call-states.mjs` | CPU da chamada por estado (ligado, mutado, ensurdecido ou um estado próprio). Ex. PTT solto: `STATES="ligado:() => { const v = window.__lc.voice; v.prefs.inputMode = 'vad'; v.setPtt(false); v.applyMute(); },ptt:() => { const v = window.__lc.voice; v.prefs.inputMode = 'ptt'; v.setPtt(false); v.applyMute(); }"` |
| `perf-streamer.mjs` | Quem transmite: recálculo de estilo, layout, thread principal e CPU total |
| `perf-stream-memory.mjs` | Memória por ciclo de transmissão, com bisseção (`NOMETERS`), memória por alocador (`DUMP=1`), heap snapshot e pressão de memória simulada |
| `perf-modes.mjs` | Os modos da auditoria (ocioso, servidor, voz, transmitindo, assistindo, depois de sair) |
| `noise-cpu.mjs`, `media-cpu.mjs`, `perf-audit.mjs`, `proc-cpu.mjs` | Já existiam (IA de ruído, clipes/E2EE, abertura e telas) |
| `perf-anim.mjs` | Uma animação sozinha na tela: recálculos de estilo/s, layouts/s, % da thread principal |
| `perf-open.mjs` | Abertura: tempo até pronto, thread por tipo, bytes, cobertura de JS/CSS (`CPU=4`, `BLOCK=` experimento) |
| `perf-clip-own.mjs` | CPU de quem transmite com os próprios clipes: sem clipes × MediaRecorder × quadros enviados |
| `perf-roteiro.mjs` | Roteiro fixo de 10 min (`MIN=`): 3 navegadores, 1080p60, quedas de rede pelo relé UDP; CPU e memória por papel (média, p99, máximo), o que cada um recebe (getStats a cada 1 s), quem viu alguém sair |
| `remote-latency.mjs` | Jogar junto: comando (ida), comando → tela e captura → exibição de ponta a ponta, rede simulada (`NET=wan:ms:var:perda`), `PROFILE=0`/`PANEL=1` para comparar |
| `medir-resenha.ps1` | **No Windows do dono**: CPU, memória privada, GPU e VRAM por processo do Resenha (`-Label modo -Secs 60`, grava CSV) |

- **Voz de verdade no microfone falso:** baixe `https://raw.githubusercontent.com/microsoft/MS-SNSD/master/clean_test/clnsp1.wav`,
  converta com `ffmpeg -i clnsp1.wav -ar 48000 -ac 1 -c:a pcm_s16le voz.wav` e use `WAV=voz.wav`. O GTCRN abafa a
  "fala" sintética, então para medir nível com GTCRN só serve voz real.
- **Comparar com o código antigo:** suba uma worktree no commit antigo (`git worktree add --detach ../base <commit>`,
  `npm ci`), copie a ferramenta e rode as duas versões em sequência, na mesma máquina.
- **Instalador Windows sem wine:** em `desktop/`, `npm ci`, crie `native/lc-*.exe` de mentira com o mesmo tamanho e
  rode `npx electron-builder --win nsis -c.win.signAndEditExecutable=false -c.directories.output=<pasta>`. O NSIS final
  falha (precisa de wine), mas o `*.nsis.7z` (o pacote que vai dentro dele) é gerado com o mesmo compressor da release:
  compare esse arquivo.
- **`lc-stream`:** `cargo test` roda no Linux. `cargo check --target x86_64-pc-windows-gnu` (alvo instalado) confere o
  código do Windows. Executar, só no Windows.

## Lições desta sessão (não repetir)

- **O "AO VIVO" só aparece para quem transmite**, não para todos (a auditoria tinha dito o contrário).
- **Contar trilhas com `WeakRef` engana:** o `deref()` segura o objeto até o fim da tarefa. Use heap snapshot.
- **Memória que cresce e volta com `Memory.simulatePressureNotification`** é cache, não vazamento. Desenhar quadros de
  vídeo num canvas 2D (por `<video>`, `ImageBitmap` ou `VideoFrame`, com ou sem `willReadFrequently`) enche um cache do
  Chromium até ~470 MB. Ler o `VideoFrame` com `copyTo` não enche.
- **Não rode teste direto com `| head`:** o `head` fecha a saída, o teste morre antes de encerrar o servidor dele e o
  órfão fica com a porta (inclusive a de voz padrão, 40000): o próximo teste falha "sem motivo" (ex.: `ui-test` "modo de
  voz: SFU"). Use `grep` sem `head`, ou o `run-tests.mjs`.
- **A CSP do servidor também vale nos testes:** `addScriptTag({ content })` não roda. Use `page.setBypassCSP(true)` na
  página do teste, sem desligar a CSP do servidor.
- **O microfone falso do Chromium manda de ~30 a ~6.000 bytes/s** (bipe + porta por voz + DTX). Teste de "ouve a voz"
  compara enviado × recebido na mesma janela, não um número fixo.
- **`track()` descarta evento com a janela oculta** sem `{ bg: true }`: evento de chamada ou transmissão precisa dele.
- **Medir abertura pelo tempo até "pronto" engana** para efeitos de ~40 ms: a mesma versão varia 1,2–1,4 s entre
  rodadas. Use o profiler (tempo próprio por arquivo/linha, `positionTicks`) ou alterne na mesma sessão.
- **A 1ª criação de qualquer `Intl`** custa ~40 ms a 4x (ICU): adiar um não ganha nada se outro roda na abertura.
- **CPU entre sessões varia muito** (o mesmo código: 8–13% numa chamada): compare alternando os estados na mesma
  chamada (`perf-call-states` com estados próprios).
- **`producer.pause()` do mediasoup-client desliga a trilha** (`disableTrackOnPause`): vira quadro preto e apaga a
  prévia. Para parar o envio sem mexer na trilha: `rtpSender.replaceTrack(null)`.
- **O palco cria o buffer do clipe no 1º desenho**: o que fica pronto depois (encaixe no enviador) precisa redesenhar.
- **Renderizar o `AudioContext` sem dispositivo** (`setSinkId({ type: 'none' })`) custa o mesmo. Já foi testado.
- **Teste offline (`OfflineAudioContext`) não serve** para mudo/desmudo (desconectar e reconectar a fonte): use tempo real.
- **Servidor de teste órfão:** teste que cai pode deixar `node server/index.js` vivo na porta fixa, e o próximo falha
  sem motivo aparente. Pelo `run-tests.mjs` isso não acontece mais (`EXIT_WITH_PARENT=1` → `server/parentwatch.js`: o
  servidor se encerra quando o teste morre). Rodando um teste ou o `perf-audit` direto, ainda pode. Confira com `pgrep -f "node server/index.js"` e `/proc/<pid>/environ` (o `pkill -f` pelo nome da
  pasta não acha: ela está no ambiente, não na linha de comando).
- **A CSP do servidor bloqueia `new Function`** em experimentos na página: suba o servidor com `CSP=off`.
- **Processo Node que mantém um servidor filho** não termina sozinho e perde a saída se for morto pelo `timeout`: use
  `process.exit` no fim.
- Testes instáveis: corrigidos `reconnect-storm-test` (limite na cauda do sorteio), `voice-recovery-test` (bytes fixos de
  voz), `callinvite-test` (servidor órfão), além dos de antes (`call-restart`, `black-capture`, `voice-network`, `ux`,
  `freeze-report`). `watch-test` e `voice-network-test` não falharam aqui em 3 rodadas; o `run-tests` agora imprime por que
  a 1ª tentativa falhou (e põe no resumo do GitHub), então o próximo "instável" já vem com o motivo.
- **Bateria completa nesta máquina (nov/2026, depois desta passagem): 131 de 134.** Os 3 que falham falham igual no
  código de antes (`c6034af`, conferido numa worktree): `community-test` e a 2ª tentativa do `focus-fly-test` (o alerta
  "Disco quase cheio" da máquina de nuvem vira notificação no meio do teste), 1ª tentativa do `focus-fly-test` ("Até eu
  desligar" já ligado) e `screen-release-test` ("voltar ao Descobrir mostra as seções"). No CI do GitHub passam. Testes que já falhavam neste ambiente:
  [AUDITORIA-RECURSOS.md](AUDITORIA-RECURSOS.md#testes-que-já-falham-no-código-original-neste-ambiente).

- **Simular queda de rede na página** mandando a reconexão para outra porta (`127.0.0.1:9`) não serve: a CSP bloqueia e
  a tentativa bloqueada nunca dispara `close`, então o app parece não reconectar. Use um caminho que o servidor derruba
  (`/gateway-sem-rede`).
- **Comparar duas versões sempre na mesma ordem engana:** nos 3 primeiros pares o 2º saía pior em abertura e em quem
  transmite. Inverta a ordem em metade dos pares; para quem transmite use o `perf-streamer` (janela de 15 s), não o
  `perf-audit` (5 s).
- **`muteSpam/wsOutTotal` do `perf-stress` é o total desde a abertura da página**, não só do teste de mudo: o limite
  de 120 do orçamento nunca bateu.
- **`joinLeave15` mede o limite contra abuso**, não o tempo de entrar (40–80 ms): o teste entra mais de 1 vez/s.

## Roadmap

### 1. Validar e fechar pendências (primeiro)
1. **Release no Windows 10 e 11**: troca WGC/DXGI, Alt+Tab com jogo em "janela sem bordas", atualização ao reabrir
   e instalador menor. Peça ao dono o `medir-resenha.ps1` antes e depois (transmitindo 5 min; mutado em chamada).
2. **Causa das quedas do WebSocket a cada ~5 min** (Windows 10, transmitindo). Já são inofensivas, mas o log do
   servidor agora tem `[voz] conexão de quem está em chamada caiu: código …; aberta havia N s`, e o diagnóstico da
   captura mostra o motivo do lado do app. Se "aberta havia" for sempre ~300 s, é proxy, túnel ou VPN com vida máxima
   de conexão: o ajuste é lá, não no app. Pergunte se o servidor usa VPN (Tailscale, ZeroTier, Radmin) ou túnel.
3. ~~Permissão "Criar convite"~~ **feito** (`61d785a`, decisão do dono: opção por servidor). "Membros sem cargo podem
   convidar" (`guilds.invite_all`, ligada por padrão = como antes); desligada, só o cargo com "Criar convite", o dono
   e os administradores, no link e no convite para a chamada. Teste `invite-perm-test`.
4. ~~Testes da minificação~~ **feito**: os 13 passam com a minificação ligada (o `ux-test` falhava pela CSP, item 7).
5. ~~Primeira release com os `.exe` compilados~~ **conferida**: v1.0.54 (CI Windows, "Compilar os programas nativos"
   ok). Setup 122,69 → 113,39 MB e Portátil 111,31 → 103,11 MB em relação à v1.0.53 (tamanho real dos arquivos).
6. ~~Juntar a cópia local do dono~~ (música): **deixado de lado a pedido do dono.** A junção ficou guardada na branch
   local `musica-junta` (`78daba6`, não enviada) caso seja útil depois.
7. ~~Consertar os testes instáveis~~ **feito**: `ux-test` e `freeze-report-test` (a CSP bloqueava o `<script>` inline que
   eles injetam; o CI da `main` ficava vermelho por isso), `call-restart-test` (compara enviado × recebido em vez de um
   número fixo de bytes), `voice-network-test` (envio atrasado depois de fechar o socket) e `black-capture-test`
   (servidor órfão). 2ª passagem (nov/2026): `reconnect-storm-test`, `voice-recovery-test`, `callinvite-test` e servidor
   de teste que se encerra sozinho (ver "Lições"). Sem instável reproduzível aqui; o log do CI mostra o motivo do próximo.
8. ~~Acabamento visual: o que o crítico ainda apontava~~ **feito na 3ª passagem** ([Acabamento e pendências](#acabamento-e-pendências-nov2026-3ª-passagem)); o que sobrou está lá.
   Histórico (2026-11-20-1, 1ª passagem com crítico cego, `scripts/critico-capturas.mjs`, 5 rodadas): feito o que segue em
   `public/changelog.js` (2026-11-20-1). O que o último crítico ainda aponta como grave, para uma próxima passagem:
   - **entrar na chamada:** a grade se reorganiza 3 vezes em ~1,5 s (2×2 → 2+2+1 → 2×3, os quadros trocam de lugar) e os
     quadros de vídeo/transmissão ficam pretos ~0,5 s até o 1º quadro chegar (sem avatar nem "conectando");
   - **abrir o app:** carrega em pedaços (mensagens sem avatar, imagem vazia, depois tudo de uma vez) e o esqueleto ainda
     não bate 100% com a tela final;
   - médios: painel de perfil da DM nasce vazio e cresce; seção "Administração" das configurações entra depois; aba do
     canal aberto com selo de não lido (headless: a janela não tem foco); setas de cargo desativadas pouco visíveis.
   Rejeitado de propósito: fade entre telas (troca de canal e configurações agora são na hora; qualquer fade entre duas
   telas de texto mistura os textos ou pisca a tela vazia).

### 2. Curto prazo (pequeno e seguro)
- ~~Contar reconexões de mídia nas estatísticas~~ **feito** (`f3902a1`): quadro "Mídia da chamada" no painel; conta
  também com o app minimizado.
- ~~Modo reserva do Windows 10~~ **feito** (`cccf096`): `lc-audio` ganhou o vigia `over` (mesma regra do `covered`) e o
  vídeo fica sem trilha no envio enquanto o jogo está fora do monitor (quem assiste fica com a última imagem e o aviso
  "O jogo não está na tela"). Teste `screen-over-test`. **Não executado no Windows** (precisa de nova versão do app).
- ~~Atualização ao iniciar com o Windows~~ **feito** (`91b0a78`): a reabertura até 5 min depois de instalar numa
  abertura escondida continua escondida, sem a janelinha. **Não executado no Windows.**
- ~~Animações que restam~~ **feito** (`b43f82c`): `skShine` e `uoSlide` por `transform` (`perf-anim.mjs`: esqueletos
  5,79% → 0,10% da thread principal; barra 5,04% → 0,09%). `ns-shimmer` fica: é fundo recortado no texto
  (`background-clip: text`), que não vai para o compositor sem mudar o visual; já só anima com o mouse em cima.
- **GPU e VRAM no Windows** com o `medir-resenha.ps1`: depende do dono.

### 3. Médio prazo (medir antes e depois; risco médio)
- ~~Pausar o GTCRN em silêncio longo~~ **feito como opção experimental desligada** (`45313f3`, 26/11): 2 s de porta
  fechada tiram o GTCRN da cadeia; a fala ou desmutar religa. Medido: thread de áudio 10,08% → 8,31%. **Falta o teste
  de escuta do dono** para decidir se vira padrão.
- ~~Carregar sob demanda~~ **medido, não aplicado** (`perf-open.mjs`, CPU 4x mais lenta: pronto em ~1,2–1,4 s). O JS
  executa pouco na abertura; o maior item ("topo" do `util.js`, ~50 ms a 4x) é a 1ª inicialização do ICU, que qualquer
  `Intl` paga (adiar o `RelativeTimeFormat` não mudou nada: desfeito). CSS: teto de −15% sem os 6 arquivos pouco usados
  (estilo 143 → 44 ms), mas a abertura usa um pedaço de cada; sem só os 2 com 0% de uso (`watch.css`, `extra.css`):
  −10 ms de estilo a 4x, dentro do ruído. Dividir por tela só com teste visual de todas as telas.
- ~~"Quem fala" pelo nível dos pacotes~~ **feito** (`b7eec79`): sem Analyser por pessoa no AudioContext; −1,4 ponto
  (Padrão) e −0,7 (RNNoise) por pessoa remota, alternando na mesma chamada. Teste `speaking-ssrc-test`.
  Microfone sem Web Audio no modo "Padrão": **medido, não aplicado**. Com o "quem fala" dos outros já fora do
  AudioContext, o teto (microfone cru direto no envio e o contexto suspenso) é 8,6% → 8,0% (3 x 20 s alternando na
  mesma chamada; numa rodada o direto ficou acima), e com o `getStats` a cada 100 ms para o "falando" próprio, 8,0%:
  dentro do ruído, sem compensar mexer no volume de entrada, teste de microfone e efeitos de voz.
- ~~Buffer de clipe da própria transmissão~~ **feito** (`2c676a7`): pelo Chromium, os quadros saem do enviador para o
  buffer (`perf-clip-own.mjs`: custo dos clipes em 1080p30 +14,9 → +0,5 ponto; 720p30 +10,1 → +4,6). Pelo programa
  nativo já era o buffer nativo. Teste `clip-own-tap-test`.
- ~~`dxcompiler.dll`~~ **removido do instalador** (`6a53c0d`, decisão do dono) com o WebGPU desligado. **Conferir no
  Windows** na próxima versão.

### 4. Grandes atualizações
- ~~Atualização por diferença~~ **feita, desligada no servidor até o teste no Windows** (`edeec82`, 26/11). Nada da
  instalação é trocado: o `app.asar` novo (assinado com o Electron e a impressão dos nativos) fica na pasta de dados e o
  `boot.js` abre por ele; versão que não abre em 2 tentativas volta ao embutido e vai pelo instalador completo. Ligar:
  `DESKTOP_ASAR=1` ou `desktop-asar.txt` com `1`. Roteiro em "Situação em 26/11".
- ~~Telemetria de desempenho real~~ **feito** (`e45e515`): quadro "Consumo real do app desktop" (metade e 90% por modo).
- ~~Teste automático no Windows~~ **preparado** (`a5b4714`, `windows-testes.yml`): roda no GitHub depois do push; o
  primeiro resultado precisa ser conferido. Não cobre captura de verdade nem GPU (a máquina do GitHub não tem).

### O que depende do dono (resumo)
1. Windows 10 e 11 com a próxima versão do app: transmitir 5 min e ficar mutado em chamada com o `medir-resenha.ps1`
   (antes e depois); Alt+Tab com jogo em "janela sem bordas" (DXGI) e em tela cheia no Windows 10 (modo reserva: quem
   assiste deve ver a última imagem e o aviso "O jogo não está na tela"); iniciar com o Windows com uma versão baixada
   (deve continuar escondido); GPU e VRAM.
2. Quedas a cada ~5 min: as linhas `[voz] conexão de quem está em chamada caiu` do log e se há VPN/túnel/proxy.
5. Teste de escuta da pausa do GTCRN (já implementada, desligada); teste no Windows da atualização por diferença (já
   implementada, desligada no servidor) e do instalador sem `dxcompiler.dll` (ver "Situação em 26/11").
6. Push (5+ commits locais) e conferir o primeiro resultado do `windows-testes.yml`.
8. Acabamento e pendências (nov/2026, 3ª passagem): os 6 itens de [O que testar no Windows](#o-que-testar-no-windows-dono).
7. Chamada e transmissão (nov/2026, 2ª passagem): o teste de queda de verdade, em
   [O que medir no Windows](#o-que-medir-no-windows-dono). O limite de entradas por segundo foi decidido em 26/11 (rajada
   de 10, depois 2 por segundo).

## Referências

- Pedido e métricas da auditoria: [AUDITORIA-RECURSOS.md](AUDITORIA-RECURSOS.md)
- Captura WGC/DXGI: [CAPTURA-WGC-DXGI.md](CAPTURA-WGC-DXGI.md) · porta por voz: [PORTA-POR-VOZ.md](PORTA-POR-VOZ.md)
- Problemas à espera de dados: [PROXIMAS-CORRECOES.md](PROXIMAS-CORRECOES.md)
