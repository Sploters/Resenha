# Radar: visual, design e UX
Rodada de 2026-11-29 (2ª) · foco: peças novas da noite (`noite-2026-11-29.md`) · capturas: `.testshots/radar/n-*.png` e
`.testshots/radar/n2-*.png` (prefixo `e-` = tema escuro, `c-` = claro; `pc` = 1280x800, `cel` = 390x844, `p320` = 320x640).
Roteiros: `.testshots/radar/noite-visual.mjs` e `noite-visual2.mjs` (servidor de teste isolado).

## Top 3 (maior ganho visível com menos trabalho)
- V12 · Status personalizado: o campo de texto fica espremido em 35 px ("Qua…") ao lado de "Não limpar" e "Salvar".
- V13 · Privacidade: "Rascunhos em todos os aparelhos" caiu no meio do "Apagar minhas mensagens" e parece dono dos chips dele.
- V16 · "Chamar quem falta" em amarelo sobre cinza claro: quase ilegível no tema claro.

## Itens

### V12 · Status personalizado: campo de texto espremido  — impacto alto · esforço P
**Onde:** avatar → clicar em "Adicionar status personalizado" (`n-e-pc-status-pers.png`, `n-e-cel-status-pers.png`).
**O que está errado:** a pílula ao lado do avatar agora tem campo de texto + "Não limpar" + "Salvar". O campo fica com
uns 35 px e mostra só "Qua" (do "Qual é a boa?"). Não dá para ver o que se está digitando, no PC nem no celular.
**Causa:** `public/extra2.css:127` (`.mepop .mecs` com `margin-left: 112px` para ficar ao lado do avatar) + `extra2.css:129`
(`input { flex: 1; min-width: 0 }`) + `extra2.css:922` (`.mecs-until` com 104 px fixos).
**Como deixar bom:** no modo edição (`.mecs.edit`), a pílula desce para uma linha inteira embaixo do nome
(`margin: 8px 16px 0`), com o campo ocupando a linha toda e uma segunda linha "Limpar depois de [select] [Salvar]".
Ou, no mínimo, `.mecs.edit input { min-width: 140px }` e o select vai para baixo com `flex-wrap: wrap`.

### V13 · Rascunhos no meio do "Apagar minhas mensagens"  — impacto alto · esforço P
**Onde:** Configurações → Privacidade e segurança → Suas mensagens (`n-e-pc-cfg-rascunhos.png`).
**O que está errado:** a ordem ficou "Apagar minhas mensagens [Abrir]" → "Rascunhos em todos os aparelhos [chave]" →
chips "Onde: Tudo, Conversas diretas… / Filtros / Antes: Baixar uma cópia". Os chips explicam o *Apagar*, mas agora estão
colados embaixo dos *Rascunhos*: parece que o rascunho tem filtro de período e "Baixar uma cópia".
**Causa:** `public/settings.js:465-472`: o `row('Rascunhos…')` foi inserido entre o `row('Apagar minhas mensagens')` e o
`factChips(...)` dele.
**Como deixar bom:** mover a linha dos rascunhos para depois dos chips (ou para um cartão próprio "Rascunhos", logo
abaixo, com o mesmo `section()`), deixando os chips colados no "Apagar".

### V14 · Submenus no celular abrem por cima do menu e cortam os itens  — impacto alto · esforço M
**Onde:** celular, toque longo na mensagem → Me lembre disso (`n-e-cel-msg-menu-lembre.png`, `n-e-p320-msg-menu-lembre.png`);
sala de voz → Me avise quando… (`n-e-cel-voz-menu.png`); também em Silenciar canal/servidor.
**O que está errado:** o submenu não cabe nem à direita nem à esquerda, então é colado na borda e fica por cima do menu
principal, sem borda nem sombra que separe. Lê-se "Salvar mensagem / Fica na Caixa de entr", "Marcar como não", "Me a… 2+ p…":
uma colcha de retalhos. Em 320 px o "Me lembre disso" some atrás do submenu.
**Causa:** `public/state.js:451` (o `open()` do submenu só tenta direita/esquerda e depois prende em `EDGE`).
**Como deixar bom:** em tela estreita (≤ 640 px, ou quando o submenu não couber de nenhum lado), abrir o submenu
**no lugar** do menu: mesmo cartão, primeira linha "‹ Me lembre disso" (volta ao menu), depois as opções. No PC continua
como está. Isso conserta de uma vez os 4 submenus novos (Me lembre, Me avise, Silenciar canal, Silenciar servidor).

### V15 · Denúncia já vem com "Ofensa" marcada e o recado depois erra o motivo  — impacto médio · esforço P
**Onde:** clique direito na mensagem → Denunciar… (`n-e-pc-denuncia.png`, `n-e-cel-denuncia.png`).
**O que está errado:** a janela abre com "Ofensa ou xingamento" já escolhido (borda vermelha). Quem tem pressa aperta
"Denunciar" e manda o motivo errado para a moderação. Depois, a mensagem escondida diz "Você marcou esta mensagem de X
como ofensiva" mesmo quando o motivo foi "Golpe" ou "Conteúdo impróprio".
**Causa:** `public/mod.js:165` (`let pick = 'ofensa'`), `mod.js:171` (sempre `flagMessage(m, 'toxic', …)`) e o texto em
`public/chat.js:312`.
**Como deixar bom:** nenhum motivo marcado ao abrir e o botão "Denunciar" desligado até escolher um. Na mensagem
escondida, "Você denunciou esta mensagem (Golpe, link perigoso ou fraude)." usando o rótulo escolhido.

### V16 · "Chamar quem falta" sem contraste no tema claro  — impacto médio · esforço P
**Onde:** tela Eventos, cartão do evento perto da hora, quem organiza (`n-c-pc-evento.png`; escuro: `n-e-pc-evento.png`).
**O que está errado:** no tema claro o botão é texto amarelo (#f0b232) sobre cinza claro: contraste por volta de 1,7:1,
lê-se com esforço. No escuro passa, mas é o único botão da linha com cor de texto própria, sem fundo que diga "ação".
**Causa:** `public/features.css:3165` (`.evcard .ev-call { color: var(--yellow) }`).
**Como deixar bom:** fundo amarelo suave e texto escuro nos dois temas:
`background: color-mix(in srgb, var(--yellow) 22%, transparent); color: var(--header);` com o ícone em `var(--yellow)`
(no claro, ícone `color-mix(in srgb, var(--yellow) 70%, #000)`). Mantém o destaque sem perder a leitura.

### V17 · Data e hora "cruas" nas janelas Enviar mais tarde e Me lembre disso  — impacto médio · esforço P
**Onde:** + do campo → Enviar mais tarde (`n-e-pc-agendar-janela.png`, `n-e-cel-agendar-janela.png`, `n-c-cel-agendar-janela.png`).
**O que está errado:** o campo "29/11/2026 09:43" é o controle padrão do navegador: canto reto, fundo cinza diferente
do texto acima, fonte maior e dígitos espaçados. Destoa da caixa de texto arredondada logo acima e dos chips.
**Causa:** em `public/scheduled.js:36` o campo está dentro de `div.f` (não `label.f`), então não pega o estilo de
`public/style.css:32`; não há regra para `.sched-modal input[type=datetime-local]`. O mesmo vale para "Escolher data e
hora…" do lembrete (`public/reminders.js:52`).
**Como deixar bom:** reaproveitar o estilo já feito para o Horário de silêncio (`public/extra2.css:926`, `.qt-time`):
`background: var(--bg-tert); border: 1px solid var(--divider); border-radius: var(--r-s); padding: 8px 10px; font: inherit;
color-scheme: light dark`, largura 100% no celular.

### V18 · Avisos flutuantes: dois desenhos diferentes e tampam o topo  — impacto médio · esforço M
**Onde:** aviso do sino + aviso de lembrete juntos (`n-e-pc-avisos.png`, `n-c-pc-avisos.png`, `n-e-cel-avisos.png`,
`n-e-p320-avisos.png`); aviso de pessoa (`n-e-pc-aviso-pessoa.png`).
**O que está errado:**
- O do sino tem borda azul e botões ao lado do texto; o do lembrete não tem borda de destaque e põe os botões numa
  segunda linha. Parecem de apps diferentes.
- No PC eles cobrem os botões da barra do canal (sino, fixadas, membros). No celular os dois juntos ocupam ~60% da
  tela e escondem o nome do canal.
- Com botões ao lado, a linha de baixo corta cedo: "beto, cai…" (e em 320 px até o título do lembrete).
- "beto entrou em Geral · Turma da Resenha · beto" repete o nome.
**Causa:** `public/features.css:3109-3122` (regras separadas: `#vwatch-banner` com borda própria em 3115; `#remind-banner`
com `flex-wrap` em 3120); texto em `public/voicewatch.js:71`.
**Como deixar bom:** um desenho só para os dois (e para o Bora): título + linha de baixo, botões sempre na 2ª linha
alinhados à direita, mesma borda (`color-mix(in srgb, var(--brand) 40%, var(--divider))`). No PC, começar abaixo da barra
do canal (`top: 64px`). No celular, mostrar só o mais novo e um "+1 aviso" que expande. No aviso de pessoa, tirar o nome
repetido da linha de baixo.

### V19 · Mensagem ignorada parece parte da mensagem de cima  — impacto médio · esforço P
**Onde:** canal com alguém ignorado (`n-e-cel-resposta.png`, `n-c-pc-reacoes.png`, `n-c-pc-caixa-lembretes.png`).
**O que está errado:** "Mensagem de alguém que você ignorou. Mostrar" fica na coluna do texto, sem avatar, logo abaixo da
mensagem do beto: parece um pedaço da mensagem dele ou uma resposta. Tudo em itálico, inclusive o botão "Mostrar". No
celular quebra em duas linhas. Na Caixa de entrada → Lembretes/Salvas, a mensagem que *você mesmo salvou* também aparece
recolhida.
**Causa:** `public/features.css:1581` (`.msg.flagged { padding-left: 72px; font-style: italic }`, a regra da mensagem
denunciada reaproveitada) e `public/chat.js:309-310`.
**Como deixar bom:** linha própria e mais baixa: ícone de olho riscado na coluna do avatar (`padding-left: 16px`, ícone
centrado em 40 px), texto curto "Mensagem ignorada", botão "Mostrar" sem itálico; mensagens seguidas da mesma pessoa
viram uma linha só ("3 mensagens ignoradas · Mostrar"). Em Lembretes/Salvas, mostrar a mensagem normalmente (foi
escolha sua guardá-la).

### V20 · Caixa de entrada → Lembretes: cabeçalho batendo no botão e ícones trocados  — impacto médio · esforço P
**Onde:** Caixa de entrada → Lembretes (`n-e-pc-caixa-lembretes.png`, `n2-e-cel-caixa-lembretes.png`, vazio:
`n-e-pc-caixa-lembretes-vazia.png`).
**O que está errado:**
- No celular a linha "hoje às 09:48 · ver se a turma topou · #geral · Turma da Resenha" passa por baixo do botão ✕
  ("Turma [✕] Resenha").
- O recado do lembrete ("ver se a turma topou"), que é o mais importante, está em cinza pequeno no meio da linha.
- "Salva" usa o ícone de alfinete, o mesmo de "Fixar mensagem"; o botão é ✕ num item e ✓ no outro.
- No celular as abas cortam em "P…" (Pedidos/Promoções somem sem sinal de que dá para rolar), e a aba "Caixa" da barra
  de baixo não acende com a caixa aberta.
- O vazio diz "Clique direito numa mensagem", que não existe no celular.
**Causa:** `public/features.css:3124` (`.ib-rdone` absoluto em `top: 6px; right: 6px` sem reservar espaço no `.ib-why`);
`public/inbox.js:122-124` (ícone `pin`, recado no meio da linha) e `inbox.js:130` (texto do vazio).
**Como deixar bom:** `.ib-rem .ib-why { padding-right: 44px }`; recado numa linha própria em `var(--text)` acima da
mensagem; ícone de marcador ("bookmark") para Salvas; no celular, esmaecer a borda direita das abas e acender "Caixa"; texto
do vazio "Toque e segure numa mensagem…" no celular.

### V21 · Status com prazo: 12 botõezinhos sem dizer o que são  — impacto médio · esforço P
**Onde:** avatar → Status (`n-e-pc-status.png`, `n-e-cel-status.png`).
**O que está errado:** Ausente, Não perturbe e Invisível ganharam cada um "30 min · 1 h · 8 h · 24 h", sem rótulo. Quem
chega não sabe se "1 h" é "daqui a 1 h" ou "por 1 h". São 12 pílulas de ~20 px de altura (pequenas para o dedo) e o
painel ficou tão alto que no PC encosta no pé da janela.
**Causa:** `public/extra2.css:919-921` (`.stat-times button { font-size: 11px; padding: 2px 8px }`).
**Como deixar bom:** escrever "por" antes das pílulas ("por 30 min · 1 h · 8 h · 24 h") e mostrar as pílulas só no status
sob o mouse/selecionado (os outros ficam numa linha só). Altura mínima 26 px no PC e 32 px no celular. Ao escolher, o
item do menu mostra "Não perturbe · até 10:45".

### V22 · Menu da mensagem comprido e sem grupos  — impacto médio · esforço M
**Onde:** clique direito na mensagem (`n-e-pc-msg-menu.png`, `n-e-cel-msg-menu.png`).
**O que está errado:** com as novidades da noite o menu chegou a 18 itens e ocupa a altura inteira da tela, no PC e no
celular. Só há divisória antes de "Marcar como spam" e de "Apagar". "Me lembre disso", "Salvar mensagem", "Guardar como
pérola" e "Marcar como não lida" estão espalhados entre "Copiar link" e "Encaminhar". As reações rápidas que existem na
barrinha do PC não aparecem no menu, que é onde o celular reage.
**Causa:** `public/msgactions.js:60-83` (lista sem `'-'` entre grupos).
**Como deixar bom:** no topo, uma fileira com os 3 emojis mais usados + "mais" (como a barrinha do PC). Depois grupos
separados por `'-'`: Responder · Mencionar · Encaminhar | Copiar texto · Copiar link | Me lembre · Salvar · Guardar como
pérola · Marcar como não lida | Traduzir · Fixar · spoilers | Spam · Denunciar | Apagar. Assim os itens são os mesmos,
mas a pessoa acha cada um.

### V23 · Textos curtos que confundem: "@ Ligado", "até 04:00" e "Ignorar"  — impacto baixo · esforço P
**Onde:** faixa "Respondendo a" (`n-e-pc-resposta.png`); menu da sala de voz (`n-e-pc-voz-menu.png`); menu da pessoa
(`n2-e-pc-pessoa-menu.png`).
**O que está errado:**
- "@ Ligado" em azul no canto da faixa parece um status, não um botão. Quem não veio do Discord não entende que isso
  decide se o beto recebe aviso (e agora o padrão mudou para avisar).
- "Me avise quando… · Uma vez só, até 04:00" às 8 h da manhã: falta "amanhã". O aviso de confirmação repete "até 04:00".
- No menu da pessoa ficam lado a lado "Ignorar", "Bloquear" e "Mute" (em inglês), e só o Ignorar explica o que faz.
  Além disso, "Ignorar" já é o nome do botão que recusa pedido de amizade (Caixa → Pedidos, Amigos).
**Causa:** `public/composer.js:164` e `public/features.css:3147-3148`; `public/voicewatch.js:34` (`untilTxt` só com a hora)
e `voicewatch.js:40,51`; `public/usermenu.js:154`.
**Como deixar bom:** na faixa, "Avisar beto" com uma chavinha (ligada/desligada) e dica no mouse. No sino, "até amanhã,
4h" quando a hora for do dia seguinte. No menu da pessoa, uma linha de explicação também em "Bloquear" ("Não fala mais
com você") e "Mute" virando "Silenciar na call" ("Só você deixa de ouvir"); no pedido de amizade, trocar "Ignorar" por
"Recusar".
