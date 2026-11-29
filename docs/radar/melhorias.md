# Radar: melhorias e otimizações
Rodada de 2026-11-29 (3ª) · foco: estabilidade da voz e da conexão, e se os números das estatísticas medem o que
parecem medir (gira em relação à rodada anterior, que olhou o código novo da noite) · olhou: as estatísticas de 23–29/11
que o dono passou (24 `ice_failed`, 205 reconexões, 36% de chamadas ruins por oscilação e vídeo, "Soundboard em espera"
97 vezes), `public/voice.js` (entrada no SFU, recuperação da mídia, túnel), `public/gateway.js` (pings e reconexão),
`public/callqual.js` (nota da chamada), `public/soundboard.js`, `public/ux.js`, `server/ux.js`, `server/sblimit.js`,
`desktop/main.js` (atalhos globais), o código novo de `bbbf855` (moderação encerra transmissão) e `b853b13`.
Rodei `node scripts/callqual-unit-test.mjs` (passa, 0,09 s). Nada foi medido com chamada de verdade nesta rodada:
onde aparece número sem ser contagem no código, é estimativa e está dito.

M7–M14 da rodada anterior já foram feitos e estão em `decisoes.md`.

## Top 3 (comece por aqui)
- M15 · "Falhas na voz: ice_failed" conta quedas no meio da chamada, os dois canais e cada nova tentativa (o 24 não quer dizer 24 pessoas sem entrar)
- M16 · As 205 reconexões chegam sem motivo: não dá para separar celular dormindo de queda de verdade
- M17 · "Soundboard em espera" aparece em vermelho a cada clique, e nada no soundboard mostra a espera

## Itens

### M15 · "Falhas na voz: ice_failed" conta quedas no meio da chamada, os dois canais e cada tentativa — impacto alto · esforço P · risco baixo
**O que é:** o painel diz "Falhas na voz — por que não conectou", mas o `ice_failed` é contado sempre que um canal de
mídia cai, mesmo no meio de uma chamada que já funcionava, mesmo quando a voz volta sozinha ou passa pelo túnel. Uma
pessoa com a internet ruim por alguns minutos sozinha gera dezenas. Os 22 de 25/11 podem ser uma ou duas pessoas.
**Evidência:**
- `public/voice.js:630` — `if (st === 'failed') track('voice_fail', 'ice_failed')` roda para cada mudança de estado de
  cada canal. São dois canais por pessoa (envio e recebimento, `voice.js:645`): uma queda conta 2.
- `voice.js:703-713` — depois de cair, o app reinicia o ICE até 2 vezes (cada uma pode cair de novo e contar mais um) e
  depois refaz a mídia inteira (`mediaReconnect`, `:716-733`), que repete sem fim com espera de até 30 s: cada volta que
  falha conta de novo.
- `voice.js:682` — antes de ter conectado alguma vez, um `failed` manda a voz para o túnel; a chamada funciona, mas o
  `ice_failed` já foi contado (e o túnel conta à parte em `voice_tunnel`, `:747`).
- `public/uxstats.js:278` mostra tudo como "Por que não conectou"; `server/ux.js:98` descreve `voice_fail` como "não
  conseguiu entrar na voz".
- Parecido na nota da chamada: `voice.js:629` chama `this._cq?.drop()` em `disconnected` e de novo em `failed`. O
  `drop()` (`public/callqual.js:173`) só junta as duas se vierem a menos de 5 s; no Chromium o `failed` costuma vir bem
  depois do `disconnected` (estimativa: dezenas de segundos), então uma queda só vira 2 e a chamada já cai para "ruim"
  (`callqual.js:183`, `drops >= 2`).
**Proposta:** (1) contar `voice_fail ice_failed` uma vez por entrada na sala, e só se nunca conectou (`!sfu.ever`) e o
túnel não salvou (dá para usar a opção `once` que o `track` já tem, como em `ux.js:74`). (2) Queda no meio da chamada já
tem evento próprio (`voice_reconnect`, `:724`); deixar só ele. (3) No `drop()`, uma queda só até o canal voltar a
`connected`. Escrever no `PROXIMOS-PASSOS.md` que o número de antes não se compara com o de depois.
**Como conferir:** no `scripts/voice-recover-unit-test.mjs` (ou um teste novo), simular `failed` nos dois canais, dois
reinícios que falham e um `mediaReconnect`: hoje sai mais de 2 `voice_fail`; depois, nenhum (já tinha conectado). Entrada
que nunca conecta e vai para o túnel: 0 `voice_fail` e 1 `voice_tunnel`. Entrada que não conecta nem pelo túnel: 1.

### M16 · As 205 reconexões chegam sem motivo — impacto alto · esforço P · risco baixo
**O que é:** o app sabe por que a conexão caiu (não respondeu ao ping, não abriu em 6 s, PC dormiu, rede trocou, código
de fechamento), mas manda para as estatísticas só "caiu e voltou". Celular que foi para o bolso e PC que dormiu entram
junto com queda de rede de verdade, e não dá para saber se 205 é muito ou normal.
**Evidência:** `public/gateway.js:210` — `track('ws_reconnect', restarting ? 'restart' : '')`. O motivo existe em
`closeWhy` (`:166`, preenchido em `:173`, `:184`, `:191`, `:221`, `:235`), mas só vai para o registro da captura de tela,
e só se a pessoa estiver transmitindo (`:208`). O servidor só aceita `''` ou `'restart'` (`server/ux.js:106`). O painel
mostra tudo que não é atualização como "Queda de rede ou do servidor" (`public/uxstats.js:277`). O servidor também sabe o
lado dele (`server/index.js:1452`, "não respondeu ao ping em 30 s"), mas só escreve no log quando a pessoa está em chamada
(`:1445`). Com a aba escondida e fora da voz o app nem faz ping (`gateway.js:168`), então quem volta ao celular depois de
horas conta como uma queda, e o "tempo sem conexão" (`timing('ws_offline')`, `:210`) pega essas horas.
**Proposta:** mandar um código curto no lugar do `''`: `ping` (2 pings sem resposta), `open` (não abriu em 6 s), `wake`
(voltou à janela depois de 30 s escondida), `net` (a rede trocou), `c1006`/`c1001`/… (código de fechamento) e `hidden`
(caiu com a página escondida e sem chamada). Aceitar esses códigos em `server/ux.js:106` e dar nome a eles no painel.
Não somar o tempo sem conexão dos `hidden` no `ws_offline`.
**Como conferir:** `scripts/ux-test.mjs` aceita os códigos novos e recusa um inventado. Na próxima semana o quadro
"Conexão" mostra a divisão; o que importa acompanhar são `ping`, `open` e `c1006` com a página à vista.

### M17 · "Soundboard em espera" aparece em vermelho a cada clique — impacto médio · esforço P · risco baixo
**O que é:** quando alguém estoura o limite de sons, cada clique ou atalho durante a espera mostra um aviso vermelho
de erro. O soundboard aberto não mostra que está em espera nem quanto falta, então a pessoa continua clicando. Foi o
erro mais visto da semana (97), mas não é erro: é o limite funcionando.
**Evidência:** `public/soundboard.js:57` — `toast(\`Soundboard em espera: volta em ${sbWait()} s.\`, true)` a cada
`trigger` durante a espera; o `true` deixa o aviso vermelho e faz `public/ux.js:85` contar como `error_shown`. O aviso do
começo da espera (`soundboard.js:52`) também vai em vermelho. `sbWait` só é usado nessa linha: os botões do soundboard não
mudam durante a espera. Os atalhos globais do app desktop (`desktop/main.js:289-292`) chamam o mesmo `trigger` e não têm
filtro de tecla segurada como o atalho dentro do app tem (`soundboard.js:139`, `!e.repeat`). Não conferi se o Windows
repete o atalho global com a tecla segurada; se repetir, segurar Alt+1 gera um aviso por repetição.
**Proposta:** enquanto durar a espera, o soundboard aberto mostra "Em espera: volta em 8 s", com os botões apagados e
contagem regressiva. Os cliques na espera não mostram aviso novo, ou mostram um por espera, não vermelho e sem contar como
erro. O aviso do começo ("Calma aí!") pode continuar, mas como aviso comum. Se o atalho global repetir, ignorar disparos do
mesmo som a menos de 300 ms.
**Como conferir:** num teste do soundboard, chamar `sbLimited({ secs: 10 })`, clicar 5 vezes: hoje são 5 avisos
vermelhos e 5 `error_shown`; depois, no máximo 1 aviso, nenhum `error_shown`, e o contador aparece no soundboard. Na
semana seguinte, "Soundboard em espera" sai da lista de erros.

### M18 · A oscilação (jitter) vem do pior fluxo, inclusive de quem está calado — impacto médio · esforço P · risco baixo
**O que é:** a nota da chamada pega a maior oscilação entre todas as vozes que chegam, sem o filtro de "alguém está
falando" que a perda usa. Quem está mutado manda poucos pacotes, e uma conta feita com poucos pacotes oscila à toa. Pode
ser parte dos 36% de chamadas "ruins por oscilação" com perda e atraso bons. É hipótese: precisa medir.
**Evidência:** `public/callqual.js:93` — a perda só entra com `dr >= MIN_RX` (100 pacotes em 5 s, "alguém falando",
`:38`). A oscilação, logo abaixo (`:99`), entra com `dr > 0` (basta 1 pacote) e com `Math.max` entre todos os fluxos,
inclusive o som da transmissão. Com 30 ms o momento já é "médio" (`:41`), e 20% de momentos médios já deixam a chamada
média (`:183`). O teste `scripts/callqual-unit-test.mjs:18` só tem um fluxo de voz com oscilação fixa de 4 ms: o caso
"um calado com oscilação alta" não é testado.
**Proposta:** antes de mudar, cruzar no painel as faixas de `call_net jitter` com as de `conceal` (picote). Se a oscilação
está alta e o picote baixo, quase ninguém ouviu problema e o número está exagerado. Depois: oscilação só dos fluxos com
`dr >= MIN_RX`, como a perda. Opcional: guardar também o atraso médio do buffer de recepção (`jitterBufferDelay /
jitterBufferEmittedCount`), que mostra quanto a oscilação atrasou o que se ouve.
**Como conferir:** caso novo no `callqual-unit-test.mjs`: um fluxo falando (300 pacotes, 5 ms) e um calado (20 pacotes,
80 ms) dão nota boa; dois fluxos falando, um com 80 ms, dão média. `call-quality-test.mjs` (12% de perda) continua
passando. Na semana seguinte, comparar a fatia de "ruim por oscilação".

### M19 · Encerrar a transmissão pela moderação pode derrubar a próxima transmissão — impacto baixo · esforço P · risco baixo
**O que é:** quando a moderação encerra a tela de alguém, o servidor espera 6 s e, se a pessoa ainda estiver
transmitindo, fecha a transmissão ele mesmo. Se o app obedeceu e a pessoa começou outra transmissão nesses 6 s (o recurso
deixa transmitir de novo), a nova é cortada, a câmera cai junto e a pessoa não recebe nenhum aviso.
**Evidência:** `server/index.js:545-554` — `modStopStream` só confere `st?.screen` depois de 6 s. Não guarda qual
transmissão recebeu a ordem, e `st.screen` volta a `true` com a nova (`server/index.js:1345`). `sfuDropVideo` derruba
todo o vídeo da pessoa, câmera inclusive (o comentário em `:542-544` diz isso). Na rota (`server/routes/guilds.js:164-169`)
o pedido é aceito de novo a cada clique e cada um cria outro timer.
**Proposta:** guardar no estado da voz um número que aumenta a cada transmissão nova (ou a hora em que começou). O timer
só fecha se ainda for a mesma transmissão que recebeu a ordem. Se o app obedeceu (`screen` virou `false` antes dos 6 s),
cancelar o timer.
**Como conferir:** em `scripts/voice-mod-test.mjs`, a moderação encerra, o app da pessoa para e começa outra transmissão
2 s depois: aos 8 s a transmissão nova continua no ar e a câmera também. O caso "app não obedece" continua fechando em 6 s.
