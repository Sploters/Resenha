# Instalação, atualização e dados

Como subir o servidor da Resenha, deixar os amigos entrarem pela VPN, atualizar sem derrubar a chamada e guardar os dados.
As variáveis de ambiente ficam em [CONFIGURACAO.md](CONFIGURACAO.md).

## Requisitos
- **Servidor:** Linux, Umbrel ou qualquer máquina com Docker. Sem Docker: Node.js >= 22.5 (usa `node:sqlite`) e `openssl`.
  No Docker/Umbrel já vem tudo no `Dockerfile`.
- **Portas:** 3443 (HTTPS) TCP; a 3000 (HTTP, sem criptografia) não precisa ficar aberta para fora; 40000 UDP+TCP (voz, `RTC_PORT`); 40001-40010 UDP (transmissão a 60/120 FPS
  pelo app desktop, `RTC_NATIVE_PORTS`). Cada worker extra do SFU (`SFU_WORKERS`) usa mais uma porta a partir da 40011
  (`RTC_EXTRA_PORT`), que precisa estar aberta como a 40000.
- **Bot de música:** yt-dlp e ffmpeg (a imagem Docker já traz; fora dela, ver [Bot de música](#bot-de-música)).
- **Amigos:** o app desktop (Windows) ou o navegador, na mesma VPN do servidor (Tailscale / Hamachi / Radmin).

## Rodar com Node

    npm install --omit=dev
    npm start            # HTTP :3000 e HTTPS :3443

Os dados vão para `./data` (ou `DATA_DIR`).

## Rodar com Docker

    docker build -t resenha .
    docker run -d --restart=always -p 3443:3443 -p 40000:40000/udp -p 40000:40000/tcp -v ~/resenha-data:/data -e TLS_SAN=IP:<ip-vpn> -e RTC_ANNOUNCED_IP=<ip-vpn> resenha

Para a transmissão a 60/120 FPS, publique também `-p 40001-40010:40001-40010/udp` (o `deploy/umbrel.sh` já faz).
A 3000 (HTTP) não é publicada: só o `HEALTHCHECK` a usa, dentro do contêiner. Com um proxy HTTPS na mesma máquina, publique-a só para ela: `-p 127.0.0.1:3000:3000`.
A imagem usa `/data` como pasta de dados e tem `HEALTHCHECK` em `/healthz`.

Atualizar à mão: reconstrua a imagem e recrie o container com o mesmo volume (o banco migra sozinho).

## Umbrel (ou outro servidor por SSH): `deploy/umbrel.sh`

    sh deploy/umbrel.sh usuario@ip-da-vpn [ip-da-vpn]

O endereço do servidor não fica no repositório: passe como argumento ou crie `deploy/servidor.conf` (ignorado pelo git)
com a linha `SERVIDOR=usuario@ip-da-vpn`. Requer chave SSH no servidor e o usuário no grupo docker
([abaixo](#grupo-docker-no-umbrelos)).

### Grupo docker no umbrelOS
O deploy roda `docker` sem `sudo`, então o usuário do SSH precisa estar no grupo docker. Antes de enviar o código,
`deploy/umbrel.sh` confere isso (`deploy/acesso-docker.sh`); sem acesso, ele para sem mudar nada no servidor e mostra o
que fazer. O `deploy/conferir-tunel.sh` e o `deploy/conexoes.sh` fazem a mesma conferência.

No umbrelOS, a raiz do sistema é recriada a cada reinício: só `/home`, `/data` e os dados do Docker continuam. Por isso o
`usermod` se perde quando o Umbrel reinicia.
- **Corrigir agora:** no terminal do Umbrel, rode `sudo usermod -aG docker umbrel` e entre de novo por SSH (o grupo só
  vale num login novo).
- **Não perder no próximo reinício:** o umbrelOS roda `~/umbrel/custom-hooks/pre-start` como root a cada boot, antes de
  subir. Ponha nele, com `sudo`, a linha abaixo. Se o arquivo não existir, crie-o com `#!/bin/sh` na primeira linha e
  torne-o executável (`sudo chmod +x`):

      getent group docker | grep -qw umbrel || usermod -aG docker umbrel

O script envia o código, monta a imagem (`docker build`), faz **cópia do banco** em `~/resenha-backups/banco/` e recria o
container `resenha` com a pasta `~/resenha-data`, as portas da voz e da transmissão nativa, `TLS_SAN` e `RTC_ANNOUNCED_IP`
com o IP da VPN. Arquivos opcionais no servidor que ele usa:
- `~/resenha-data/cookies.txt`: cookies do YouTube para o bot de música (`YTDLP_COOKIES`).
- `~/resenha-steam.env`: fora do repositório e da pasta de dados, com a linha `STEAM_API_KEY=suachave` (crie em
  steamcommunity.com/dev/apikey). Liga a biblioteca e as conquistas da Steam.

### Atualizar sem derrubar a chamada
Como o Discord: ninguém precisa sair da chamada. No container rodam o processo da voz (`server/voz.js`, as chamadas) e,
como filho dele, o app (site, chat, banco). `sh deploy/umbrel.sh` monta a imagem nova e faz o menor reinício possível
(`deploy/servidor.sh`, detalhes em [ATUALIZACOES-E-RELATORIOS.md](ATUALIZACOES-E-RELATORIOS.md#os-três-níveis-do-deploy)):
- **Só a interface mudou** (`public/`): entra sem reiniciar nada. Cada página recarrega quando não atrapalha.
- **O servidor mudou:** só o app reinicia (~2 s). As chamadas continuam no processo da voz; ninguém sai da sala. Espera
  apenas se houver bot de música ou "assistir junto" tocando (eles vivem no app).
- **A voz ou as dependências mudaram** (ou é a primeira vez com este deploy): troca o container quando não houver chamada
  **ativa** (2+ pessoas conversando ou transmitindo; sozinho ou em silêncio há 15 min não conta). As chamadas caem por
  segundos e voltam sozinhas.
- Com espera, ela fica em segundo plano no servidor (pode fechar o terminal; `tail -f ~/.resenha-deploy/espera.log`
  acompanha). Pendente há mais de 24 h, entra de madrugada (3 h às 6 h) mesmo assim.

O servidor grava a contagem em `~/resenha-data/em-chamada.json` (só números, sem nomes). Na troca, os apps mostram
"Servidor atualizando. Volta em alguns segundos…" em vez de "Conexão perdida".

    FORCAR=1 sh deploy/umbrel.sh         # troca na hora mesmo com chamada ativa
    ESPERA_HORAS=12 sh deploy/umbrel.sh  # limite para trocar de madrugada (padrão 24 h)
    FUSO=America/Manaus sh deploy/umbrel.sh # fuso da "madrugada" (padrão America/Sao_Paulo)

## Acesso pela VPN
Exponha o servidor só pela VPN (Tailscale, Hamachi, Radmin). Os amigos entram pelo IP da VPN do servidor.
- **HTTPS:** microfone, câmera e tela exigem HTTPS fora de localhost. Na primeira vez o servidor cria um certificado
  autoassinado na pasta de dados (`key.pem`/`cert.pem`) com os IPs da máquina; `TLS_SAN=IP:<ip-vpn>` acrescenta o IP da
  VPN (necessário no Docker). Certificado próprio: `TLS_KEY`/`TLS_CERT`.
- **Voz (SFU):** libere `RTC_PORT` (padrão 40000, UDP+TCP) no firewall. `RTC_IPS` (IPs onde escutar) tem como padrão
  todos os IPv4 das interfaces, então suba a VPN **antes** do servidor. Em Docker, `RTC_ANNOUNCED_IP` = o IP da VPN do host.
- Quem liga direto ou por relay na Tailscale: `sh deploy/conexoes.sh` (ver [ADMINISTRACAO.md](ADMINISTRACAO.md#banda-e-latência)).

## Bot de música
Áudio: yt-dlp (sem anúncios) → ffmpeg (Opus) → SFU de voz. O **YouTube exige resolver um desafio em JavaScript**: a imagem
Docker usa o `yt-dlp_linux` (standalone, já com o script EJS) e o Node da própria imagem; sem isso o YouTube responde 403.
Fora do Docker, instale `pip install -U "yt-dlp[default]"` (ou deixe `YTDLP_REMOTE_EJS` ligado, que baixa o script do
GitHub). O `deploy/umbrel.sh` baixa o yt-dlp mais novo a cada dia de deploy — se o YouTube parar de funcionar, refaça o
deploy. Requer o SFU de voz ativo. Variáveis em [CONFIGURACAO.md](CONFIGURACAO.md#bot-de-música).

## App desktop (Windows)
- **Baixar:** cada mudança em `desktop/` (ou nos programas nativos em `native/`) na `main` gera uma release no GitHub com `Resenha-Setup-<versão>.exe`
  (instalador) e `Resenha-Portable-<versão>.exe`. O servidor também entrega o instalador em `/desktop/download/<instalador>`.
- **Primeiro uso:** o app mostra a tela de escolha: "Servidor oficial (resenha.io)", a um clique, ou "Outro host" (domínio,
  IP ou nome da VPN de um servidor próprio; o app confere o endereço e explica o erro). Host novo só entra depois de
  confirmar o domínio mostrado (em punycode, se tiver acento). Os já usados ficam em **Hosts recentes**, para ninguém
  redigitar o endereço e cair num host parecido: o resenha.io fixo no topo com o selo "Oficial" (só para essa origem
  exata) e os outros com o endereço completo e o aviso "servidor de terceiros". Cada host tem o próprio login; remover um
  da lista apaga também o login e os dados guardados dele. Endereços antigos do oficial já migrados não aparecem. Se a
  página de um servidor pedir a troca de host, o app pergunta antes, mostrando o endereço completo (em punycode) e o aviso
  de terceiros; sem a confirmação, nada muda. Para mudar depois: Configurações →
  Trocar servidor, ou o ícone da bandeja → Trocar servidor. Quem tinha salvo um endereço antigo do servidor oficial passa
  sozinho para o resenha.io ([CONFIGURACAO.md](CONFIGURACAO.md#endereço-oficial-e-endereços-antigos)).
- **Atualizar:** os apps procuram a versão nova ao abrir e de hora em hora e mostram "Atualizar agora / Depois"; só
  instalam o que tem a assinatura certa. Com o repositório privado, o servidor precisa de uma chave somente leitura
  (`github-token.txt` na pasta de dados ou `GITHUB_TOKEN`). Detalhes, versão mínima para entrar nas calls e relatório de
  problema: [ATUALIZACOES-E-RELATORIOS.md](ATUALIZACOES-E-RELATORIOS.md).
- **Montar à mão:** `cd desktop && npm install && npm run dist` (instaladores em `desktop/dist/`). Os programas nativos
  em Rust (`lc-input`, `lc-stream`, `lc-audio`) não ficam no repositório: o `desktop/build-native.mjs` os compila (ver
  [DESENVOLVIMENTO.md](DESENVOLVIMENTO.md#app-desktop)).

## Dados e cópia de segurança
Tudo fica na pasta de dados (`DATA_DIR`; Docker: `/data`, no Umbrel `~/resenha-data`). Faça cópia dela: tem o banco e os arquivos.
- `resenha.db` (banco SQLite) e `uploads/` (anexos, clipes, emojis, sons, ícones);
- `key.pem`/`cert.pem` (certificado HTTPS gerado na primeira vez);
- `errors.log` (erros do servidor), `slow.log` (respostas lentas), `reports/` (relatórios de problema), `traffic.json`
  (tráfego do mês), `em-chamada.json` (contagem para o deploy);
- chaves e ajustes opcionais: `klipy.key`/`giphy.key`, `github-token.txt`, `cookies.txt`, `desktop-min-version.txt`,
  `discover.json` (ver [DESCOBRIR.md](DESCOBRIR.md)); `desktop/` guarda o instalador baixado do GitHub.

O `deploy/umbrel.sh` guarda uma cópia do banco (`resenha.db*`, sem os anexos) em
`~/resenha-backups/banco/data-<data>-<hora>.tgz` antes de cada troca de container (prazo de 7 dias, menos a mais nova; ver
[ADMINISTRACAO.md](ADMINISTRACAO.md)). Os anexos (`uploads/`) ficam só na pasta de dados.
