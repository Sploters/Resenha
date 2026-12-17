// Textos de erro (etapa 4, item 15): o que chega ao aviso está em português e diz o que fazer.
// public/errtext.js (mensagem crua do navegador e resposta sem texto) e server/httperror.js (frases curtas do servidor).
// Uso: node scripts/textos-erro-unit-test.mjs
import { plainErr, httpErrText, NET_ERR } from '../public/errtext.js';
import { helpful } from '../server/httperror.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const EN = /\b(failed|error|denied|not|could|the|is|was|cannot|undefined|null|unexpected|request|device)\b/i;
// mensagens reais que chegavam ao aviso (navegador sozinho ou no fim de uma frase nossa)
const RAW = ['Failed to fetch', 'Load failed', 'Permission denied', 'Sem acesso ao microfone: Permission denied',
  'Sem acesso ao microfone: NotAllowedError', 'Sem acesso ao microfone: Requested device not found', 'Não foi possível abrir a janela flutuante: NotSupportedError',
  'Sem acesso ao microfone: Could not start audio source', 'Não deu para baixar: The operation was aborted.', 'Não consegui enviar: signal timed out',
  'Falha ao enviar o clipe: QuotaExceededError', "Cannot read properties of undefined (reading 'id')", 'x.map is not a function', 'Unexpected end of JSON input'];
let after = 0; const before = RAW.filter(m => !/^(Failed to fetch|Load failed|Permission denied)$/.test(m)).length; // antes só essas três, sozinhas, já eram trocadas
for (const m of RAW) { const pt = plainErr(m); if (!pt || EN.test(pt)) after++; ok(pt && !EN.test(pt) && /[.!]$/.test(pt), 'em português: ' + m, pt); }
ok(plainErr('Sem acesso ao microfone: Permission denied').startsWith('Sem acesso ao microfone: o navegador não deu a permissão'), 'a nossa frase do começo fica');
ok(plainErr('Failed to fetch') === NET_ERR, 'sem rede: o texto de sempre');
ok(plainErr('Não deu para cortar no ponto exato (x is not a function); o início ficou no quadro-chave') === null, 'inglês no meio de uma frase em português: não mexe (não corta o resto)');
ok(plainErr('Sem permissão para isso.') === null && plainErr('Envio cancelado') === null, 'mensagem em português: não mexe');
// resposta sem texto (o túnel devolve uma página no 502 enquanto o servidor reinicia): antes "Erro 502"
for (const s of [502, 503, 500, 429, 413, 401, 403, 404, 418]) { const t = httpErrText(s); ok(!/^Erro \d+$/.test(t) && /tente|entre|peça|atualize/i.test(t), `resposta ${s} sem texto diz o que fazer`, t); }
// frases curtas do servidor
const SHORT = ['Sem permissão', 'Sem acesso', 'Não encontrado', 'Espere um pouco', 'Arquivo muito grande', 'Falha no upload', 'Indisponível', 'Não autenticado', 'Erro interno'];
for (const m of SHORT) { const t = helpful(m); ok(t !== m && t.length > m.length + 15 && /tente|peça|entre|mande|atualize/i.test(t), `"${m}" ganha o que fazer`, t); }
ok(helpful('Escreva a mensagem') === 'Escreva a mensagem', 'as outras ficam como estão');
console.log(`\n  inglês ou técnico no aviso: antes ${before} de ${RAW.length}, depois ${after}; respostas "Erro NNN": antes 9 de 9, depois 0; frases curtas do servidor sem o que fazer: antes ${SHORT.length}, depois 0`);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
