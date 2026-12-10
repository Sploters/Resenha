# Resenha no iPhone (pelo site)

Não há app de iPhone na App Store: o Resenha roda pelo Safari e pode ser instalado na Tela de Início, onde abre como app.

## Como instalar
No Safari, abra o endereço do Resenha → Compartilhar → "Adicionar à Tela de Início" e abra pelo ícone. O próprio site
mostra esse passo a passo no iPhone (cartão "Instalar", `public/pwa.js`).

## O que já funciona
- **Tela cheia**: aberto pelo ícone, sem as barras do Safari (`display: standalone` em `public/manifest.webmanifest` e
  `apple-mobile-web-app-capable` em `public/index.html`). A barra de status do iPhone fica preta, acima do app.
- **Ícone**: `public/icons/apple-touch-icon.png` (180×180, sem transparência) e o nome "Resenha" embaixo dele.
- **Avisos com o app fechado**: iOS 16.4 ou mais novo, com o site na Tela de Início, pelo Web Push (Configurações →
  Notificações → "Avisos neste aparelho"; `server/webpush.js`).
- **Voltar para a chamada**:
  - o iPhone só tirou o app da tela: ao voltar, o app religa o som, as vozes e o microfone que o sistema parou
    (`onReturn` em `public/voice.js`); a conexão se refaz sozinha (`public/gateway.js`);
  - o iOS fechou o app: ao abrir de novo, o painel de voz oferece "Reconectar" por 5 minutos, com o mudo e o
    ensurdecido de antes (`public/userbar.js`). É preciso um toque, porque o iPhone só libera som e microfone depois de
    um toque da pessoa.

## Limite do iPhone
- **A chamada não segue com o app fora da tela.** Com o Resenha em segundo plano (outro app aberto ou a tela bloqueada),
  o iOS corta o microfone e o som da chamada: os outros deixam de ouvir você e você deixa de ouvir a sala. Isso vale para
  o Safari e para o site na Tela de Início. Um site não consegue manter o áudio da chamada em segundo plano no iPhone;
  só um app nativo, com o CallKit, consegue. Ao voltar, vale o item "Voltar para a chamada" acima.
- O iPhone pode pedir a permissão do microfone de novo a cada vez que o app é aberto.
- Transmitir a tela não existe no iPhone pelo site (o Safari do iPhone não tem a captura de tela). Assistir funciona.

Os limites acima seguem o comportamento conhecido do Safari no iOS e ainda não foram conferidos num iPhone de verdade
nesta versão.
