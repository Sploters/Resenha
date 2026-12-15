# Atualizações (servidor, interface e app desktop), versões na call e relatórios de problema

## Atualizar o servidor sem derrubar ninguém
Modelo do Discord: nenhuma atualização exige que as pessoas saiam da chamada, e a interface de quem não recarrega a página
também chega. A voz roda num processo próprio, e o deploy (`deploy/servidor.sh`) escolhe o menor reinício possível.

### Voz num processo próprio (`server/voz.js`)
O container (e o `deploy/resenha.service`) roda `node server/voz.js`: o **processo da voz** sobe o SFU (mediasoup: salas,
transportes, as portas 40000 e 40001-40010) e roda o **app** (`server/index.js`: site, gateway, banco) como processo filho.
Os dois conversam por IPC: o app usa `server/sfuapi.js`, que no modo separado é `server/sfuproxy.js` (cada operação do SFU
vira um pedido; as consultas síncronas leem o estado que a voz manda a cada 2 s).
- **Reiniciar o app não derruba ninguém.** A voz, a câmera e a transmissão vão do app de cada pessoa direto às portas do
  SFU, que continuam abertas. O app manda à voz um retrato do estado das salas (mudo, tela, cargos…) a cada 3 s e ao
  encerrar; o app novo pega dali quem está em cada sala (`restoreVoice`), segura o lugar de cada um por
  `VOICE_RESTORE_GRACE_MS` (60 s) e cada app retoma a própria sessão (`VOICE_RESUME`). Para os outros, ninguém saiu.
  Medido com Docker de verdade, duas pessoas conversando: maior intervalo sem áudio de ~0,4 s durante o reinício.
- **Bot de música e "assistir junto" continuam (o deploy não espera por eles).** Vivem no app: no encerramento vão para
  `DATA_DIR/sessoes-retomar.json` (`saveAll` em `server/music.js` e `server/watch.js`) e o app novo continua do mesmo
  ponto (`resumeAll`, só com o arquivo recente, < 2 min, e a sala com gente). O bot não sai da sala e o envio RTP dele fica
  aberto no processo da voz: o app novo volta a mandar da mesma porta para o mesmo produtor (quem ouve não renegocia nada)
  e o ffmpeg recomeça da posição em que a faixa estava (fila, histórico e modos iguais). No "assistir junto" a reprodução
  está na hora do servidor, então o vídeo segue no ponto certo; cada um volta para a mesma sessão pelo `VOICE_RESUME`.
- **O que vive no app e acaba no reinício:** controle remoto, quadro/destaque da sala e a lista de quem assiste cada
  transmissão (refeita conforme as pessoas voltam).
- **Sinais para o processo da voz:** `SIGUSR2` reinicia só o app (com o código que estiver no disco); `SIGHUP` troca só a
  interface; `SIGTERM` encerra tudo. Se o app cair sozinho, volta em 1 s, 2 s, 5 s… e as chamadas continuam.
  No systemd: `systemctl kill --kill-whom=main -s USR2 resenha` (sem `--kill-whom=main` o sinal vai também para o app e
  os processos do mediasoup).
- **Proteção:** quem está numa sala da voz e não aparece no retrato do app há mais de 3 min sai de lá (ninguém fica
  "fantasma" ocupando a sala).
- `node server/index.js` sozinho continua funcionando com o SFU no mesmo processo (desenvolvimento e quase todos os
  testes). Teste do modo separado: `node scripts/voz-processo-test.mjs` (reinício pelo deploy e `kill -9` do app no meio da
  chamada) e `node scripts/deploy-chamada-test.mjs` (só Linux: transmissão de tela com som, câmera e bot de música abertos;
  mede o maior intervalo sem som e de imagem parada na versão nova da interface e no reinício do app, e confere que a
  música continua a mesma faixa do mesmo ponto).

### Voz e app em containers separados (servidor com Docker)
No servidor, cada um tem o próprio container e a própria imagem:
- **`resenha-voz`** (`Dockerfile.voz`, dependências só em `voz/package.json`: mediasoup e ws, nas versões da raiz, conferidas
  por `scripts/voz-imagem-unit-test.mjs`): `node server/voz.js` com `VOZ_SOCK=/data/voz/voz.sock`. Não abre o app; espera
  a conexão dele no socket. Tem as portas da mídia (40000, 40001-40010, 40030, 40050).
- **`resenha`** (`Dockerfile`): `node server/index.js` com `LC_VOZ_SOCK=/data/voz/voz.sock`. Fala com a voz pelo socket
  (`server/vozcanal.js`, as mesmas mensagens do IPC do fork, em JSON por linha) e manda o RTP do bot de música e o túnel
  da voz para `resenha-voz` pela rede interna `resenha-int` (`VOZ_HOST`, `RTC_PLAIN_IP=0.0.0.0` na voz).
- Trocar o container do app (código, dependências, `Dockerfile`) não toca nas chamadas: o app novo conecta, pega o estado
  das salas e cada página retoma a sessão, como no reinício do app.
- Se a voz cair ou for trocada, o app **não** cai: tenta de novo e, ao achar uma voz nova (outro `boot`, salas vazias),
  manda `SFU_RESET` a quem estava nas salas. Cada página refaz só a mídia (`SFU_REJOIN`) sem sair da sala: microfone,
  câmera e transmissão voltam sozinhos; o bot de música entra de novo. Medido no teste: ~1–1,7 s sem som/imagem.
- **Troca azul-verde da voz** (monta a nova antes de desmontar a velha): o deploy sobe a outra cor ao lado
  (`resenha-voz` = a, `voz.sock`, portas de sempre; `resenha-voz-b` = b, `voz-b.sock`, portas **+100**: 40100,
  40101-40110, 40130, 40150) e escreve o nome do socket dela em `/data/voz/atual`. O app (`server/sfuproxy.js`, lê o
  arquivo a cada 1 s) liga na nova e passa cada sala para ela (`migrateRoom` em `server/index.js`): cada página abre a
  mídia na nova (`SFU_MIGRATE`), manda microfone, câmera e tela para as duas e troca cada som e imagem só quando o da
  nova já está chegando (o vídeo entra no mesmo `<video>`, que fica no último quadro: nunca preto). Com tudo trocado,
  avisa (`SFU_MIGRATED`); com a sala inteira na nova (ou 20 s, `VOZ_TROCA_MS`), o app solta a velha
  (`SFU_MIGRATE_DONE`; quem não conseguiu refaz a mídia com `SFU_RESET`). O bot de música toca nas duas durante a
  troca; a transmissão pelo app do PC (#312) abre a sessão nova antes de fechar a velha. O app grava
  `/data/voz/estado.json` (salas por voz); o deploy tira a velha quando ela esvazia (até 90 s, `VOZ_TROCA_MAX`).
  Medido no teste: corte de som ~0,2 s, imagem parada na tela ~0,4 s, ninguém sai da sala.
- Porta IPv6 da cor b: 40130 UDP precisa da mesma regra no roteador que a 40030 (sem ela, quem usa só IPv6 cai no
  caminho de reserva durante a cor b).
- Teste: `node scripts/voz-container-test.mjs` (voz e app como processos separados ligados pelo socket; troca do app,
  troca azul-verde e queda da voz com transmissão com som, câmera, dois espectadores e música abertas; mede o som, a
  imagem parada no palco de quem assiste e falha se a transmissão some ou fica preta).
- `node server/voz.js` sem `VOZ_SOCK` continua como antes (abre o app como filho): é o que o `deploy/resenha.service`
  (sem Docker) usa.

### Os níveis do deploy
O deploy compara o hash do que mudou com o que está no ar (`~/.resenha-deploy/rodando-voz`, `rodando-imagem` e `rodando-app`):

| Mudou | O que acontece | Espera por |
|---|---|---|
| só `public/` | copia para dentro do container do app e manda `SIGHUP`; nada reinicia | nada |
| `server/` | copia para dentro do container do app e o reinicia (~2 s); chamadas, transmissões, bot de música e "assistir junto" continuam | nada |
| `Dockerfile`, `package*.json`, túnel, domínio, chaves | troca só o container do app (~3 s), igual à linha de cima para quem está em chamada | nada |
| arquivos do `Dockerfile.voz`, `voz/package*.json` ou `~/resenha-voz.env` | troca azul-verde da voz: a nova sobe ao lado e as salas passam para ela sem cair (som ~0,2 s, imagem parada ~0,4 s); o app é atualizado antes | nada, depois que a primeira troca azul-verde deu certo neste servidor (`~/.resenha-deploy/azulverde-ok`); antes disso, **qualquer pessoa em chamada** (inclusive transmissão aberta) ou `sessoes` |

Enquanto a troca da voz espera, o resto (app, imagem do app, interface) entra na hora.

Com espera, ela fica em segundo plano no servidor (`~/.resenha-deploy/espera.log`; um deploy novo substitui a anterior)
e aplica quando liberar. Regra do dono: a troca da voz só deixa de esperar quando a azul-verde já deu certo uma vez
neste servidor (a velha esvaziou sozinha: `azulverde-ok`); até lá espera não haver ninguém em chamada, sem exceção.
`FORCAR=1` troca o container na hora (regra do dono: não usar; a troca espera no servidor). **A primeira vez com este deploy
sempre troca o container.**

Chamada **ativa** (`callActive` em `server/index.js`): 2+ pessoas e (alguém falou nos últimos 15 min, `CALL_ACTIVE_MS`,
medido no SFU pelo `AudioLevelObserver`; alguém entrou há menos que isso; ou alguém transmite a tela). Pessoa sozinha ou
gente dormindo em silêncio não conta. Sem SFU (voz P2P), 2+ pessoas contam como ativa. `em-chamada.json` traz `ativas`,
`emAtivas` e `sessoes`.

### A interface nova chega a todo mundo
O servidor (`server/static.js` `reload`) recalcula a versão, minifica de novo e avisa as páginas abertas (`UI_VERSION`;
a versão também vai no `READY` e na `<meta name="lc-ui">`). A versão anterior continua servida em memória
(`?v=<anterior>`), para uma página velha que abre uma tela sob demanda não misturar módulos novos e velhos.
A página recarrega quando não atrapalha (`public/uiupdate.js`):
- fora de chamada: com a janela escondida/minimizada ou 10 min sem mexer;
- em chamada: **nunca sozinha** (nem chamada parada, nem de madrugada); espera a pessoa sair da chamada (aí vale a linha de cima);
- com a pessoa usando: cartão "Versão nova do Resenha" com "Recarregar agora" e "Depois". Em chamada, recarregar pelo
  cartão volta sozinho para a chamada, com o mesmo mudo/ensurdecido (fecha com o código 4002: o servidor avisa a saída
  com `reason: 'reload'` e os outros não ouvem o som de sair e entrar). Rascunhos ficam guardados.
- App do PC: a versão nova baixa em segundo plano e só entra ao fechar o app (ou na próxima abertura) ou pelo
  "Reiniciar agora"; nunca reinicia sozinho no meio de uma chamada.
Teste: `node scripts/uiupdate-test.mjs`.

## App desktop: atualizações (repositório pode ser privado)
- A cada mudança em `desktop/` (ou em `native/lc-input`, `native/lc-stream`, `native/lc-audio`) na `main`, o GitHub
  Actions (`.github/workflows/desktop-release.yml`) compila os programas nativos, monta o instalador
  e publica a release (número da versão escolhido sozinho).
- O servidor consulta a release com uma chave **somente leitura** e entrega aos apps (`/api/desktop/update`,
  `/desktop/download/<instalador>`). Chave: arquivo `github-token.txt` na pasta de dados (Umbrel: `~/resenha-data`)
  ou a variável `GITHUB_TOKEN`. Sem chave, só funciona com o repositório público.
- Apps a partir da 1.0.23 perguntam ao servidor; versões anteriores perguntam direto ao GitHub (só com repositório público).

## App desktop: segurança das atualizações
- **Assinatura:** o GitHub Actions assina cada instalador (Ed25519) com a chave privada guardada no segredo
  `DESKTOP_UPDATE_KEY` do repositório e publica `Resenha-Setup-X.exe.sig` junto. O app só instala se a assinatura conferir
  com a chave pública embutida (`desktop/updatekey.js`): nome, versão, tamanho e SHA-256 do arquivo baixado. Servidor
  invadido, release adulterada ou alguém no meio da rede não conseguem fazer o app rodar outra coisa (nem um instalador
  antigo apresentado como novo: a versão faz parte do que é assinado). Sem o segredo, a release não é publicada.
- **Só HTTPS:** consulta e download da atualização recusam `http://` (inclusive redirecionamento). Num servidor `http://`
  o app procura direto no GitHub.
- **Certificado do servidor:** certificado válido (Let's Encrypt etc.) passa normalmente. Autoassinado só passa se for o
  mesmo visto quando a pessoa confirmou o servidor na tela de conexão (impressão digital SHA-256 em `config.json`,
  `certPins`). Instalações antigas guardam o da primeira conexão. Se mudar, a página não carrega e a tela de conexão avisa;
  confirmar o endereço de novo (dois cliques) aceita o novo e o app reabre.
- **Download limitado e sem sobras:** o nome tem de ser exatamente `Resenha-Setup-<versão>.exe` (sem caminho); o tamanho
  assinado é o limite do download (servidor mandando mais: corta na hora) e há tempo total de 30 min além do de conexão
  parada. Baixa para `.part`, que é apagado em qualquer falha, e só renomeia depois de conferir a assinatura.
- **O arquivo que roda é o conferido (TOCTOU):** logo antes de abrir o instalador o app calcula o SHA-256 de novo; se o
  arquivo da pasta temporária mudou desde o download, não roda e descarta a anotação (`cfg.readyUpdate`, que também só
  aceita o arquivo com o nome assinado). Instalador que não abre nunca deixa o app fechado: "Reiniciar agora" reabre a
  versão atual.
- O `.sig` de uma release do GitHub responde com redirecionamento: a consulta segue até 5 (todos HTTPS). O servidor
  (`server/desktopupdate.js`) também só guarda o instalador do GitHub com o tamanho da release (cortado: apaga e tenta de
  novo), com limite de 512 MB e 20 min.
- Chaves: `node scripts/update-sign.mjs keygen` gera um par; `verify <instalador>` confere um arquivo.
  Teste: `UPDATE_KEY_FILE=<chave privada> node scripts/update-security-test.mjs` (Electron de verdade).

## Versões na call
- Cada app desktop informa a versão ao conectar. Na sala de voz, quem está com o app desatualizado ganha um selinho
  amarelo com a versão (lista da sala e quadro da call), e quem está na sala recebe um aviso.
- **Versão mínima (opcional):** arquivo `desktop-min-version.txt` na pasta de dados (ex.: `1.0.23`) ou a variável
  `DESKTOP_MIN_VERSION`. Apps abaixo dela não entram nas calls e veem "Atualize o app para entrar na call", com o botão
  de atualizar. O chat continua funcionando. Quem usa pelo navegador não é afetado. Vale na hora (sem reiniciar).

## Relatório de problema
- Configurações → **Relatar um problema**: descrição + diagnóstico (versões, placa de vídeo, log do app desktop, estado
  da call, erros recentes da página; sem senha, token ou mensagens). Dá para ver tudo antes de enviar ou salvar em arquivo.
- Vai por **DM ao administrador da instalação**, com o `.json` anexado, e uma cópia fica em `<dados>/reports`.
  Administrador: variável `LC_ADMIN` (nome de usuário); sem ela, a conta mais antiga.
- Teste: `node scripts/appver-test.mjs`.

## Log do servidor e diagnóstico do administrador
- `server/log.js`: `log('componente').info/warn/error(msg, campos)`. Sai no terminal como sempre (`  [componente] msg
  campo=valor`) ou, com `LOG_FORMAT=json`, uma linha JSON por evento; `LOG_LEVEL` (debug/info/warn/error). Senha, token,
  cookie, Authorization, chave e assinatura são escondidos (pelo nome do campo e no texto: `Bearer …`, JWT, `?token=`,
  chave do GitHub). Os últimos 500 eventos ficam em memória, junto com o `console.*` do servidor inteiro.
- Saúde do servidor → **Baixar diagnóstico** (só o administrador; `GET /api/health/diag`): `.json` com versões
  (servidor, interface, Node, mediasoup), tempo no ar, saúde de agora e das últimas horas, workers e eventos do SFU,
  alertas, erros, o log recente, os NOMES das variáveis de configuração definidas (nunca o valor) e o relatório da página.
  Segredos escondidos e o fim dos IPs trocado por `x`: dá para mandar a quem vai investigar.
- Teste: `node scripts/log-diag-test.mjs`.
