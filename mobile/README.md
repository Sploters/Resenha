# App Android (Capacitor)

O app abre https://resenha.io numa tela própria (WebView), com ícone, permissão de microfone e câmera para as chamadas e
o botão voltar do Android. O site é o mesmo: o servidor não muda e o app pega cada atualização do site na hora.

- APK de teste: o GitHub monta a cada PR que mexe em `mobile/` (`.github/workflows/android-apk.yml`). No run do PR,
  em "Artifacts", baixe `resenha-android-debug`, abra o `app-debug.apk` no celular e permita instalar apps de fontes
  desconhecidas. É um build de debug, sem chave de assinatura própria: não serve para a Play Store.
- A página sabe que está no app pelo user agent (`ResenhaApp/Android`) e pela ponte do Capacitor
  (`public/pwa.js` `nativeApp`): não oferece "Instalar" e abre links de outros sites, nova aba e downloads no
  navegador do celular.
- Entrar no PC com QR Code: aba Você › "Entrar no PC com QR Code" abre a câmera (só nesse toque) e lê o QR da tela de
  login (`public/qrscan.js`). O link `https://resenha.io/qr/<código>` também abre no app (`AndroidManifest.xml`,
  `public/pwa.js` `qrLinks`): no Chrome do Android, a página do link tem "Abrir no app Resenha". Para o link abrir direto
  no app sem perguntar (App Link verificado), falta um APK assinado e o `/.well-known/assetlinks.json` com a chave dele.
- Ícones e tela de abertura: `scripts/logo.ps1` gera a partir da logo em `docs/marca` (rodar de novo só se a logo mudar).
- Montar no computador (precisa de Node 24+, Java 21 e o Android SDK):
  `cd mobile && npm ci && npx cap sync android && cd android && ./gradlew assembleDebug`.

Chamada em segundo plano (teste): numa sala de voz o app liga um serviço com notificação fixa ("Em chamada no Resenha",
`CallService.java`), e o microfone e o som seguem com a tela bloqueada ou em outro app. A página continua com prioridade alta
fora da tela (`setRendererPriorityPolicy`). Fechar o app pela lista de recentes encerra tudo. Ao voltar depois de 20 s ou
mais fora da tela, um aviso mostra quanto tempo passou e em quantas checagens a página seguia na chamada.
A notificação tem os botões **Mudo** (vira **Ativar microfone** no mudo) e **Sair**. Eles fazem o mesmo que os botões da
tela: o toque vai do `CallService` para a página (`window.__lc.voiceToggle('mute')` e `window.__lc.voice.leave()`), e a
notificação acompanha o mudo feito na tela.

Aviso com o app fechado (Firebase): pronto no código, liga quando as duas pontas tiverem a configuração (nenhuma fica no
repositório). O APK precisa do `google-services.json` (segredo `GOOGLE_SERVICES_JSON` do GitHub; o workflow grava o arquivo
antes de montar) e o servidor, da conta de serviço em `<dados>/firebase-conta.json` (veja docs/ADMINISTRACAO.md). Com as
duas, aparece em Configurações → Notificações → "Avisos neste aparelho". Sem elas, nada muda e o ntfy segue como está.
`AvisosAppPlugin.java` diz à página se o APK tem o Firebase (o plugin de push fecharia o app sem ele).

Ainda não tem: versão para iPhone (no iPhone, o site na Tela de Início recebe avisos pelo Web Push).

## APK assinado (chave fixa) e App Link verificado

O job `assinado` de `.github/workflows/android-apk.yml` monta o APK de release assinado com a chave do Resenha, só
quando os 4 segredos existem no GitHub (Settings › Secrets and variables › Actions): `ANDROID_KEYSTORE_BASE64` (o
arquivo .jks em base64), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` e `ANDROID_KEY_PASSWORD`. Sem eles, o job
avisa no resumo e termina sem erro, sem assinar nem publicar nada.
- Na main, o APK vai para a release `android` (link fixo
  `https://github.com/Sploters/Resenha/releases/download/android/Resenha-Android.apk`). Ela nunca vira a "latest",
  que é a do app de PC e do atualizador dele. Cada build tem número maior (`versionCode` = número do run) e instala
  por cima do anterior.
- O resumo do run mostra a impressão SHA-256 do certificado. Ela vai no servidor (variável `ANDROID_CERT_SHA256` ou
  o arquivo `android-cert-sha256.txt` na pasta de dados), e o servidor publica `/.well-known/assetlinks.json`
  (`server/assetlinks.js`). Com isso o Android verifica o app e abre os links `/qr/` direto nele.
- A chave (.jks) e as senhas nunca entram no repositório. Sem a chave, não sai mais nenhuma versão que instale por
  cima: guarde uma cópia fora do PC.
- Quem tem o APK de teste (debug) desinstala uma vez e instala o assinado (as chaves são diferentes).
