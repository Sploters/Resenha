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
- Ícones e tela de abertura: `mobile/icones.ps1` gera a partir de `public/icons` (rodar de novo só se o ícone mudar).
- Montar no computador (precisa de Node 24+, Java 21 e o Android SDK):
  `cd mobile && npm ci && npx cap sync android && cd android && ./gradlew assembleDebug`.

Chamada em segundo plano (teste): numa sala de voz o app liga um serviço com notificação fixa ("Em chamada no Resenha",
`CallService.java`), e o microfone e o som seguem com a tela bloqueada ou em outro app. A página continua com prioridade alta
fora da tela (`setRendererPriorityPolicy`). Fechar o app pela lista de recentes encerra tudo. Ao voltar depois de 20 s ou
mais fora da tela, um aviso mostra quanto tempo passou e em quantas checagens a página seguia na chamada.
A notificação tem os botões **Mudo** (vira **Ativar microfone** no mudo) e **Sair**. Eles fazem o mesmo que os botões da
tela: o toque vai do `CallService` para a página (`window.__lc.voiceToggle('mute')` e `window.__lc.voice.leave()`), e a
notificação acompanha o mudo feito na tela.

Ainda não tem: aviso com o app fechado (precisa de um projeto no Firebase), versão para iPhone e build assinado.
