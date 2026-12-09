// Confirmar que é o dono da conta antes de algo sensível (trocar o nome de usuário, criar ou trocar a senha, gerar códigos
// de recuperação, excluir a conta, desvincular o Discord/Google). Conta com senha: a senha atual, como sempre. Conta criada
// com Discord/Google e ainda sem senha (pass_hash vazio, server/oauth.js): entrar de novo pelo Discord/Google nesta mesma
// sessão (modo "reauth" do server/oauth.js), que vale REAUTH_MS. Quem só pegou um aparelho logado não consegue nada disso
// sem a conta do Discord/Google.
export const REAUTH_MS = 5 * 60e3;
export const hasPassword = (u) => !!u?.pass_hash;
const marks = new Map(); // hash da sessão -> até quando vale
export function markReauth(tokenHash, now = Date.now()) {
  for (const [k, t] of marks) if (now > t) marks.delete(k);
  marks.set(tokenHash, now + REAUTH_MS);
}
export const reauthOk = (tokenHash, now = Date.now()) => !!tokenHash && (marks.get(tokenHash) || 0) >= now;
// a senha certa (req.body.password) ou, sem senha, a confirmação recente pelo Discord/Google nesta sessão
export const ownerOk = (u, req, pwMatches) => (hasPassword(u) ? pwMatches(u, String(req.body?.password ?? '')) : reauthOk(req.tokenHash));
export const ownerError = (u) => (hasPassword(u) ? 'Senha incorreta' : 'Confirme com o Discord ou o Google antes (vale 5 minutos).');
