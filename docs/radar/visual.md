# Radar: visual, design e UX
Rodada de 2026-11-29 (3ª) · foco: mesa de RPG, menus da chamada, Configurações (Voz e vídeo, Soundboard) e o vício
"faixa lateral colorida / fundo tingido" · capturas: `.testshots/radar/r3-*.png` e `.testshots/radar/r3rpg-*.png`
(prefixo `e-` = tema escuro, `c-` = claro; `pc` = 1280x800, `cel` = 390x844), mais `.testshots/rpg/*.png` (teste da mesa).
Roteiros: `.testshots/radar/r3-visual.mjs` e `r3-rpg.mjs` (servidor de teste isolado).
Pistas das estatísticas usadas: cliques com raiva em Rolar, +1 e Modificador (mesa) e em `div.sbp-grid` (Configurações →
Soundboard); 394 menus abertos e largados, muitos em "chamada › video" e "lista lateral".

Todos os itens da rodada anterior (V12–V23) já estão em "Feitos" no `decisoes.md` e saíram daqui.

## Top 3 (maior ganho visível com menos trabalho)
- V24 · Rolar com o campo vazio dá erro lá embaixo: a dica cinza "1d20+3, 4d6dl1…" parece já preenchida.
- V25 · O resultado da rolagem cresce e empurra o botão Rolar 40 a 135 px para baixo: o 2º toque cai em outro botão.
- V27 · Avisos (toast) com faixa azul/vermelha, longe de onde se clicou e por cima dos botões da chamada no celular.

## Itens

### V24 · Rolar com o campo vazio: a dica parece valor e o erro aparece longe  — impacto alto · esforço P
**Onde:** mesa de RPG, painel de dados (`r3rpg-cel-dados.png`, `r3rpg-cel-rolar-vazio.png`, `r3-c-pc-rpg-rolou.png`).
**O que está errado:** o campo da rolagem mostra "1d20+3, 4d6dl1, 1d20+@FOR…" em fonte de código, negrito, cinza
médio: parece que já tem uma rolagem escrita. A pessoa aperta **Rolar** (botão azul, todo ativo) e nada acontece perto
dele: o erro "Escolha os dados ou digite uma rolagem" sai no pé da tela, a 450 px do botão, em cima do microfone e do
fone. Ela aperta de novo. É o desenho exato do "clique com raiva" em Rolar.
**Causa:** `public/rpg.js:678` (placeholder com exemplos), `public/features.css:2825` (`.rpg-expr` com `font: 600` também na
dica), `public/rpg.js:122` (campo vazio vira toast).
**Como deixar bom:** campo vazio rola **1d20** (o caso mais comum) e o botão diz isso: "Rolar 1d20" quando vazio, "Rolar"
quando há texto. A dica fica curta e claramente dica: "ex.: 1d20+3" com `.rpg-expr::placeholder { font-weight: 400;
color: var(--text-muted); opacity: .7 }`. Se mesmo assim der erro, mostrar o texto dentro da caixa do resultado (que fica
logo acima dos dados), em `var(--red)`, não num toast.

### V25 · O resultado cresce e empurra o Rolar para baixo  — impacto alto · esforço P
**Onde:** mesa de RPG, antes e depois da 1ª rolagem (`r3rpg-cel-dados.png` → `r3rpg-cel-rolou.png`; PC: `.testshots/rpg/02-rolagem.png`).
**O que está errado:** sem rolagem, a caixa do resultado tem ~50 px ("Escolha os dados e role"). Depois da 1ª, vira
~115 px (nome, número grande, expressão, dados). Tudo abaixo desce junto: no celular o Rolar sai de y≈472 para y≈540
(na tela, 135 px de imagem). Quem toca duas vezes seguidas acerta o campo da rolagem ou "Vantagem". Com ficha
"Rolando como", vantagem e bônus, a caixa cresce ainda mais e o pulo muda a cada rolagem. Junto com o V24, explica a
rajada de cliques em Rolar, +1 e Modificador.
**Causa:** `public/features.css:2807-2808` (`.rpg-res` sem altura mínima; `.idle` só com padding).
**Como deixar bom:** reservar a altura da caixa desde o começo: `.rpg-result { min-height: 112px }` com o conteúdo
centrado, e a linha da expressão/dados com `min-height: 2lh` e corte em uma linha (`text-overflow: ellipsis`, detalhe
completo no mouse). No estado vazio, mostrar o "—" grande no lugar do número, para a caixa já ter o formato final.

### V26 · Vantagem, Desvantagem e Privada parecem texto; − e + são pequenos  — impacto médio · esforço P
**Onde:** painel de dados (`.testshots/rpg/02-rolagem.png`, `r3rpg-cel-dados.png`, `r3-c-pc-rpg-dados.png`).
**O que está errado:** as três opções são só palavras cinzas soltas, sem caixa: não parecem botões e, ligadas, mudam só
um cinza de fundo (no tema claro quase não se vê). A pessoa não sabe se a vantagem está valendo. Os botões − e + do
modificador têm 30 px de largura e o mesmo cinza do fundo; o "−" é um traço curto difícil de achar. Nenhum dos dois mostra
o efeito na hora (o número só muda dentro do campo).
**Causa:** `public/features.css:2828-2829` (`.rpg-tog` com `background: none`) e `features.css:2826` (`.rpg-mbtn` 30 px).
**Como deixar bom:** as três como um grupo de chips com borda `1px solid var(--divider)` e altura 30 px (36 px no celular);
ligado = borda e texto em `var(--brand)`, fundo `var(--bg-mod-sel)` e um ✓ antes do nome. Vantagem/Desvantagem lado a lado
como escolha única; "Privada/Secreta" com ícone de olho riscado, separado por um vão maior. − e + com 36 px, rótulo
"−1" / "+1" e um aviso pequeno ao lado do campo ("+2") que pisca ao mudar.

### V27 · Avisos (toast): faixa lateral, longe do clique e por cima dos botões  — impacto alto · esforço P
**Onde:** qualquer aviso curto (`r3-e-pc-toast.png`, `r3-c-cel-toast-erro.png`, `r3rpg-cel-rolar-vazio.png`,
`.testshots/sb-keys-settings.png`).
**O que está errado:**
- Faixa azul de 4 px à esquerda (vermelha no erro) e, no erro, o texto inteiro em vermelho sobre o cartão: é o mesmo vício
  que o dono tirou do volume.
- Fica sempre no centro, a 88 px do pé. No celular, com a chamada aberta, tampa microfone, fone e câmera; no chat tampa a
  última mensagem; nas Configurações tampa o seletor e o botão "Escolher tecla".
- No celular a caixa fica estreita (~190 px), o texto quebra em 3 linhas com muito espaço à esquerda.
**Causa:** `public/style.css:260` (`#toast { bottom: 88px; border-left: 4px solid var(--brand) }`, `#toast.err { border-color }`),
mais a cor do texto do erro.
**Como deixar bom:** cartão neutro sem faixa: `border: 1px solid var(--divider)`, texto `var(--text)`, ícone de 16 px à
esquerda (ⓘ em `var(--text-muted)`; no erro, um ⚠ em `var(--red)`, só o ícone colorido). Largura `min(420px, 100vw - 32px)`,
texto em até 2 linhas. Posição: no celular, `bottom: calc(56px + 96px)` quando há barra de chamada (acima dos botões);
com o mouse, perto de onde foi o clique não é preciso, mas acima do campo de mensagem/da barra da chamada sempre.

### V28 · Faixas laterais coloridas e fundos tingidos espalhados pelo app  — impacto médio · esforço M
**Onde:** Bora na lista de canais (`r3-e-pc-bora.png`, `r3-c-pc-bora.png`), "Primeiros passos" no Ativo agora
(`.testshots/intents/after-1-ativo-agora.png`), convite de servidor no chat (`.testshots/x14-convite.png`), avisos e
cartões menores.
**O que está errado:** o mesmo vício do slider antigo aparece em vários lugares: uma faixa de 3–4 px de cor na esquerda
para dizer "isto é importante", ou um fundo azulado com borda azul. Quando aparecem juntos (Bora com faixa azul logo abaixo
do botão azul "Bora? Entrar na call", com barra de progresso azul e botão verde) a lista lateral fica barulhenta, e o cartão
do Bora fica 6 px fora do alinhamento dos outros blocos por causa da faixa. O convite sem capa vira um degradê
azul→roxo genérico; a Retrospectiva usa degradê azul/rosa/amarelo.
**Causa (inventário):**
- faixa lateral: `public/features.css:2296-2298` (`.bora-card`), `features.css:686` (`.callcard`), `features.css:2019`
  (`.in-card`), `features.css:2254` (`#samegame-banner`), `features.css:716` (`.rmwarn`), `features.css:1728` (`.ux-warn`),
  `features.css:2370,2383` (`.rd-banner.warn`, `.rd-slot`), `features.css:22` (tradução da mensagem),
  `public/extra2.css:751,882` (aviso "foi movido" e aviso de voz), `extra2.css:382-386,643` (amigos e Ativo agora),
  `public/ux.css:838,1074,1345,1437` (diagnóstico, ajuda da voz, pérola, registro);
- fundo tingido com borda: `public/v2.css:181-182` (`.an-start`);
- degradê: `public/msgcards.js:76` (capa do convite sem banner), `public/ux.css:1365` (`.rt-card`).
Ficam fora (fazem sentido): menção/destaque da mensagem (`style.css:181`), citação (`style.css:195`), item selecionado
na busca (`ux.css:1310`).
**Como deixar bom:** uma regra só para "cartão de destaque": fundo `var(--bg-sec)`, borda `1px solid var(--divider)`,
cantos `var(--r-m)`, e a cor aparece **num ponto só** (o ícone de 16–20 px ou um selo pequeno "Formou!"). Estado
"formado/feito" muda o ícone e o texto, não a borda. Para o Bora: tirar a faixa, alinhar à margem de 16 px dos outros
blocos e deixar o "Tô dentro" como único elemento verde. Convite sem capa: `var(--bg-tert)` liso com a sigla do servidor,
ou a cor do servidor (`g.accent`) chapada a 25% sobre `var(--bg-tert)`, sem degradê. Retrospectiva: fundo
`var(--bg-sec)` e cor só no número grande. Fazer em lote, começando por Bora, toast (V27) e "Primeiros passos", que são
os que todo mundo vê.

### V29 · Menu da transmissão: 13 itens e o volume só existe ali  — impacto alto · esforço M
**Onde:** clique direito no vídeo de quem transmite (`r3-e-pc-menu-video.png`, `r3-e-cel-menu-video.png`).
**O que está errado:** o menu mistura o que quem assiste usa sempre (volume, parar de assistir, tela cheia) com coisas de
teste e de moderação: "Desempenho (para testes)", "Ver qualidade", "Encerrar a transmissão (moderação)" no meio, entre
"Pedir para jogar" e "Desempenho". No PC ele passa da altura do palco; no celular ocupa a tela inteira e a última linha
encosta na barra de baixo. Quem abre o menu só para mexer no volume e fecha conta como "menu largado", o que explica boa
parte do "chamada › video" das estatísticas: o volume da transmissão não tem outro lugar.
**Causa:** `public/stage.js:330` (lista do `oncontextmenu` do bloco da transmissão); a barrinha do bloco (Parar de
assistir, controle, clipes, tela cheia, …) não tem volume.
**Como deixar bom:** botão de alto-falante na barrinha do bloco da transmissão (ao lado da tela cheia), que abre só o
controle de volume novo num balão (o mesmo `.volctl.k-screen`). No menu, três grupos: Volume · Silenciar transmissão ·
Silenciar beto | Tela cheia · Janela flutuante · Parar de assistir | Desenhar · Clipes · Pedir para jogar · Destacar para
todos; e por último "Detalhes técnicos ›" (Desempenho, Ver qualidade) e, separado, "Encerrar a transmissão" (moderação).
Mexer no volume pode contar como "escolheu" para a estatística (`state.js:469`), senão ela continua culpando o menu.

### V30 · Menu da pessoa na chamada: comprido, Maiúsculas Misturadas e "Mutar"  — impacto médio · esforço P
**Onde:** clique direito no bloco da câmera (`r3-e-pc-menu-cam.png`, `r3-e-cel-menu-cam.png`).
**O que está errado:** 20 linhas. "Iniciar Ligação", "Silenciar Soundboard", "Desativar Vídeo", "Convidar para Servidor",
"Adicionar Amizade" com letra maiúscula em toda palavra, enquanto o resto do app escreve normal ("Silenciar para mim").
"Mutar para o servidor" continua com "Mutar", que a rodada anterior trocou por "Silenciar" no outro menu. Só dois itens têm
ícone, os outros não. No PC o último item ("Encerrar a transmissão") encosta no pé da janela; no celular as últimas linhas
batem no texto da barra de baixo (Servidores, Amigos, …), que aparece misturado com "Ensurdecer para o servidor".
**Causa:** `public/usermenu.js:198,210,212,213,217` (e repetidos em 238,240,245); `public/mod.js:58`; no celular, o menu
não desconta a barra de baixo (`public/mobile.css:104`, `#mnav` com 56 px) ao calcular a altura.
**Como deixar bom:** escrever como frase ("Ligar para beto", "Silenciar o soundboard de beto", "Esconder o vídeo",
"Convidar para um servidor", "Adicionar amigo", "Silenciar para todos no servidor", "Ensurdecer para todos no servidor").
Sem ícone em nenhum item, ou em todos (tirar os dois soltos). No celular, `max-height: calc(100dvh - 56px - 24px)` com
rolagem dentro do menu, e o controle de voz fica no topo, fixo.

### V31 · Configurações: cartões com ilustração vazia e dois desenhos de slider  — impacto médio · esforço M
**Onde:** Voz e vídeo (`r3-e-pc-cfg-voz.png`, `r3-e-pc-cfg-voz-baixo.png`), Soundboard (`r3-e-pc-cfg-soundboard.png`,
`r3-e-cel-cfg-soundboard.png`).
**O que está errado:**
- "Filtro de ventilador", "Proteção por voz", "Só a minha voz" e "Silenciar sons do soundboard" são cartões de 230 px com
  uma caixa escura grande e um ícone pequeno no meio, sozinhos na linha (o resto da linha vazio). Ligados, ganham borda
  verde. Parece um painel montado de peças, não uma lista de opções.
- Os sliders das Configurações são o modelo antigo (trilho fino cinza, preenchimento azul, número à direita, rótulo
  "VOLUME DO MICROFONE" em maiúsculas); os da chamada já são o modelo novo (mais sóbrio, com 0 · 50 · 100 · 200 · 400).
  O mesmo "volume" tem duas caras dependendo de onde se abre.
- "EQUILIBRADO (50)" em maiúsculas e negrito ao lado do slider grita mais que o título da seção.
**Causa:** `public/ui.js:34-39` (`toggleCards` sempre com `.ch-prev`), `public/ux.css:360,366` (grade de 170 px e borda
verde no `.on`); `public/ui.js:65-68` + `public/extra2.css:21` (`.sl` antigo) contra `public/features.css:159-161`
(`.volctl` novo).
**Como deixar bom:** opção sozinha vira linha normal de configuração (`row(título, explicação, chave)`), como "Cancelar
também o som do app" logo abaixo; o cartão com ilustração fica só onde há escolha entre 3–4 modos (Supressão de ruído).
Borda do ligado em `var(--divider)` e só a chavinha verde. Os volumes das Configurações passam a usar o mesmo componente
do menu (`.volctl`), com o rótulo em caixa normal ("Volume do microfone") e o valor em `var(--text)` peso 600.

### V32 · Soundboard: "+ Atalho" minúsculo, em fonte de código, solto embaixo do som  — impacto médio · esforço P
**Onde:** Configurações → Soundboard (`r3-e-pc-cfg-soundboard.png`, `r3-e-cel-cfg-soundboard.png`).
**O que está errado:** embaixo de cada som há um "+ Atalho" com 18 px de altura, 11 px, em fonte de programação, sem
borda, fora do quadrado do som. É difícil de acertar: o clique que erra por pouco cai no vão de 10 px entre as linhas da
grade, que é o `div.sbp-grid` das estatísticas. O "🔈 100%" dentro do som parece um controle de volume, mas é só texto
(o volume fica no lápis, que no PC só aparece passando o mouse).
**Causa:** `public/ux.css:1493-1494` (`.sbp-keyrow` com `margin-top: 4px`; `.sbp-key` 11 px em `--font-code`, `padding: 2px 8px`),
`ux.css:490` (`gap: 10px`), `ux.css:503-504` (lápis com `opacity: 0`).
**Como deixar bom:** levar o atalho para dentro do cartão do som, como uma linha de rodapé de 28 px (fonte normal 12 px,
ícone de teclado, "Definir atalho" / "Ctrl + Q"), com o cartão inteiro tendo o mesmo fundo; o vão da grade cai para 8 px e
não sobra área morta entre som e atalho. O lápis fica sempre visível em `var(--text-muted)` (como já é no toque), e o
"100%" só aparece quando for diferente de 100%.

### V33 · Ficha no celular: cabeçalho esmagado e nome repetido  — impacto médio · esforço P
**Onde:** mesa → tocar na ficha (`r3rpg-cel-ficha.png`).
**O que está errado:** a janela tem "Bruk" no título e de novo ao lado do retrato. Ali ao lado, "Apresentar" e "Editar"
ocupam a linha toda e sobram 60 px para o texto: lê-se "Brul", "Mei…" e "★ I…" (a Inspiração some).
**Causa:** `public/features.css:2896` (`.rpg-sheet-head` em uma linha só, sem quebra) e `public/rpg.js:792-799`.
**Como deixar bom:** abaixo de 520 px, `.rpg-sheet-head { flex-wrap: wrap }` com os dois botões descendo para uma linha
própria (ícone + texto, 50% cada); ou só ícones (40 px) no canto. Tirar o nome do lado do retrato quando ele já é o título
da janela (fica raça · classe · nível e a Inspiração).

### V34 · Título da mesa cortado: "Mesa de …" e "M.."  — impacto baixo · esforço P
**Onde:** topo da mesa (`.testshots/rpg/04-combate-mestre.png` "Mesa…", `r3rpg-cel-mesa.png` "Mesa de …",
`r3-e-cel-menu-video.png` "M..").
**O que está errado:** o nome "Mesa de RPG" é o primeiro a encolher quando entram as abas e a coroa do mestre. Sobra um
"M.." que não diz nada, ao lado de um ícone que já diz que é a mesa.
**Causa:** `public/features.css:2732` (`.rpg-title b` com reticências e sem largura mínima).
**Como deixar bom:** em espaço curto, esconder o texto e deixar só o ícone do dado (com o nome na dica), em vez de cortar:
`@container (max-width: 520px) { .rpg-title b { display: none } }` ou mostrar o nome da campanha, se houver, no lugar de
"Mesa de RPG". A coroa "Você é o mestre" vira só a coroa com dica.

### V35 · Painel "Voz conectada" cobre o fim da lista de canais  — impacto médio · esforço P
**Onde:** em chamada, lista lateral (`r3-e-pc-menu-video.png`, `r3-e-pc-menu-cam.png`, `r3-c-pc-rpg-rolou.png`).
**O que está errado:** com o Bora aberto no topo da lista, o painel "Voz conectada" (fixo embaixo) fica por cima da última
linha: "beto · AO VIVO" aparece cortado pela metade atrás do painel, sem sombra que mostre que dá para rolar.
**Causa:** não confirmada no CSS; a lista (`#side-list`) não reserva no fim a altura do painel de voz.
**Como deixar bom:** `padding-bottom` na lista igual à altura do painel (~110 px) quando há chamada, e um esmaecido
de 16 px no topo do painel (`linear-gradient` de `var(--bg-sec)` para transparente) para avisar que a lista continua.
