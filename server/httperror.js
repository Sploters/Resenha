// Resposta de erro sem detalhes internos: último tratador do Express (server/index.js). Sem ele valia o tratador padrão do
// Express, que fora de NODE_ENV=production devolvia a pilha e os caminhos do servidor (o Dockerfile não define NODE_ENV):
// GET /%zz respondia 500 com "URIError ... at ... server/static.js" (pentest/QA). Agora a resposta é só o status e uma
// frase genérica, com ou sem NODE_ENV; o detalhe dos erros 5xx vai só para o log do servidor.
// Frases curtas que só diziam o problema ganham o que fazer (etapa 4, item 15 do polimento): quem responde com bad() continua
// escrevendo a curta, e a pessoa recebe a completa. Teste: scripts/textos-erro-unit-test.mjs
const HELP = {
  'Sem permissão': 'Sem permissão para isso. Se precisar, peça a quem administra o servidor.',
  'Sem acesso': 'Sem acesso a isso. Se for de um servidor, peça um convite a quem participa.',
  'Não encontrado': 'Não encontrado: pode ter sido apagado. Atualize a tela e tente de novo.',
  'Espere um pouco': 'Muitas tentativas seguidas. Espere um pouco e tente de novo.',
  'Arquivo muito grande': 'Arquivo muito grande para este servidor. Mande um arquivo menor ou um link.',
  'Falha no upload': 'O arquivo não chegou inteiro. Tente enviar de novo.',
  'Indisponível': 'Indisponível agora. Tente de novo em alguns minutos.',
  'Não autenticado': 'Sua sessão terminou. Entre de novo na sua conta.',
  'Erro interno': 'Erro interno do servidor. Tente de novo em instantes.',
};
export const helpful = (msg) => HELP[msg] || msg;
const TEXT = { 400: 'Pedido inválido. Atualize a tela e tente de novo.', 404: HELP['Não encontrado'], 413: 'Pedido grande demais. Mande um arquivo ou texto menor.', 500: HELP['Erro interno'] };
export function errorHandler(err, req, res, next) {
  const st = Number(err?.status || err?.statusCode), code = st >= 400 && st < 600 ? st : 500;
  if (code >= 500) console.error(`[erro] ${req.method} ${req.path}:`, err?.stack || err);
  if (res.headersSent) { req.socket?.destroy(); return; } // a resposta já começou: só fecha a conexão
  const msg = TEXT[code] || (code < 500 ? TEXT[400] : TEXT[500]);
  res.status(code);
  if (/^\/api(\/|$)/.test(req.path)) res.json({ error: msg }); // mesmo formato dos erros da API ({ error })
  else res.type('text/plain; charset=utf-8').send(msg);
}
