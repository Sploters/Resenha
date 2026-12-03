// Resposta de erro sem detalhes internos: último tratador do Express (server/index.js). Sem ele valia o tratador padrão do
// Express, que fora de NODE_ENV=production devolvia a pilha e os caminhos do servidor (o Dockerfile não define NODE_ENV):
// GET /%zz respondia 500 com "URIError ... at ... server/static.js" (pentest/QA). Agora a resposta é só o status e uma
// frase genérica, com ou sem NODE_ENV; o detalhe dos erros 5xx vai só para o log do servidor.
const TEXT = { 400: 'Pedido inválido', 404: 'Não encontrado', 413: 'Pedido grande demais', 500: 'Erro interno do servidor' };
export function errorHandler(err, req, res, next) {
  const st = Number(err?.status || err?.statusCode), code = st >= 400 && st < 600 ? st : 500;
  if (code >= 500) console.error(`[erro] ${req.method} ${req.path}:`, err?.stack || err);
  if (res.headersSent) { req.socket?.destroy(); return; } // a resposta já começou: só fecha a conexão
  const msg = TEXT[code] || (code < 500 ? TEXT[400] : TEXT[500]);
  res.status(code);
  if (/^\/api(\/|$)/.test(req.path)) res.json({ error: msg }); // mesmo formato dos erros da API ({ error })
  else res.type('text/plain; charset=utf-8').send(msg);
}
