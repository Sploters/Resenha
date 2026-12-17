// Textos de erro para a pessoa: em português e dizendo o que fazer (etapa 4, item 15 do polimento).
// - httpErrText: resposta sem texto do servidor (o túnel devolve uma página no 502/503 enquanto o servidor reinicia). Antes
//   aparecia "Erro 502".
// - plainErr: mensagem crua do navegador que chega ao aviso, sozinha ou no fim de uma frase nossa ("Sem acesso ao microfone:
//   Permission denied"). Só troca o pedaço em inglês quando ele fecha a frase; texto em português depois dele fica como está.
// Teste: scripts/textos-erro-unit-test.mjs
export const NET_ERR = 'Sem conexão com o servidor. Confira a internet e tente de novo.';
export function httpErrText(status) {
  if (status >= 500) return 'O Resenha não respondeu agora (pode estar atualizando). Tente de novo em alguns segundos.';
  if (status === 429) return 'Muitas tentativas seguidas. Espere um pouco e tente de novo.';
  if (status === 413) return 'Grande demais para enviar. Tente com um arquivo ou texto menor.';
  if (status === 401) return 'Sua sessão terminou. Entre de novo na sua conta.';
  if (status === 403) return 'Sem permissão para isso. Se precisar, peça a quem administra o servidor.';
  if (status === 404) return 'Não encontrado: pode ter sido apagado. Atualize a tela e tente de novo.';
  return `Não deu certo (erro ${status}). Tente de novo.`;
}
const TAIL = String.raw`[\w\s.,:;'"()/-]*$`; // resto da mensagem em inglês (só ASCII: português com acento não entra)
const RAW = [
  [String.raw`Failed to fetch|NetworkError when attempting to fetch resource|Load failed|Network request failed`, NET_ERR],
  [String.raw`NotAllowedError|Permission (?:denied|dismissed)`, 'O navegador não deu a permissão. Libere no cadeado ao lado do endereço (no app de PC, nas configurações de privacidade do sistema) e tente de novo.'],
  [String.raw`NotFoundError|Requested device not found|Device not found`, 'Nenhum aparelho encontrado. Confira se ele está ligado e conectado e tente de novo.'],
  [String.raw`NotReadableError|Could not start (?:audio|video) source|Device in use`, 'O aparelho está sendo usado por outro programa. Feche o outro programa e tente de novo.'],
  [String.raw`TimeoutError|The operation timed out|signal timed out`, 'Demorou demais para responder. Confira a internet e tente de novo.'],
  [String.raw`AbortError|The (?:operation|user) (?:was )?abort|signal is aborted`, 'Cancelado.'],
  [String.raw`QuotaExceededError|exceeded the quota`, 'Sem espaço neste navegador. Apague arquivos antigos do site (ou libere espaço no aparelho) e tente de novo.'],
  [String.raw`NotSupportedError|is not supported|not supported`, 'Este navegador não faz isso. Use o Chrome, o Edge ou o app de PC do Resenha.'],
  [String.raw`Cannot read propert|is not a function|is not defined|undefined is not|null is not|Unexpected token|Unexpected end of JSON`, 'Algo deu errado nesta tela. Recarregue a página (F5) e tente de novo.'],
].map(([en, pt]) => [new RegExp(`(?:${en})${TAIL}`, 'i'), pt]);
// null: nada em inglês para trocar
export function plainErr(msg) {
  const s = String(msg ?? '').trim();
  for (const [re, pt] of RAW) {
    const m = re.exec(s); if (!m) continue;
    const head = s.slice(0, m.index).replace(/[\s:(—–-]+$/, '');
    return head ? `${head}: ${pt.charAt(0).toLowerCase()}${pt.slice(1)}` : pt;
  }
  return null;
}
