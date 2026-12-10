# Configuração (variáveis de ambiente)

Tudo é opcional: sem nada, o servidor sobe com os padrões. No Docker, passe com `-e NOME=valor`; com Node, antes do
`npm start`. Como instalar: [INSTALACAO.md](INSTALACAO.md).

## Básico
| Variável | O que faz |
|---|---|
| `PORT`, `HTTPS_PORT`, `HOST` | Portas HTTP (3000) e HTTPS (3443) e endereço onde escutar (padrão `0.0.0.0`). |
| `DATA_DIR` | Pasta de dados (padrão `./data`; no Docker `/data`). O que tem nela: [INSTALACAO.md](INSTALACAO.md#dados-e-cópia-de-segurança). |
| `MAX_UPLOAD_MB` | Limite por arquivo (padrão 500). Vídeo maior é comprimido no aparelho antes de subir. |
| `OPEN_REGISTRATION=0` | Fecha o cadastro de contas novas (acima da escolha do painel). Sem ela, o administrador escolhe em Configurações → Administração → Convites de cadastro: aberto, só com código de convite ou fechado. |
| `HTTPS=0` | Desliga o HTTPS. |
| `TLS_KEY` / `TLS_CERT` | Certificado próprio (sem eles, o servidor gera um autoassinado na pasta de dados). |
| `TLS_SAN=IP:<ip-vpn>` | Acrescenta o IP da VPN ao certificado gerado (vários separados por vírgula). |
| `TURN_URL` / `TURN_SECRET` | Servidor TURN para a voz de quem está fora da VPN (CGNAT): ver [TURN.md](TURN.md). `TURN_URL` aceita vários, separados por vírgula; `TURN_SECRET` é o `static-auth-secret` do coturn (credencial temporária por pessoa). `TURN_USER` / `TURN_PASS`: usuário e senha fixos, para TURN sem segredo. |
| `CF_TURN_KEY_ID` / `CF_TURN_API_TOKEN` | TURN da Cloudflare (Realtime → TURN): o servidor pede credenciais temporárias à API (`CF_TURN_TTL_H`, padrão 48 h) e entrega no READY; a chave fica só no servidor. No Umbrel: em `~/resenha-voz.env`. |
| `CSP` | Content-Security-Policy da página (`server/security.js`), a defesa de reserva contra XSS: ligada por padrão; `CSP=report` só avisa no console do navegador (não bloqueia); `CSP=off` desliga. |
| `CSP_EXTRA` | Origens a mais (`"http://host:porta ..."`, separadas por espaço) somadas a script, imagem, mídia, conexão e iframe da CSP (os testes usam para os servidores falsos locais). |

## Contas e sessões
`server/accounts.js`: o banco guarda só o hash (SHA-256) dos tokens de login (bancos antigos são convertidos na primeira
abertura, sem deslogar ninguém). Sessão sem uso há `SESSION_IDLE_DAYS` dias (padrão 30) ou criada há mais de
`SESSION_MAX_DAYS` (padrão 180) expira. Trocar a senha encerra as outras sessões, inclusive as conexões abertas. Login:
5 senhas erradas numa conta → espera que dobra a cada erro (30 s até 15 min); 30 erradas do mesmo IP em 15 min → 15 min
sem tentar. No aparelho em que a pessoa já entrou (código do aparelho guardado no navegador), as erradas contam só para
ele: erros de outras pessoas, de muitos IPs ou pela VPN, não travam o dono ali. Trocar a senha (pela conta, pelo
administrador ou com `scripts/reset-password.mjs`) apaga os códigos de aparelho da conta: quem guardou um com a senha
antiga não ganha tentativas a mais contra a nova, e cada aparelho recebe um código novo no próximo login. Senha nova (cadastro e troca): 8 a 256 caracteres, diferente do nome de usuário e fora da lista das mais
usadas; senhas antigas continuam valendo. Teste: `node scripts/account-security-test.mjs`.

## Voz (SFU)
| Variável | O que faz |
|---|---|
| `RTC_PORT` | Porta da voz (padrão 40000, UDP+TCP — libere no firewall). |
| `RTC_IPS` | IPs onde escutar; padrão: todos os IPv4 das interfaces, então suba a VPN **antes** do servidor. |
| `RTC_ANNOUNCED_IP` | Em Docker: o IP da VPN do host. |
| `RTC_IP6_PORT` | Porta da voz por IPv6 público (padrão 40030, UDP+TCP; workers extras +1, +2…). Para quem está fora da VPN quando a internet do servidor tem CGNAT no IPv4. |
| `RTC_ANNOUNCED_IP6` / `RTC_IP6_FILE` | IPv6 público anunciado: fixo, ou lido do arquivo (padrão `<DATA_DIR>/ipv6`, que o container `resenha-ipv6` mantém atualizado; ver `server/ipv6watch.js`). Sem os dois, nada de IPv6. |
| `RTC=0` | Desliga o SFU e volta à malha P2P (boa até ~6-8 pessoas por sala). |
| `RTC_NATIVE_PORTS` | Padrão `40001-40010` (UDP): transmissão a 60 e 120 FPS pela placa de vídeo no app desktop no Windows 11 (escolha 60 ou 120 fps em "Transmitir tela"; sem as portas o app volta sozinho ao modo normal; ver [TRANSMISSAO-120FPS.md](TRANSMISSAO-120FPS.md)). |
| `SFU_WORKERS` | Quantos workers do mediasoup (cada um é um processo, 1 núcleo; cada sala fica inteira num worker). Número ou `auto` (núcleos, até 4); padrão 1. |
| `RTC_EXTRA_PORT` | Porta do primeiro worker extra (padrão 40011, depois 40012…); precisa estar aberta como a 40000. |

## Limites de conta e de servidor
Padrões nos números do Discord (`server/limits.js`; a lista completa em [RECURSOS.md](RECURSOS.md)). Cada um muda por
variável: `LIMIT_GUILDS` (100), `LIMIT_FRIENDS` (1.000), `LIMIT_PENDING_OUT` (1.000), `LIMIT_BLOCKED` (5.000),
`LIMIT_ROLES` (250), `LIMIT_CHANNELS` (500), `LIMIT_CATEGORIES` (50), `LIMIT_PER_CATEGORY` (50), `LIMIT_INVITES` (999).

`AUDIT_DAYS`: quantos dias o registro de auditoria guarda (padrão 45). Teste: `node scripts/audit-retention-test.mjs`.

## Tradução
`LIBRETRANSLATE_URL` (+ `LIBRETRANSLATE_KEY`) usa uma instância LibreTranslate sua; sem ela, o servidor usa o endpoint
público não oficial do Google Tradutor (o texto traduzido sai do servidor). `TRANSLATE=0` desliga.

## Jogos e Steam
| Variável | O que faz |
|---|---|
| `STEAM_API_KEY` | Chave da Web API da Steam (só no servidor). Precisa dela para a biblioteca (jogos e horas) e as conquistas; o cartão de link da Steam funciona sem. No `deploy/umbrel.sh`, vai no arquivo `~/resenha-steam.env`. |
| `DEALS_MS` / `DEALS=0` | Intervalo da verificação de promoções da wishlist (padrão 3 h) / desliga (`checkDeals` em `server/games.js`). |
| `OPENCRITIC_KEY` | Chave da [API do OpenCritic](https://rapidapi.com/opencritic-opencritic-default/api/opencritic-api) (RapidAPI, só no servidor). Com ela o popup do jogo mostra a nota da crítica; sem ela o bloco simplesmente não aparece. No `deploy/umbrel.sh`, pode ir no mesmo `~/resenha-steam.env` (linha `OPENCRITIC_KEY=suachave`). |
| `OPENCRITIC_DAILY` | No máximo quantos pedidos por dia ao OpenCritic (padrão 100; o plano grátis é pequeno). Cada jogo fica guardado no banco por 14 dias (3 sem nota), então o mesmo jogo gasta 2 pedidos uma vez só. |
| `ACH_GAMES` | Quantos jogos mais recentes da biblioteca trazem conquistas (padrão 40). |
| `ACH_SYNC=0` | Desliga a sincronização de conquistas a cada 24 h. |
| `GUILD_GAMES_MIN` | Mínimo de pessoas (cada uma com 20 min ou mais com o jogo aberto em 30 dias) para um jogo aparecer em "Jogos da turma" e "Jogam aqui" (padrão 2). |
| `DISCORD_API` | Endereço da API do Discord usado por "Importar estrutura do Discord" (padrão `https://discord.com/api/v10`; os testes apontam para um Discord falso). O link de modelo é público: não precisa de bot nem de chave. |
| `DISCOVER_OFF=1` | Desliga a aba Descobrir (fontes em [DESCOBRIR.md](DESCOBRIR.md)). |

## Watch Together
`YOUTUBE_API_KEY` (opcional): busca pela YouTube Data API; sem ela usa o yt-dlp do bot de música. Detalhes em
[WATCH-TOGETHER.md](WATCH-TOGETHER.md).

## Bot de música
`MUSIC_BOTS` (padrão 4, um por sala), `MUSIC_IDLE_MIN` (minutos parado antes de sair; padrão 5), `MUSIC_ALLOW_ANY=1`
(libera qualquer site), `YTDLP_COOKIES=/data/cookies.txt` (se o YouTube pedir login), `YTDLP_REMOTE_EJS=0`,
`YTDLP_PATH`, `FFMPEG_PATH`. O que instalar: [INSTALACAO.md](INSTALACAO.md#bot-de-música).

## GIFs
Crie uma chave de API de desenvolvedor no site da **KLIPY** ou da **GIPHY** e coloque-a num arquivo na pasta de dados do
servidor: `~/resenha-data/klipy.key` (ou `giphy.key`), depois reinicie o container (`sh deploy/umbrel.sh`). Também vale a
variável `KLIPY_API_KEY` / `GIPHY_API_KEY`. Com as duas, cada pessoa escolhe a fonte (ver [RECURSOS.md](RECURSOS.md#gifs)).

## App desktop
| Variável | O que faz |
|---|---|
| `GITHUB_TOKEN` | Chave para o servidor consultar as releases (ou o arquivo `github-token.txt` na pasta de dados). Com o repositório público, é opcional e só aumenta o limite de pedidos ao GitHub; o mínimo é um token fine-grained "Public repositories (read-only)", sem nenhuma permissão. Repositório privado: só `Contents: Read-only` nele. Chave vencida ou revogada: o servidor segue sem chave. |
| `DESKTOP_MIN_VERSION` | Versão mínima do app para entrar nas calls (ou o arquivo `desktop-min-version.txt`). |
| `DESKTOP_ASAR=1` | Liga a atualização por diferença (só o `app.asar`, ~200 KB, em vez do instalador de ~113 MB) para os apps que têm o mesmo Electron e os mesmos programas nativos da versão nova (ou o arquivo `desktop-asar.txt` com `1`). Desligada por padrão até o teste no Windows (`desktop/overlay.js`). |
| `LC_ADMIN` | Nome de usuário do administrador da instalação, que recebe os relatórios de problema (sem ela, a conta mais antiga). |

Detalhes: [ATUALIZACOES-E-RELATORIOS.md](ATUALIZACOES-E-RELATORIOS.md).

## Saúde, alertas e estatísticas
Explicados em [ADMINISTRACAO.md](ADMINISTRACAO.md).
| Variável | O que faz |
|---|---|
| `ALERT_WEBHOOK` | Tópico do [ntfy](https://ntfy.sh) ou webhook de canal do Discord para os alertas chegarem no celular. |
| `NTFY_URL` | Servidor do [ntfy](https://ntfy.sh) usado para os avisos no celular das pessoas ("Bora?" e convites para a call). Padrão `https://ntfy.sh`; use o seu se tiver um ntfy próprio. |
| `PUBLIC_URL` | Endereço oficial do Resenha (ex.: `https://resenha.seudominio.com.br`). O `deploy/servidor.sh` já passa `https://<domínio>` quando há [link fixo](#link-fixo-túnel-nomeado-da-cloudflare) (lido de `~/resenha-tunnel/config.yml`; passar a ter o domínio troca o container). Também dá para definir em Configurações → Administração → Convites de cadastro → Endereço oficial (vale na hora e fica acima desta variável). Vai nos links que o app gera (convites, QR Code, clipes) e nos avisos do celular, e quem abre o servidor por outro endereço é convidado a ir para ele ([Endereço oficial](#endereço-oficial-e-endereços-antigos)). |
| `TUNNEL_PORT` | Porta interna só do Cloudflare Tunnel (o `deploy/servidor.sh` usa `3001`). O servidor passa a ouvir também nela. Só nas conexões que chegam por ela vale o IP de quem acessa mandado pelo Cloudflare (`CF-Connecting-IP`); o limite de senhas erradas passa a contar por pessoa. **Não publique essa porta** (sem `-p`) nem a deixe alcançável pela VPN: no Docker, ponha o `cloudflared` e o Resenha numa rede só deles e aponte o túnel para `http://resenha:3001`. O `deploy/servidor.sh` já faz isso: cria a rede `resenha-tunel` e passa para ela o túnel rápido (`cloudflared --url`) do contêiner `resenha-tunnel`, se ele existir. Túnel nomeado não é mexido: o deploy só avisa como ligá-lo à rede e para onde apontá-lo. O link fixo do `deploy/tunel-fixo.sh` já sobe assim ([Link fixo](#link-fixo-túnel-nomeado-da-cloudflare)). Sem túnel, nenhum é criado; `TUNEL=criar` cria e `TUNEL=0` não mexe em nada. Depois do deploy, confira com `deploy/conferir-tunel.sh`, rodado de um aparelho na VPN. |
| `TRUST_PROXY_FROM` | Endereço exato do Cloudflare Tunnel (`cloudflared`) visto pelo servidor, ou vários separados por vírgula. Exemplo: `127.0.0.1`, quando o `cloudflared` roda na mesma máquina, fora do Docker. Só nas conexões que vêm dele vale o IP de quem acessa mandado pelo Cloudflare no `CF-Connecting-IP`; o limite de senhas erradas passa a contar por pessoa. `X-Forwarded-For` e `X-Real-IP` nunca valem. Sem ela, vale o IP da conexão, e todos que chegam pelo mesmo túnel dividem um contador. Não use um endereço por onde também chega a VPN ou outro acesso direto: quem vier por ali poderia inventar um IP por tentativa e escapar do limite. |
| `TRUST_PROXY=0` | Desliga o `TUNNEL_PORT` e o `TRUST_PROXY_FROM`: nenhum cabeçalho de IP vale. |
| `VPN_PROXY_PORT` | Porta interna do encaminhador da 3443 (`server/vpnproxy.js`, contêiner `resenha-vpn` na rede do servidor; o `deploy/servidor.sh` usa `3444`, publicada só em `127.0.0.1`). O encaminhador vê o IP de quem entra pela VPN ou pela rede de casa e o manda numa linha `PROXY` (PROXY protocol v1); o HTTPS continua no Resenha. Sem ela, a VPN inteira chega com o endereço da entrada do Docker e divide um contador nos limites de tentativa. `VPN_IP=0 sh deploy/umbrel.sh` volta ao jeito antigo. |
| `VPN_PROXY_FROM` | Endereço exato do encaminhador visto pelo Resenha (a entrada do Docker, ex.: `172.17.0.1`; o `deploy/servidor.sh` preenche). Só dele, e só na `VPN_PROXY_PORT`, vale a linha `PROXY`; de qualquer outro a conexão cai. |
| `WS_TICKET_MS` | Quanto vale o bilhete que o app pede (`POST /api/ws-ticket`) para abrir a conexão em tempo real (`/gateway`, `/voz-tunel`) sem pôr a chave da sessão na URL. Padrão: `30000` (30 s). O bilhete serve uma vez só. |
| `WS_TOKEN_TRANSICAO_DIAS` | Padrão `7`. Dias, contados da primeira vez que o servidor subiu com os bilhetes do WebSocket (data em `ws-bilhete-desde`, na pasta de dados), em que a chave na URL (`?token=`) ainda é aceita. Serve para a página ou o app aberto antes da atualização reconectar e se atualizar sozinho. `0` desliga. |
| `WS_URL_TOKEN=1` | **Só para testes automatizados.** Aceita a chave da sessão na URL do WebSocket (`?token=`), como era antes. Nunca ligue numa instalação: a chave vai para logs e proxies. |
| `ALERT_MS` | Limite do alerta de lentidão (padrão 1 s). |
| `SLOW_MS` | Respostas acima disso vão para `<dados>/slow.log` (padrão 400 ms). |
| `HEALTH_CPU_PCT`, `HEALTH_MEM_PCT`, `HEALTH_DISK_PCT` | Limites dos alertas de CPU (85%), memória livre (10%) e disco livre (10%). |
| `HEALTH_UPLINK_MBPS` | Velocidade do upload da VPS; sem ela não alerta upload. |
| `HEALTH_MONTHLY_TB` | Franquia mensal de tráfego da VPS (alerta em 80%). |
| `UX_TELEMETRY=0` | Desliga a coleta das estatísticas de uso no servidor inteiro. |
| `UX_MIN_COUNT` | Mínimo de ocorrências para o painel mostrar um termo buscado ou um aviso de erro (padrão 5). |
| `UX_DIGEST_WEBHOOK` | Para onde vai o resumo da semana (sem ela, `ALERT_WEBHOOK`). |
| `STATIC_OFF=1` | Desliga a entrega comprimida e com cache longo da interface, em caso de problema. |

## Link fixo (túnel nomeado da Cloudflare)
O túnel rápido (`resenha-tunnel`, endereço `trycloudflare.com`) ganha um endereço novo sempre que o servidor ou o túnel
reinicia. Com um domínio na Cloudflare, o `deploy/tunel-fixo.sh` sobe um túnel nomeado no contêiner `resenha-tunnel-fixo`,
com endereço fixo, ao lado do rápido, que fica de reserva. Os dois chegam ao Resenha pela porta interna
(`http://resenha:3001`, rede `resenha-tunel`), então o limite de senhas erradas continua contando por pessoa.

**Antes:** o domínio ativo na conta da Cloudflare (comprado lá, ele já entra ativo), o usuário do SSH no grupo docker
([INSTALACAO.md](INSTALACAO.md#grupo-docker-no-umbrelos)) e um deploy já feito, que cria a rede `resenha-tunel`.

**Passos, do seu PC** (como o `deploy/umbrel.sh`; cada um roda no servidor):

    sh deploy/tunel-fixo.sh login             # mostra o link; quem abre entra na Cloudflare e escolhe o domínio
    sh deploy/tunel-fixo.sh criar resenha.io  # cria o túnel, aponta o domínio, grava a config e apaga o cert.pem
    sh deploy/tunel-fixo.sh subir             # sobe o resenha-tunnel-fixo
    sh deploy/conferir-tunel.sh               # de um aparelho na VPN: confere o link fixo e o de reserva

**O login à mão**, no terminal do Umbrel, se preferir (é o mesmo que o passo `login` faz):

    mkdir -p ~/resenha-tunnel && chmod 700 ~/resenha-tunnel
    docker run --rm --user "$(id -u):$(id -g)" -e HOME=/cf -v ~/resenha-tunnel:/cf/.cloudflared cloudflare/cloudflared:2026.12.0 tunnel login
    chmod 600 ~/resenha-tunnel/cert.pem

Ele mostra um link `https://dash.cloudflare.com/argotunnel?...` e espera. Abra-o, entre na conta e escolha o domínio:
o `cert.pem` é gravado em `~/resenha-tunnel`, só no servidor. Depois siga com `criar` e `subir`, do PC.

**Domínio na raiz** (`resenha.io`, sem subdomínio): o `criar` grava no DNS da Cloudflare um CNAME de `resenha.io` para
`<ID do túnel>.cfargotunnel.com`, com a nuvem laranja (proxy). Na raiz, um CNAME comum não é permitido; a Cloudflare
resolve isso sozinha, com o *CNAME flattening*: quem consulta recebe os IPs da Cloudflare. Deixe o registro com proxy.
Se o domínio já tiver um registro A, AAAA ou CNAME (de um site antigo, por exemplo), o `criar` para sem trocar nada e o
`cert.pem` fica para tentar de novo: apague o registro no painel (o domínio > DNS > Records) e rode de novo, ou rode
`SOBRESCREVER=1 sh deploy/tunel-fixo.sh criar resenha.io` para trocá-lo pelo túnel. Registros MX e TXT não atrapalham.

**Os arquivos** ficam em `~/resenha-tunnel` (pasta 700, arquivos 600), fora do git, da imagem e do que o deploy apaga:
- `tunel.json`: a credencial do túnel. Serve só para rodar este túnel; quem a tiver pode pôr o domínio no ar.
- `config.yml`: o domínio e o destino (`http://resenha:3001`); o resto responde 404.
- `cert.pem`: o certificado da conta, que pode criar túneis e mudar o DNS do domínio. O `criar` o apaga no fim
  (`MANTER_CERT=1` guarda). Para mexer de novo no DNS, faça outro `login`.

Se a pasta se perder, faça `login`, `criar` e `subir` de novo: sai um túnel novo, e o antigo pode ser apagado no painel
(Zero Trust > Networks > Tunnels).

**Reinícios e deploys:** o contêiner tem `--restart=always` e volta sozinho quando o Umbrel liga; a pasta fica em `/home`,
que sobrevive a reinícios e atualizações. O deploy não mexe no túnel fixo: só mostra o endereço no fim e avisa se ele
estiver parado. A imagem tem versão fixa (`IMG_TUNEL=` troca); para atualizar, rode `subir` de novo, que recria o
contêiner (o link fixo cai por alguns segundos).

**Limites do plano gratuito:** cada pedido pode ter até 100 MB; o app manda arquivos grandes em pedaços de 8 MB, então o
`MAX_UPLOAD_MB` continua valendo. O WebSocket (`/gateway`, `/voz-tunel`) passa como no túnel rápido.

**Reserva e volta:** o `resenha-tunnel` continua no ar até você tirá-lo com `docker rm -f resenha-tunnel`; o deploy não o
recria sem `TUNEL=criar`. Para voltar só ao rápido: `docker rm -f resenha-tunnel-fixo` (o link fixo sai do ar).

## Endereço oficial e endereços antigos
Com o endereço oficial definido (`PUBLIC_URL`, que o deploy tira do link fixo, ou o campo "Endereço oficial" do painel de
administração, que vale acima do `PUBLIC_URL` quando preenchido: confira-o antes do deploy), o
servidor o informa em `/api/server-info` (`public_url`) e:
- **Convites e links** (`/invite/<código>` de servidor, `/convite/<código>` de cadastro, links de canal, mensagem e clipe)
  saem com ele, de qualquer endereço em que a pessoa esteja. Servidores sem endereço oficial continuam usando o endereço
  da página. Convites antigos seguem valendo: o código é o mesmo, e o endereço antigo leva ao mesmo convite no oficial.
- **No navegador, num endereço antigo** (IP da VPN, túnel `trycloudflare.com`): aparece, com destaque, "O Resenha agora
  fica em resenha.io", com "Ir para resenha.io" e "Continuar neste endereço" (volta a perguntar depois de 7 dias). Não
  redireciona sozinho, e o convite só aparece se o oficial responder naquela hora: o endereço antigo continua sendo o
  acesso de reserva. Quem está logado continua logado: a página antiga gera um código de uso único (60 s,
  `POST /api/session-handoff`, `server/handoff.js`) que vai no fragmento da URL (`#handoff=…`, que o navegador não manda a
  servidor nenhum). O oficial o apaga da URL na hora e pergunta "Entrar como <nome> (@usuário)?" (`POST
  /api/session-handoff/peek`, que não gasta o código); só com o sim troca o código por uma sessão nova; com o "Não", o
  código é descartado (`/discard`) e a pessoa entra com a própria conta. Quem já está logado no oficial nunca troca de
  conta por um link (o código é descartado). Assim, um link com o código de outra conta não loga ninguém nela sem ver o
  nome (`public/official.js`). A chave da sessão nunca vai na URL; a sessão do endereço antigo continua valendo.
- **No app desktop** (desde a versão com a tela de escolha), quem tem salvo um endereço antigo passa sozinho para o
  oficial, com um aviso curto e o botão "Usar outro host" (`desktop/servidor.js`):
  - túnel `trycloudflare.com`: decidido ao abrir. Se ele responde e se declara o oficial, o app troca e tenta levar a
    sessão (abaixo); se não responde (e o oficial responde), troca e a pessoa entra de novo; se responde e não se declara
    (servidor de outra pessoa), fica;
  - qualquer outro endereço (IP ou nome da VPN, rede de casa): a página carregada pede a troca, e o app relê o endereço
    e só troca sozinho se ele se declarar o oficial. Servidor de outra pessoa nunca se declara o oficial e fica como
    está. Com a VPN desligada, o app mostra a tela de escolha, com o oficial a um clique.
  - **a sessão:** a chave guardada para o endereço antigo nunca vai ao oficial. Só por HTTPS e com o endereço antigo se
    declarando o oficial, o app usa a chave nele mesmo para pedir um código de uso único (`POST /api/session-handoff`)
    e resgata o código no oficial (`POST /api/session-handoff/redeem`), que cria uma sessão nova. Só dá certo se os
    dois forem o mesmo servidor: um host de terceiros que se declare o resenha.io entrega um código que o oficial não
    conhece. Sem o código ou se o resgate falhar, nada vai (nem as preferências) e a pessoa entra de novo. Quem
    escolheu um endereço à mão na tela de escolha fica nele (só troca clicando em "Ir para").
- **App desktop antigo** (antes de atualizar): o botão do convite abre a tela de trocar servidor; digite `resenha.io`. A
  versão nova chega sozinha (o app procura ao abrir e de hora em hora, no servidor salvo e no GitHub).
