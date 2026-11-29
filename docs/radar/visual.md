# Radar: visual, design e UX
Rodada de 2026-11-29 · foco: experiência geral (barra lateral/servidores, chat, chamada, configurações, celular 390 px) · capturas: `trabalho/radar/telas/` (6 telas fixas do `scripts/critico-capturas.mjs radar`) e `.testshots/radar/` (extras: celular com toque emulado, tema claro, configurações; roteiro em `.testshots/radar/extra.mjs`)

## Top 3 (maior ganho visível com menos trabalho)
- V1 · Chamada no celular: o chat da sala aberto por padrão ocupa 40% da tela, os vídeos ficam pequenos e o botão de desligar cai para a segunda linha
- V3 · No tema claro, o palco da chamada continua preto puro, um bloco preto enorme no meio de um app branco
- V6 · No celular, a faixa de abas (uma aba só, "+" e estrela) come 40 px em cima de toda tela e repete o título que já está logo abaixo

## Itens

### V1 · Chamada no celular espremida pelo chat da sala  — impacto alto · esforço M
**Onde:** canal de voz no celular, antes e depois de entrar (`.testshots/radar/m-voz-antes.png`, `.testshots/radar/m-chamada.png`).
**O que está errado:** o chat da sala vem aberto e ocupa a metade de baixo (cerca de 340 dos 844 px), quase toda com
o aviso vazio "Chat da sala Geral". Os vídeos sobram com uns 208 px de largura, e os 9 botões redondos quebram em duas
linhas, com o vermelho de desligar sozinho no fim da segunda linha. É a tela mais usada do app no celular e parece
apertada e sem prioridade.
**Causa:** `public/mainview.js:191` (`vcChatHidden`: o chat só fica fechado se a pessoa já fechou; não há padrão
diferente para tela estreita); os botões são o `#stage .bar` com `flex-wrap: wrap` (`public/extra.css:55`).
**Como deixar bom:** em ≤ 640 px, chat da sala fechado por padrão, virando só o botão de chat no topo com a bolinha
de não lida que já existe (`#vc-chat-btn.unread`). Vídeos em largura cheia (margem de 12 px). Barra de baixo numa
linha só, com 5 botões: microfone, fone, câmera, tela e desligar (sempre o último, à direita); o resto (soundboard,
mão levantada, foguete, efeitos) num botão "Mais" que abre a folha de baixo.

### V2 · Aviso vazio do chat da sala grande demais  — impacto médio · esforço P
**Onde:** painel "Geral" ao lado da chamada no computador e embaixo dela no celular (`trabalho/radar/telas/2-chamada.png`, `.testshots/radar/m-chamada.png`).
**O que está errado:** o título "Chat da sala Geral" sai com 32 px, maior que qualquer coisa da tela de chamada,
encostado no fundo do painel com um ícone de 68 px. Num painel lateral de 450 px ele grita mais que os vídeos.
**Causa:** reaproveita o `.welcome` do começo de canal (`public/chat.js:138`) com `.welcome h1 { font-size: 32px }`
(`public/style.css:178`) e `.welcome .big` de 68 px (`public/style.css:177`).
**Como deixar bom:** variante compacta só para o chat da sala: ícone de 40 px, título de 16 px/600 em `--header`,
texto de 13 px em `--text-muted`, tudo centralizado na vertical do espaço vazio, ou uma linha só em cima do campo:
"Links e recados para quem está na call".

### V3 · Palco da chamada preto puro no tema claro  — impacto alto · esforço P
**Onde:** canal de voz com o tema Claro (`.testshots/radar/d-voz-claro.png`).
**O que está errado:** o app inteiro fica branco e cinza-claro, mas o palco continua `#000`, um retângulo preto de
1080 × 1030 px. Parece que a parte do vídeo não carregou o tema. No escuro também destoa um pouco: o resto usa cinzas
azulados e o palco é preto absoluto.
**Causa:** `public/features.css:229` (`#vcall { background: #000; color: #fff }`) e `public/features.css:232`
(contorno da bolinha também fixo em `#000`).
**Como deixar bom:** fundo do palco por variável, por exemplo `--stage-bg`: no escuro `#0e0f12` (um tom abaixo de
`--bg-tert`), no claro `#e3e5e8` (o `bg-tert` do tema claro) com nomes e topo em `--header`. Se quiser manter o palco
escuro de propósito (cinema), usar pelo menos `#16171b` com cantos de 18 px como o resto dos painéis.

### V4 · Setas de ordem dos cargos ao contrário: o desligado chama mais atenção  — impacto médio · esforço P
**Onde:** Configurações do servidor › Cargos (`trabalho/radar/telas/5-cargos.png`).
**O que está errado:** a seta "subir" do primeiro cargo e a "descer" do último (que não fazem nada) ganham contorno
e parecem selecionadas; as que funcionam são quadradinhos cinza com uma seta de uns 6 px, quase invisível. Além disso
a linha do cargo não parece clicável (nome solto, "0 membros" longe à direita, nada no hover).
**Causa:** `public/style.css:277` (`.role-mv:disabled` com `box-shadow: inset 0 0 0 1px`) e `public/style.css:274`
(botão de 30 px sem tamanho de ícone definido); `.role-row` definido em dois arquivos (`public/style.css:272` e
`public/extra2.css:321`).
**Como deixar bom:** desligado com `opacity: .35` e sem contorno; ícone de seta com 16 px; as duas setas juntas num
grupo de 28 × 56. A linha inteira com hover em `--bg-mod-hover`, uma seta ">" à direita e a contagem perto do nome
("Moderação · 0 membros"). Juntar as duas regras de `.role-row` numa só.

### V5 · Configurações: conteúdo colado à esquerda, campos sumidos e três regras brigando  — impacto médio · esforço M
**Onde:** Minha conta e Aparência (`.testshots/radar/d-config-conta.png`, `.testshots/radar/d-config-aparencia.png`).
**O que está errado:** em 1920 px o conteúdo fica nos primeiros 1070 px e sobram uns 800 px vazios à direita, com o
X solto no canto. Os campos de senha são retângulos escuros sem borda sobre um cartão quase do mesmo tom: não dá para
ver onde clicar. Os ícones de "Banimentos" e "Reputação" são o mesmo escudo.
**Causa:** `#settings .pane` definido três vezes com valores diferentes: `public/style.css:269` (max 740, padding 60/40),
`public/extra.css:68` (max 900) e `public/extra2.css:11` (max 820, padding 48); X em `position: fixed` no canto da
janela (`public/extra2.css:13`).
**Como deixar bom:** uma regra só para `.pane`. Centralizar o conjunto menu + conteúdo (o fundo do menu continua até a
borda esquerda), com o X logo à direita do conteúdo, como parte dele. Campos com borda de 1 px em `--divider` e fundo
`--bg-input`, e borda em `--brand` no foco. Trocar o ícone de Reputação (estrela ou medalha).

### V6 · Faixa de abas no celular ocupando espaço à toa  — impacto alto · esforço P
**Onde:** todas as telas no celular (`trabalho/radar/telas/6-chat-celular.png`, `.testshots/radar/m-amigos.png`, `.testshots/radar/m-chamada.png`).
**O que está errado:** a primeira linha da tela é uma faixa de 40 px com uma única aba ("# geral"), um "+" e uma
estrela, e logo embaixo vem o topo com "# geral" de novo. No celular não dá para usar abas lado a lado e a tela
perde 5% da altura, que faz falta no chat e na chamada.
**Causa:** `#chtabs` (`public/features.css:63`), montado por `public/plugins.js:90`; o `public/mobile.css` não trata a faixa.
**Como deixar bom:** em ≤ 640 px esconder `#chtabs` (a estrela de favoritos pode ir para o "…" do topo). No
computador, esconder a faixa quando só há uma aba aberta e mostrar ao abrir a segunda.

### V7 · Títulos de seção cada um de um jeito  — impacto baixo · esforço P
**Onde:** barra de canais, lista de membros e configurações (`trabalho/radar/telas/1-chat.png`, `trabalho/radar/telas/5-cargos.png`).
**O que está errado:** na barra de canais é "Canais de texto ⌄" em minúsculas, 12,5 px; na lista de membros é
"ONLINE — 5" em maiúsculas com seta à esquerda; nas configurações é "VOCÊ" em maiúsculas sem seta. Os canais sem
categoria (#clipes, jogatina) ficam soltos acima de tudo, com mais destaque que os da categoria.
**Causa:** `public/v2.css:263` (o `.cat` no visual novo tira as maiúsculas) contra os rótulos da lista de membros e de `#settings .nav`.
**Como deixar bom:** um estilo só para rótulo de seção: 11,5 px, 700, maiúsculas, espaçamento de letra .04em,
`--text-muted`, seta (quando há) sempre à direita. Os canais sem categoria ganham o mesmo separador de 1 px que as
categorias e 8 px a mais de espaço abaixo, para não parecerem um cabeçalho.

### V8 · Dois cartões "voce" nos cantos de baixo, e "1º de 6" sem explicação  — impacto médio · esforço P
**Onde:** chat de servidor com a lista de membros aberta (`trabalho/radar/telas/1-chat.png`, `.testshots/radar/d-chat-claro.png`).
**O que está errado:** no canto de baixo à esquerda está o painel do usuário (voce · Online) e no da direita outro
cartão igual (voce · Dono · 1º de 6) com borda azul. Parece duplicado, e "1º de 6" só explica que é a posição na
hierarquia passando o mouse.
**Causa:** `public/members.js:77` (`.mm-pos` com o texto só no `title`).
**Como deixar bom:** tirar o cartão do pé da lista e pôr "Você é Dono" como uma linha discreta no topo da lista de
membros (ou dentro do cartão de perfil). Se o cartão ficar, escrever por extenso: "Posição 1 de 6 nos cargos", sem a borda azul.

### V9 · Aviso "mensagens novas" flutuando por cima das mensagens  — impacto baixo · esforço P
**Onde:** ao abrir um canal com não lidas (`trabalho/radar/telas/1-chat.png`).
**O que está errado:** a pílula azul "14 mensagens novas desde hoje às 00:15 · Retomar de onde parou ×" fica no meio
da área de mensagens, sobre a linha do nome da "ana", e cobre o que estiver ali. Ao mesmo tempo o botão redondo de
seta no canto de baixo à direita (ir para o topo) não diz o que faz.
**Causa:** `public/features.css:2552` (`#resume-bar { position: absolute; top: 60px; left: 50% }`).
**Como deixar bom:** faixa de 32 px encostada embaixo do topo, na largura toda do chat, fundo
`color-mix(in srgb, var(--brand) 18%, var(--bg-pri))`, texto à esquerda e "Retomar" à direita. Ela não cobre o nome
de ninguém e desaparece ao rolar até a linha "Novas". O botão redondo ganha um rótulo curto no hover/toque.

### V10 · Textos cortados no celular onde havia espaço  — impacto médio · esforço P
**Onde:** gaveta de canais e Amigos no celular (`.testshots/radar/m-gaveta.png`, `.testshots/radar/m-amigos.png`).
**O que está errado:** na gaveta, o botão principal diz "Bora? Entr…" e o nome do servidor sai "Resenha da Gal…".
Em Amigos, "Geral · Re…" porque o botão "Entrar" verde com texto empurra o resto. O que se corta é justamente a informação.
**Causa:** a gaveta poderia ir até `calc(100vw - 72px - 24px)` (`public/mobile.css:35`), mas abaixo de 900 px a
lateral é fixada em 200 px (`--side-w`, `public/features.css:311`). O botão "Entrar" da lista de amigos não tem
versão compacta.
**Como deixar bom:** gaveta com a largura máxima permitida (294 px em 390). No celular o botão da call vira "Entrar
na call · 0:03" sem o "Bora?". Em Amigos, abaixo de 640 px o "Entrar" vira só o ícone (36 × 36, verde) e o subtítulo
ganha a linha.

### V11 · Enquete mostra "0% 0" três vezes  — impacto baixo · esforço P
**Onde:** enquete no chat (`trabalho/radar/telas/1-chat.png`, `trabalho/radar/telas/6-chat-celular.png`).
**O que está errado:** cada opção mostra "0%" em negrito e um "0" cinza logo ao lado. Sem votos fica um bloco de
zeros que não diz nada, e o número solto não tem rótulo.
**Causa:** montagem da enquete (porcentagem e contagem lado a lado, sem rótulo).
**Como deixar bom:** sem votos, não mostrar números (só a bolinha e a opção). Com votos, "57% · 4 votos" com a
contagem em `--text-muted`, e a barra de fundo preenchendo a porcentagem.
