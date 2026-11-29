# Radar: melhorias e otimizações
Rodada de 2026-11-29 (2ª, revisão da noite) · foco: código novo desta noite (commits 977ff5c..HEAD) · olhou:
`git diff 977ff5c..HEAD -- server public`, os módulos novos `server/{voicewatch,reminders,scheduled,drafts}.js` e
`public/{voicewatch,reminders,scheduled,quiet}.js`, mudanças em `server/routes/messages.js`, `server/routes/account.js`,
`server/events.js`, `server/push.js`, `public/{composer,unread,state,chat,gateway,inbox}.js`, CSS dos avisos
flutuantes, `PRIVACIDADE.md` e o que cobrem os testes `scripts/drafts-test.mjs` e `scripts/reminders-test.mjs`.
Nada foi medido em tempo de execução nesta rodada: onde aparece número, é contagem lida no código ou estimativa (está dito).

## Top 3 (comece por aqui)
- M7 · Rascunho já enviado "volta" quando o campo do outro aparelho estava com o cursor (alta)
- M8 · Lembretes e salvas continuam mostrando a mensagem depois que a pessoa perde acesso ao canal (alta, privacidade)
- M10 · "Ignorar" só vale ao vivo: depois de recarregar, as mensagens do ignorado voltam a contar e a marcar (média)

## Itens

### M7 · Rascunho já enviado volta quando o outro aparelho estava com o cursor no campo — impacto alto · esforço P · risco baixo
**O que é:** escreveu no PC, terminou e mandou pelo celular; quando o PC perde o foco (Alt+Tab, trocar de canal), ele
manda o texto velho de novo para o servidor, e o rascunho já enviado reaparece no campo do celular.
**Evidência:** `public/composer.js:44` — `applyDraft` só troca o texto do campo se `document.activeElement !== ta`. No PC
o cursor costuma ficar no campo (e continua lá com a janela minimizada), então o aviso "rascunho vazio" que chega do
celular apaga a cópia do `localStorage` (`composer.js:42`), mas o campo continua com "abc". Na próxima saída do campo,
`flushDraft` (`composer.js:58-60`, `blur` em `:70`) chama `saveDraft` (`:24-25`): como a cópia local foi apagada, o texto
"mudou", ganha `at: Date.now()` novo e sobe com `PUT /api/drafts` (`:39`). O servidor aceita por ser mais novo
(`server/drafts.js:301-302`) e manda `DRAFT` para o celular, que repõe o texto. O teste `scripts/drafts-test.mjs:20` tira
o foco do segundo aparelho de propósito, então esse caso não é coberto.
Junto, o "quem é mais novo" é decidido pelo relógio de cada aparelho (`server/drafts.js:299-301`, `composer.js:54`): um
PC com o relógio uns segundos atrasado tem as mudanças dele recusadas como "fora de ordem", inclusive o "apagar ao enviar".
**Proposta:** (1) guardar no campo o último texto sincronizado (`ta._synced`); se o campo focado ainda tem exatamente esse
texto (a pessoa não digitou nada desde então), aplicar o rascunho de fora mesmo com foco; se digitou, manter o local.
(2) `saveDraft` não deve subir de novo um texto igual ao último que veio do servidor. (3) No servidor, usar a hora de
chegada (`now()`) em vez do `at` do aparelho para decidir a ordem.
**Como conferir:** no `drafts-test.mjs`, deixar o campo do PC focado, enviar pelo CEL, disparar `blur` no PC e conferir
que `GET /api/drafts` continua vazio e o campo do CEL também; repetir com `Date.now` do PC atrasado 10 s.

### M8 · Lembretes e salvas mostram a mensagem depois de perder acesso ao canal — impacto alto · esforço P · risco baixo
**O que é:** quem salvou (ou pediu lembrete de) uma mensagem e depois saiu do servidor, foi expulso ou perdeu o cargo que
dava acesso ao canal continua vendo a mensagem, e as edições dela, na Caixa de entrada → Lembretes.
**Evidência:** `server/reminders.js:129` — `listOf` lista tudo da pessoa e `obj()` (`:123-127`) monta `messageObj` da
mensagem atual, sem conferir `canAccessChannel`. A conferência só existe no disparo (`:165-166`) e só para lembretes com
horário: as salvas (`saved=1`, até 500 por pessoa, `:110`) nunca passam por ela, nem os que já chegaram (ficam 7 dias).
Cenário: Eva salva uma mensagem do #staff; tiram o cargo dela; o autor edita a mensagem; `GET /api/reminders` devolve o
texto novo, com reações e prévia da resposta. O teste `scripts/reminders-test.mjs:32` só cobre quem nunca teve acesso.
**Proposta:** em `obj()`, buscar o canal e, se `!canAccessChannel(uid, ch)`, devolver o item sem `message` (o app já
mostra "A mensagem foi apagada.", `public/inbox.js:125`; dá para trocar por "Você não tem mais acesso"). Opcional:
apagar esses itens numa varredura de vez em quando.
**Como conferir:** em `reminders-test.mjs`, salvar como Ana, tirar Ana do servidor, editar a mensagem como Beto e conferir
que a lista de Ana não traz o texto.

### M9 · Lembrete manda o texto da mensagem para o ntfy — impacto médio · esforço P · risco baixo
**O que é:** o aviso no celular do "Me lembre disso" leva até 160 letras da mensagem lembrada, inclusive de DM comum,
por um servidor de terceiros (ntfy.sh, por padrão). Os outros avisos do celular levam só "quem, o jogo, a sala".
**Evidência:** `server/reminders.js:172-173` — `body: where + ': ' + texto.slice(0, 160)`; só a DM protegida (E2EE) fica de
fora. `server/push.js:12` diz que o conteúdo é curto (quem, jogo, sala) e `server/push.js:17` usa `https://ntfy.sh` sem
`NTFY_URL`. O ntfy guarda a mensagem por algumas horas e quem tiver o tópico lê. `PRIVACIDADE.md` não fala dos avisos de
celular da pessoa (só do webhook do administrador, linha 41).
**Proposta:** no celular mandar só "Lembrete: mensagem de Fulano · #canal" (ou o recado que a própria pessoa escreveu),
sem o texto; quem quiser o texto liga uma opção. Acrescentar uma linha em `PRIVACIDADE.md` sobre o que vai para o ntfy.
**Como conferir:** `scripts/reminders-test.mjs:49` passa a esperar que `x.message` não contenha o texto ("boss").

### M10 · "Ignorar" só vale ao vivo; ao recarregar, o ignorado volta a contar e marcar — impacto médio · esforço M · risco médio
**O que é:** a promessa é "sem som, aviso, menção nem não lida", mas isso só é feito no app, para mensagens que chegam com
ele aberto. Ao abrir o app de novo, ou num aparelho que estava fechado, as mensagens da pessoa ignorada contam como não
lidas e as menções/respostas dela aparecem na Caixa de entrada.
**Evidência:** o servidor não sabe de `prefs.ignored` (só o app usa: `public/state.js:370`, `public/gateway.js:586,595`).
As não lidas do READY (`server/index.js:803-806`) e da rota nova `/unread` (`server/routes/messages.js` em
`POST /api/channels/:id/unread`) contam toda mensagem dos outros. `saveMentions` grava a menção para a caixa de entrada; e
desde esta noite toda resposta marca o autor da original por padrão (`server/routes/messages.js:201`), então cada resposta
da pessoa ignorada a uma mensagem sua vira menção guardada.
**Proposta:** no servidor, ler `ignored` das preferências de quem recebe (já existe `prefsOfUser`) e: pular essa pessoa em
`saveMentions`/no reply-ping; tirar os autores ignorados da contagem do READY e do `/unread` (`AND m.author_id NOT IN
(SELECT value FROM json_each(?))`). Fazer a contagem continuar pelo índice `(channel_id, id)`, medindo antes e depois
com `scripts/load`.
**Como conferir:** estender `scripts/ignore-test.mjs`: Ana ignora Beto, fecha o app, Beto manda e responde Ana; ao abrir,
nada de não lida nem menção.

### M11 · Lista de lembretes pesada e reenviada inteira a cada clique — impacto médio · esforço M · risco baixo
**O que é:** cada vez que a pessoa salva, tira ou recebe um lembrete, o servidor remonta a lista toda, com a mensagem
completa de cada item, e manda para todos os aparelhos; a aba Lembretes desenha todas de uma vez.
**Evidência:** `server/reminders.js:129-130` — `listOf` faz, por item, a busca da mensagem e do canal e chama `messageObj`
(reações, resposta, enquete/clipe: 3 a 5 consultas, `server/index.js:342-356`). Com o teto de 500 salvas + 100 pendentes
(`:110`) são até ~600 itens, ~2–3 mil consultas e, por estimativa (~1 KB por mensagem), ~0,5 MB por evento `REMINDERS`,
mandado em `:143`, `:154`, `:159`, `:166` e `:170` (no disparo, uma vez por lembrete que chega). No app,
`public/inbox.js:118-130` cria um `msgEl` por item, sem paginação, e `remindersChanged` (`:82`) redesenha a aba a cada evento.
**Proposta:** eventos pequenos (`REMINDER_ADD` / `REMINDER_REMOVE` com um item só) em vez da lista inteira. A lista completa
só no `GET` ao abrir. Na aba, desenhar as 30 primeiras salvas e "Mostrar mais".
**Como conferir:** criar 300 salvas num teste e medir o tamanho do `REMINDERS` e o tempo de `POST /api/reminders` antes e
depois; no navegador, contar os elementos da aba aberta.

### M12 · Mensagem agendada marca o canal como lido e ignora o "@ Desligado" — impacto médio · esforço P · risco baixo
**O que é:** quando a agendada sai sozinha às 9h, o canal fica como lido em todos os aparelhos, mesmo que a pessoa nem
tenha visto o que chegou antes. E se ela tinha desligado o "@" da resposta, a resposta agendada avisa o autor do mesmo jeito.
**Evidência:** `server/scheduled.js:257` chama `sendAs` com `{ content, reply_to }`. `sendMessage` grava o lido até a nova
mensagem (`server/routes/messages.js:197`) e manda `READ_STATE latest:true` para todos os aparelhos (`:209`), o que faz
sentido no envio à mão, mas não num envio automático. `reply_ping` não é guardado em `scheduled_messages`
(`server/scheduled.js:201-203`) nem mandado pelo app (`public/scheduled.js:41`), então vale o padrão "avisa" (`messages.js:201`).
Junto: a única barreira contra agendar texto aberto numa conversa protegida fica no app, e só ao criar
(`public/scheduled.js:27`). Se a conversa virar protegida depois de agendar, o texto sai aberto.
**Proposta:** `sendAs(uid, cid, body, { auto: true })`: com `auto`, não mexer no lido nem mandar `READ_STATE`. Guardar
`reply_ping` na agendada. No `tick`, recusar com motivo se o canal for DM com chaves E2EE dos dois lados.
**Como conferir:** em `scripts/scheduled-test.mjs`, Beto manda 3 mensagens, a agendada de Ana sai e a não lida de Ana
continua 3; uma resposta agendada com `reply_ping:false` não cria linha em `mentions`.

### M13 · Avisos flutuantes se sobrepõem, mais no celular — impacto baixo · esforço M · risco baixo
**O que é:** "Bora?", sino da sala, lembrete e convite de chamada aparecem no mesmo canto com posições fixas. Com dois ou
três ao mesmo tempo, um cobre o outro.
**Evidência:** `public/features.css:3117` põe o sino a 112 px e `:3121` o lembrete a 140 px quando há outro aviso. Um cartão
tem ~70 px (estimativa: 48 px de avatar + 24 px de padding), então sino e lembrete juntos se cobrem em ~40 px. No celular
(`:3118`, `:3122`) os cartões quebram em duas linhas (~110 px), mas as regras `body:has(...)` são mais específicas que as do
`@media` e continuam valendo: o lembrete a 140 px fica em cima do sino.
**Proposta:** um só contêiner fixo (`#float-stack`, coluna com `gap`) onde os quatro avisos entram, em vez de um `top` para
cada combinação.
**Como conferir:** captura em 360 px e em 1280 px com os três avisos abertos juntos (dá para disparar pelos eventos no
`voicewatch-ui-test`).

### M14 · Timers novos: o que cresce, o que derruba o servidor e o pedido que some calado — impacto baixo · esforço P · risco baixo
**O que é:** pequenas arestas nos relógios internos criados nesta noite.
**Evidência:**
- `server/voicewatch.js:26-27`: o mapa `fired` ganha uma entrada por pessoa que recebeu aviso e nunca a perde (`pruneHits`
  existe para isso, `server/limits.js:57`). Idem `called` em `server/events.js:207`, uma entrada por evento chamado.
- `server/voicewatch.js:29` (`sweep`) e `server/scheduled.js:267,271` (a consulta do `tick` fica fora do `try`) rodam em
  `setInterval` sem proteção. `server/index.js` não tem `process.on('uncaughtException')` (só `server/voz.js:145`), então
  um erro do banco ali derruba o processo inteiro. Os lembretes (`reminders.js:177`) e o status (`account.js:64`) já
  se protegem.
- `server/voicewatch.js:66-68`: passado o limite de 6 avisos por hora, o pedido é apagado sem aviso nenhum. A pessoa
  pediu, o sininho some e ela nunca fica sabendo.
- `server/routes/account.js:50-61`: duas leituras da tabela `users` inteira a cada 20 s (`status_until`,
  `custom_status_until` sem índice). Hoje é barato; com o teste de carga (milhares de contas) vira uma varredura fixa.
**Proposta:** `pruneHits(fired, 3600e3)` e limpar `called` de eventos encerrados; envolver `sweep` e o `tick` inteiro em
`try`. Fora do limite, manter o pedido (ou mandar só o `VOICE_WATCH_FIRE` sem som). Índices parciais
`CREATE INDEX … ON users(status_until) WHERE status_until IS NOT NULL` (e o mesmo para `custom_status_until`).
**Como conferir:** `node scripts/voicewatch-test.mjs`, `scheduled-test.mjs` e `status-until-test.mjs` continuam passando;
`EXPLAIN QUERY PLAN` das duas consultas do status mostra o índice.
