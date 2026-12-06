# App Android (Capacitor)

O app abre https://resenha.io numa tela própria (WebView), com ícone, permissão de microfone e câmera para as chamadas e
o botão voltar do Android. O site é o mesmo: o servidor não muda e o app pega cada atualização do site na hora.

- APK de teste: o GitHub monta a cada PR que mexe em `mobile/` (`.github/workflows/android-apk.yml`). No run do PR,
  em "Artifacts", baixe `resenha-android-debug`, abra o `app-debug.apk` no celular e permita instalar apps de fontes
  desconhecidas. É um build de debug, sem chave de assinatura própria: não serve para a Play Store.
- A página sabe que está no app pelo user agent (`ResenhaApp/Android`) e pela ponte do Capacitor
  (`public/pwa.js` `nativeApp`): não oferece "Instalar" e abre links de outros sites, nova aba e downloads no
  navegador do celular.
- Ícones e tela de abertura: `mobile/icones.ps1` gera a partir de `public/icons` (rodar de novo só se o ícone mudar).
- Montar no computador (precisa de Node 24+, Java 21 e o Android SDK):
  `cd mobile && npm ci && npx cap sync android && cd android && ./gradlew assembleDebug`.

Ainda não tem: aviso com o app fechado (precisa de um projeto no Firebase), versão para iPhone e build assinado.
