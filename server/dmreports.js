// Denúncia de mensagem em conversa direta (DM e grupo de DM): numa conversa direta não há moderação de servidor, então a
// denúncia vai para o administrador da instalação (o mesmo do painel: LC_ADMIN ou a primeira conta). Ele recebe o aviso
// (ADMIN_ALERT) e vê em Configurações → Administração → Servidores, junto das denúncias de servidores.
// Privacidade: vai só a mensagem denunciada (texto e nomes dos anexos, guardados na hora), nunca o resto da conversa, e
// só o administrador vê. Mensagem protegida (e2ee): o servidor não consegue ler; vai o texto como apareceu para quem
// denunciou, marcado assim na lista.
//
// Rotas (só o administrador):
//   GET  /api/admin/dm-reports              abertas primeiro (até 200)
//   POST /api/admin/dm-reports/:id/resolve
// A denúncia em si entra pela rota de sempre (POST /api/channels/:id/messages/:mid/flag, server/reputation.js).
import { isE2ee } from './e2ee.js';

const DAY = 864e5, PER_DAY = 10;

export function createDmReports({ db, all, get, run, dispatch, reportAdmin }) {
  db.exec(`CREATE TABLE IF NOT EXISTS dm_reports(id INTEGER PRIMARY KEY AUTOINCREMENT, message_id TEXT NOT NULL, channel_id TEXT NOT NULL,
      author_id TEXT NOT NULL, reporter_id TEXT NOT NULL, reason TEXT, content TEXT, attachments TEXT DEFAULT '[]', protected INTEGER DEFAULT 0,
      msg_at INTEGER, created_at INTEGER NOT NULL, resolved_at INTEGER, resolved_by TEXT, UNIQUE(message_id, reporter_id));
    CREATE INDEX IF NOT EXISTS idx_dm_reports ON dm_reports(resolved_at, created_at);`);
  const isAdmin = (uid) => !!uid && reportAdmin()?.id === uid;

  // msg: { id, author_id, content, attachments, created_at } da própria conversa; body: { reason, shown }
  function report(uid, msg, ch, body = {}) {
    if (msg.author_id === uid) return { error: 'Não dá para denunciar a própria mensagem' };
    if (get('SELECT 1 x FROM dm_reports WHERE message_id=? AND reporter_id=?', msg.id, uid)) return { ok: true, already: true };
    const now = Date.now();
    if (get('SELECT COUNT(*) n FROM dm_reports WHERE reporter_id=? AND created_at>?', uid, now - DAY).n >= PER_DAY) return { error: 'Muitas denúncias hoje. Tente de novo amanhã.' };
    const prot = isE2ee(msg.content);
    const content = String((prot ? body.shown : msg.content) || '').slice(0, 4000);
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().replace(/\s+/g, ' ').slice(0, 300) : null;
    let att = [];
    try { att = (JSON.parse(msg.attachments || '[]') || []).slice(0, 10).map(a => ({ name: String(a?.name || 'arquivo').slice(0, 120), type: a?.type || null, size: +a?.size || 0 })); } catch { /* sem anexos legíveis */ }
    run('INSERT INTO dm_reports(message_id,channel_id,author_id,reporter_id,reason,content,attachments,protected,msg_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      msg.id, ch.id, msg.author_id, uid, reason, content, JSON.stringify(att), prot ? 1 : 0, msg.created_at || null, now);
    const a = reportAdmin();
    if (a) dispatch([a.id], 'ADMIN_ALERT', { title: 'Resenha: denúncia de mensagem', text: 'Nova denúncia de mensagem em conversa direta. Veja em Configurações → Administração → Servidores.' });
    return { ok: true };
  }

  function mount(app, { auth, wrap, bad }) {
    const only = (fn) => wrap((req, res) => { if (!isAdmin(req.uid)) return bad(res, 'Só o administrador da instalação', 403); fn(req, res); });
    app.get('/api/admin/dm-reports', auth, only((req, res) => {
      res.json(all(`SELECT r.id, r.reason, r.content, r.attachments, r.protected, r.msg_at, r.created_at, r.resolved_at, c.type channel_type,
          a.username author, p.username reporter
        FROM dm_reports r LEFT JOIN users a ON a.id=r.author_id LEFT JOIN users p ON p.id=r.reporter_id LEFT JOIN channels c ON c.id=r.channel_id
        ORDER BY (r.resolved_at IS NOT NULL), r.created_at DESC LIMIT 200`).map(r => {
        let attachments = []; try { attachments = JSON.parse(r.attachments || '[]'); } catch { /* vazio */ }
        return { ...r, attachments, protected: !!r.protected };
      }));
    }));
    app.post('/api/admin/dm-reports/:id/resolve', auth, only((req, res) => {
      run('UPDATE dm_reports SET resolved_at=?, resolved_by=? WHERE id=? AND resolved_at IS NULL', Date.now(), req.uid, Number(req.params.id));
      res.json({});
    }));
  }
  return { report, mount };
}
