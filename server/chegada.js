// Chegada de quem foi convidado: onde a pessoa para, do link até a primeira conversa. Sem serviço de fora e sem dado
// pessoal: o app (public/chegada.js) manda só o tipo do link e o passo, e aqui fica só QUANTOS passaram em cada passo por
// dia. Nada de conta, nome, e-mail ou IP guardado; o IP só limita envios, na memória, e some em 10 minutos.
// Cada passo conta uma vez por chegada (a marca fica no navegador de quem chegou, 7 dias). UX_TELEMETRY=0 desliga; quem
// desligou "Enviar estatísticas de uso" não manda os passos de depois do login. Tudo some depois de 60 dias.
// GET /api/chegada (só o administrador da instalação) devolve os totais.
import { db, all, run } from './db.js';
import { UX_ENABLED, UX_KEEP_DAYS } from './ux.js';
import { clientIp } from './clientip.js';

export const ARRIVAL_KINDS = { convite: 'Convite de servidor (/invite/…)', cadastro: 'Código de cadastro (/convite/…)', publico: 'Link de servidor público (/s/…)' };
// na ordem do caminho
export const ARRIVAL_STEPS = {
  abriu: 'Abriu o link (sem estar logado)',
  cadastro_visto: 'Viu a tela de criar conta',
  login_visto: 'Foi para "Entrar" (diz que já tem conta)',
  cadastro_enviado: 'Apertou "Criar conta"',
  cadastro_erro: 'Erro ao criar a conta',
  conta_criada: 'Conta criada',
  entrou: 'Entrou com uma conta que já tinha',
  no_servidor: 'Entrou no servidor do convite',
  convite_erro: 'O convite não valeu',
  primeira_msg: 'Mandou a 1ª mensagem',
  primeira_voz: 'Entrou na voz',
};
// motivo do erro ao criar a conta (o app classifica a mensagem; nunca manda o que foi digitado)
export const ARRIVAL_ERRORS = ['nome', 'senha', 'codigo', 'limite', 'rede', 'outro'];
const DETAIL = { cadastro_erro: ARRIVAL_ERRORS, convite_erro: ['vencido', 'esgotado', 'invalido', 'banido', 'limite', 'outro'] };

db.exec(`CREATE TABLE IF NOT EXISTS arrival_daily(day TEXT NOT NULL, kind TEXT NOT NULL, step TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(day, kind, step, detail)) WITHOUT ROWID;`);
const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
export const cleanArrival = (now = Date.now()) => run('DELETE FROM arrival_daily WHERE day < ?', day(now - UX_KEEP_DAYS * 864e5));

// passo aceito? (o que não casa é descartado: o app não manda outra coisa)
export function arrivalOk(k, s, d = '') {
  if (!Object.hasOwn(ARRIVAL_KINDS, k) || !Object.hasOwn(ARRIVAL_STEPS, s)) return false;
  return DETAIL[s] ? DETAIL[s].includes(d) : d === '';
}

export function mountArrival(app, { auth, wrap, bad, isAdmin, now = () => Date.now() }) {
  cleanArrival(); setInterval(cleanArrival, 6 * 3600e3).unref();
  const add = db.prepare('INSERT INTO arrival_daily(day,kind,step,detail,n) VALUES(?,?,?,?,1) ON CONFLICT(day,kind,step,detail) DO UPDATE SET n = n + 1');
  const hits = new Map(); // ip -> tempos (só na memória: limita quem mandasse passos sem parar)
  setInterval(() => { const t = now(); for (const [k, a] of hits) if (!a.length || t - a[a.length - 1] > 600e3) hits.delete(k); }, 600e3).unref();
  app.post('/api/chegada', wrap((req, res) => {
    if (!UX_ENABLED()) return res.json({ ok: false, disabled: true });
    const b = req.body || {}, k = String(b.k ?? ''), s = String(b.s ?? ''), d = String(b.d ?? '');
    if (!arrivalOk(k, s, d)) return bad(res, 'Passo desconhecido');
    const ip = clientIp(req), t = now(), a = (hits.get(ip) || []).filter(x => t - x < 600e3);
    if (a.length >= 40) return res.status(429).json({ ok: false });
    a.push(t); hits.set(ip, a);
    add.run(day(t), k, s, d);
    res.json({ ok: true });
  }));
  app.get('/api/chegada', auth, wrap((req, res) => {
    if (!isAdmin(req.uid)) return bad(res, 'Só o administrador da instalação', 403);
    const days = Math.min(UX_KEEP_DAYS, Math.max(1, +req.query.days || 30)), since = day(now() - (days - 1) * 864e5);
    const rows = all('SELECT kind, step, detail, SUM(n) n FROM arrival_daily WHERE day >= ? GROUP BY kind, step, detail', since);
    const tipos = Object.entries(ARRIVAL_KINDS).map(([kind, nome]) => ({
      tipo: kind, nome,
      passos: Object.entries(ARRIVAL_STEPS).map(([step, nome]) => {
        const rs = rows.filter(r => r.kind === kind && r.step === step);
        return { passo: step, nome, n: rs.reduce((a, r) => a + r.n, 0), ...(DETAIL[step] ? { motivos: Object.fromEntries(rs.map(r => [r.detail, r.n])) } : {}) };
      }),
    }));
    res.json({ dias: days, desde: since, tipos });
  }));
}
