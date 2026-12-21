import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// o banco se chamava localcord.db (nome antigo do programa): na primeira abertura vira resenha.db, com os arquivos do WAL
const DB_FILE = path.join(DATA_DIR, 'resenha.db'), OLD_DB = path.join(DATA_DIR, 'localcord.db');
if (!fs.existsSync(DB_FILE) && fs.existsSync(OLD_DB)) for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(OLD_DB + ext)) fs.renameSync(OLD_DB + ext, DB_FILE + ext);
export { DB_FILE };
// Durabilidade: WAL com synchronous=NORMAL não corrompe o banco se a máquina desligar (no pior caso perde as últimas
// transações antes da queda); journal_size_limit devolve o espaço do -wal depois de cada checkpoint.
// Arquivo que nem é um banco (disco com problema, cópia pela metade): para com a explicação de como restaurar.
// guarda os arquivos do banco como estão (antes de qualquer escrita), uma vez só: reiniciando em laço não enche o disco
const keepAside = () => {
  try {
    const old = fs.readdirSync(DATA_DIR).find(f => f.startsWith('corrompido-')); if (old) return path.join(DATA_DIR, old);
    const aside = path.join(DATA_DIR, 'corrompido-' + new Date().toISOString().replace(/[:.]/g, '-'));
    fs.mkdirSync(aside, { recursive: true });
    for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(DB_FILE + ext)) fs.copyFileSync(DB_FILE + ext, path.join(aside, 'resenha.db' + ext));
    return aside;
  } catch { return null; }
};
export let db;
try {
  db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA journal_size_limit = 67108864;');
} catch (e) {
  console.error(`\n  BANCO ILEGÍVEL (${DB_FILE}): ${e.message}\n  Cópia do estado atual: ${keepAside() || '(falhou)'}\n  Restaure uma cópia com o servidor parado: node server/backup.js listar / restaurar <arquivo> (docs/ADMINISTRACAO.md)\n`);
  process.exit(1);
}
// Integridade na abertura (DB_CHECK = quick | full | off; quick lê o banco inteiro, ~1 s por GB). Com problema: guarda uma
// cópia dos arquivos como estão (corrompido-<data>/) antes de qualquer escrita e avisa alto (de novo no errors.log e no
// alerta, por server/backup.js). Segue no ar: as cópias automáticas param de girar (a do banco ruim reprova na
// verificação), então as boas ficam. DB_ON_CORRUPT=stop para de vez em vez de seguir.
export let dbProblem = null;
if ((process.env.DB_CHECK || 'quick') !== 'off') {
  const t0 = Date.now();
  let res; try { res = db.prepare(`PRAGMA ${process.env.DB_CHECK === 'full' ? 'integrity_check' : 'quick_check'}(20)`).all().map(r => Object.values(r)[0]); } catch (e) { res = [e.message]; }
  if (res.length !== 1 || res[0] !== 'ok') {
    dbProblem = { at: Date.now(), errors: res.slice(0, 20) };
    dbProblem.aside = keepAside();
    console.error(`\n  BANCO COM PROBLEMA DE INTEGRIDADE (${DB_FILE}):\n    ${res.slice(0, 5).join('\n    ')}\n  Cópia do estado atual: ${dbProblem.aside || '(falhou)'}\n  Restaure a última cópia boa com o servidor parado: node server/backup.js listar / restaurar <arquivo>\n`);
    if (process.env.DB_ON_CORRUPT === 'stop') process.exit(1);
  } else if (Date.now() - t0 > 2000) console.log(`  Banco verificado (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}
// fecha o banco limpo (desligar/atualizar): checkpoint completo, o -wal fica vazio e o resenha.db sozinho já é a cópia inteira
let closed = false;
export function closeDb() {
  if (closed) return; closed = true;
  try { db.exec('PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE);'); } catch (e) { console.error('  checkpoint ao fechar o banco:', e.message); }
  try { db.close(); } catch { }
}
process.on('exit', closeDb); // também quando o processo sai por outro caminho (tempo esgotado no encerramento, erro fatal)
db.exec(`
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -32000;
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE NOT NULL, display_name TEXT,
  pass_hash TEXT NOT NULL, salt TEXT NOT NULL, avatar TEXT, banner_color TEXT, color TEXT,
  bio TEXT DEFAULT '', status TEXT DEFAULT 'online', custom_status TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER);
CREATE TABLE IF NOT EXISTS login_devices(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER, last_used INTEGER);
CREATE TABLE IF NOT EXISTS recovery_codes(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER, used_at INTEGER);
CREATE TABLE IF NOT EXISTS guilds(id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, owner_id TEXT NOT NULL, created_at INTEGER);
CREATE TABLE IF NOT EXISTS roles(id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE, name TEXT, color TEXT, perms INTEGER DEFAULT 0, position INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS members(guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, nickname TEXT, joined_at INTEGER, PRIMARY KEY(guild_id,user_id));
CREATE TABLE IF NOT EXISTS member_roles(guild_id TEXT, user_id TEXT, role_id TEXT REFERENCES roles(id) ON DELETE CASCADE, PRIMARY KEY(guild_id,user_id,role_id));
CREATE TABLE IF NOT EXISTS channels(id TEXT PRIMARY KEY, guild_id TEXT REFERENCES guilds(id) ON DELETE CASCADE, type INTEGER NOT NULL, name TEXT, topic TEXT DEFAULT '', position INTEGER DEFAULT 0, parent_id TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS dm_participants(channel_id TEXT REFERENCES channels(id) ON DELETE CASCADE, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(channel_id,user_id));
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE, author_id TEXT NOT NULL, content TEXT, created_at INTEGER, edited_at INTEGER, reply_to TEXT, attachments TEXT DEFAULT '[]', pinned INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_msg_channel ON messages(channel_id, id);
CREATE INDEX IF NOT EXISTS idx_recovery_user ON recovery_codes(user_id);
CREATE INDEX IF NOT EXISTS idx_msg_created ON messages(created_at); -- "Do grupo" (GIFs recentes) e buscas por data sem varrer a tabela toda
CREATE TABLE IF NOT EXISTS reactions(message_id TEXT REFERENCES messages(id) ON DELETE CASCADE, user_id TEXT, emoji TEXT, PRIMARY KEY(message_id,user_id,emoji));
CREATE TABLE IF NOT EXISTS invites(code TEXT PRIMARY KEY, guild_id TEXT REFERENCES guilds(id) ON DELETE CASCADE, creator_id TEXT, uses INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS relationships(user_id TEXT, other_id TEXT, type INTEGER, PRIMARY KEY(user_id,other_id));
CREATE TABLE IF NOT EXISTS read_states(user_id TEXT, channel_id TEXT, last_id TEXT, PRIMARY KEY(user_id,channel_id));
`);
// temas compartilhados no chat antes da troca de nome: o código passa a usar o prefixo novo
db.exec("UPDATE messages SET content = replace(content, 'localcord-theme:', 'resenha-theme:') WHERE content LIKE '%localcord-theme:%'");

let seq = 0, lastMs = 0;
// IDs ordenáveis por tempo (estilo snowflake), como string
export function newId() {
  const ms = Date.now();
  if (ms === lastMs) seq++; else { seq = 0; lastMs = ms; }
  return (BigInt(ms) * 1000n + BigInt(seq % 1000)).toString();
}
// consulta preparada guardada pelo texto: preparar de novo a cada chamada era ~4/5 do tempo de uma consulta pequena
// (6,8 → 1,6 µs; o gateway faz várias por mensagem). Consultas montadas com listas (IN (?,?,…)) variam de texto, então
// o cache tem teto: passou dele, recomeça do zero.
const stmts = new Map();
const stmt = (sql) => {
  let s = stmts.get(sql);
  if (!s) { if (stmts.size >= 1000) stmts.clear(); stmts.set(sql, s = db.prepare(sql)); }
  return s;
};
export const all = (sql, ...p) => stmt(sql).all(...p);
export const get = (sql, ...p) => stmt(sql).get(...p);
export const run = (sql, ...p) => stmt(sql).run(...p);
// várias gravações juntas (tudo ou nada). SAVEPOINT em vez de BEGIN: funciona também dentro de outra transação
// (uma rota que chama outra, a mensagem agendada que usa o envio normal)
let txSeq = 0;
export function tx(fn) {
  const sp = 'tx' + (++txSeq);
  db.exec(`SAVEPOINT ${sp}`);
  try { const r = fn(); db.exec(`RELEASE ${sp}`); return r; } catch (e) { try { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); } catch { /* já desfeita */ } throw e; }
}

// ---- migrações incrementais (bancos já existentes continuam funcionando) ----
const addCol = (t, c, d) => { try { db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`); } catch { /* já existe */ } };
addCol('channels', 'slowmode', 'INTEGER NOT NULL DEFAULT 0'); // modo lento: segundos entre mensagens de cada pessoa (0 = desligado; server/slowmode.js)
addCol('users', 'pronouns', "TEXT DEFAULT ''");
addCol('users', 'banner', 'TEXT');
addCol('users', 'status_emoji', "TEXT DEFAULT ''");
addCol('users', 'theme_primary', 'TEXT'); // tema do perfil: gradiente principal → destaque
addCol('users', 'theme_accent', 'TEXT');
addCol('users', 'pinned_clip', 'TEXT'); // clipe fixado no perfil (banner animado do cartão): saiu em 14/12, ver abaixo
// "Fixar no meu perfil" saiu (14/12): o clipe fixado de cada perfil vai para um registro em DATA_DIR (para desfazer) e sai
// do perfil. Só desvincula: clipes e arquivos ficam. Só age se houver algum fixado (depois disso, nada: ninguém fixa mais).
{
  const pins = db.prepare("SELECT id AS user_id, pinned_clip FROM users WHERE pinned_clip IS NOT NULL AND pinned_clip<>''").all();
  if (pins.length) {
    const f = path.join(DATA_DIR, `fixados-removidos-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    try {
      fs.writeFileSync(f, JSON.stringify({ at: new Date().toISOString(), count: pins.length, desfazer: 'para cada item: UPDATE users SET pinned_clip=<pinned_clip> WHERE id=<user_id>', pins }, null, 1));
      db.prepare('UPDATE users SET pinned_clip=NULL WHERE pinned_clip IS NOT NULL').run();
      console.log(`[fixados] ${pins.length} perfil(s) sem clipe fixado; registro para desfazer: ${f}`);
    } catch (e) { console.error('[fixados] registro não gravado, nada mudou:', e.message); }
  }
}
addCol('users', 'pc_notice_at', 'INTEGER'); // jogo do PC passou a aparecer para mais gente (migração pc-always-on-1): mensagem uma vez (public/activity.js)
addCol('users', 'banned_at', 'INTEGER'); addCol('users', 'banned_reason', 'TEXT'); // conta suspensa pelo administrador da instalação (server/admin.js)
addCol('users', 'pc_activity', "TEXT DEFAULT 'servers'"); // jogo aberto no PC (app desktop): 'servers' (amigos + quem está nos seus servidores) | 'friends' | 'off'
addCol('users', 'avatar_pos', 'TEXT'); // enquadramento da imagem: "x,y,zoom" (x/y em %, zoom 1–3)
addCol('users', 'banner_pos', 'TEXT');
addCol('users', 'name_style', 'TEXT'); // estilo do nome: JSON { font, effect, c1, c2 }
addCol('guilds', 'banner', 'TEXT');
addCol('guilds', 'description', "TEXT DEFAULT ''");
addCol('guilds', 'accent', 'TEXT');
addCol('guilds', 'invite_all', 'INTEGER DEFAULT 1');
addCol('guilds', 'everyone_perms', 'INTEGER DEFAULT 63'); // o que o @everyone faz nos canais (bits CH de server/chperms.js; 63 = tudo, o de sempre)
addCol('roles', 'ch_allow', 'INTEGER DEFAULT 0'); // o que o cargo devolve nos canais quando o @everyone não tem (servidor privado); 64 = ver os canais
addCol('guilds', 'everyone_view', 'INTEGER DEFAULT 1'); // 0 = servidor privado: quem não tem cargo com "Ver os canais" não vê nada (server/index.js canView)
addCol('invites', 'max_uses', 'INTEGER DEFAULT 0'); // limite de usos do convite (0 = sem limite; os convites de antes ficam sem limite)
addCol('invites', 'expires_at', 'INTEGER'); // validade do convite (vazio = não expira; os convites de antes ficam sem validade)
addCol('guilds', 'access_mode', "TEXT DEFAULT 'invite'"); // como as pessoas entram (Config. do servidor › Acesso): 'invite' (só por convite, o padrão) ou 'apply' (pedir para entrar) ou 'public' (na busca de servidores, entrada direta)
addCol('guilds', 'apply_questions', "TEXT DEFAULT '[]'"); // "Pedir para entrar": até 5 perguntas (JSON), respondidas no formulário
addCol('invites', 'skip_apply', 'INTEGER DEFAULT 0'); // convite de quem tem Expulsar que pula o pedido (entra direto)
addCol('guilds', 'join_requests', 'INTEGER DEFAULT 1'); // amigos de membros podem pedir para entrar (I14, server/routes/invites.js); 0 = não aparece nem aceita pedidos // membros sem cargo podem convidar (server/routes/invites.js); 0 = só com "Criar convite"
addCol('messages', 'type', 'INTEGER DEFAULT 0');
addCol('messages', 'fwd', 'TEXT'); // encaminhada: de onde veio (JSON: canal, servidor, mensagem, data, rótulo)
addCol('messages', 'xpost', 'TEXT'); // cópia de um canal de anúncios seguido: de onde veio (JSON; server/follows.js)
addCol('messages', 'xsrc', 'TEXT'); // cópia: o id da original (editar e apagar a original mudam a cópia)
addCol('messages', 'pub', 'INTEGER'); // post do canal de anúncios publicado (quando): já foi a quem segue
// combo de reação: o maior nível que a mesma reação alcançou na mensagem (1: 5+ cliques em 1 min, 2: 10+); fica depois de esfriar
db.exec('CREATE TABLE IF NOT EXISTS reaction_combos(message_id TEXT NOT NULL, emoji TEXT NOT NULL, level INTEGER NOT NULL, PRIMARY KEY(message_id, emoji)) WITHOUT ROWID');
addCol('messages', 'tone', 'TEXT'); // tom: 'shout' (📢 gritar) ou 'soft' (🤫 baixinho); vazio: normal (public/tone.js)
addCol('messages', 'spoiler_by', 'TEXT'); // marcada como spoiler (por quem): conteúdo e anexos escondidos até clicar
db.exec(`CREATE TABLE IF NOT EXISTS emojis(id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE, name TEXT NOT NULL, url TEXT NOT NULL, creator_id TEXT, created_at INTEGER);`);
addCol('users', 'friend_policy', "TEXT DEFAULT 'all'");
addCol('relationships', 'since', 'INTEGER'); // quando o pedido/amizade/bloqueio começou (caixa de entrada → Pedidos)
addCol('users', 'settings', 'TEXT');
addCol('users', 'privacy', 'TEXT'); // quem pode ligar e quem vê status/atividade (server/privacy.js)
addCol('users', 'status_until', 'INTEGER'); // ausente / não perturbe / invisível por um tempo: volta a online nessa hora (server/routes/account.js)
addCol('users', 'custom_status_until', 'INTEGER'); // status personalizado some sozinho nessa hora
addCol('sessions', 'agent', 'TEXT');
addCol('sessions', 'last_seen', 'INTEGER');
// moderação: banimentos, castigo (timeout) e registro de auditoria
db.exec(`CREATE TABLE IF NOT EXISTS bans(guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE, user_id TEXT NOT NULL, reason TEXT DEFAULT '', by_id TEXT, created_at INTEGER, PRIMARY KEY(guild_id,user_id));
CREATE TABLE IF NOT EXISTS audit_log(id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE, actor_id TEXT, action TEXT NOT NULL, target_id TEXT, details TEXT DEFAULT '', created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_audit_guild ON audit_log(guild_id, id);`);
addCol('members', 'timeout_until', 'INTEGER');

// busca: índice FTS5 sobre o texto e os anexos (nomes), sem acentos; mantido por gatilhos.
// (usa o rowid de messages: não rode VACUUM sem depois fazer INSERT INTO messages_fts(messages_fts) VALUES('rebuild'))
const hadFts = !!get("SELECT 1 x FROM sqlite_master WHERE name='messages_fts'");
db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(content, attachments, content='messages', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN INSERT INTO messages_fts(rowid, content, attachments) VALUES (new.rowid, new.content, new.attachments); END;
CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN INSERT INTO messages_fts(messages_fts, rowid, content, attachments) VALUES ('delete', old.rowid, old.content, old.attachments); END;
CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF content, attachments ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content, attachments) VALUES ('delete', old.rowid, old.content, old.attachments);
  INSERT INTO messages_fts(rowid, content, attachments) VALUES (new.rowid, new.content, new.attachments); END;`);
if (!hadFts) db.exec("INSERT INTO messages_fts(messages_fts) VALUES('rebuild')");

// caixa de entrada: quem foi mencionado/respondido em cada mensagem
const hadMentions = !!get("SELECT 1 x FROM sqlite_master WHERE name='mentions'");
db.exec(`CREATE TABLE IF NOT EXISTS mentions(message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE, user_id TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY(message_id, user_id));
CREATE INDEX IF NOT EXISTS idx_mentions_user ON mentions(user_id, message_id);`);
if (!hadMentions) { // preenche com o histórico (menções diretas e respostas)
  const ins = db.prepare('INSERT OR IGNORE INTO mentions VALUES(?,?,?)');
  for (const m of all("SELECT id, author_id, content, reply_to FROM messages WHERE content LIKE '%<@%' OR reply_to IS NOT NULL")) {
    for (const x of (m.content || '').matchAll(/<@(\d+)>/g)) if (x[1] !== m.author_id) ins.run(m.id, x[1], 'mention');
    const r = m.reply_to && get('SELECT author_id FROM messages WHERE id=?', m.reply_to);
    if (r && r.author_id !== m.author_id) ins.run(m.id, r.author_id, 'reply');
  }
}
// migrações que só podem rodar uma vez ficam marcadas em meta
db.exec('CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT)');
const once = (k, fn) => { if (!get('SELECT 1 x FROM meta WHERE k=?', k)) { fn(); run('INSERT INTO meta VALUES(?,?)', k, String(Date.now())); } };
// jogo do PC: a opção "Quem pode ver meu jogo do PC" saiu em 24/11/2026 e o jogo aparece sempre para amigos e para quem divide
// servidor (server/activity.js). Quem tinha escolhido algo mais restrito ("Ninguém" ou "Só amigos") recebe uma mensagem uma vez
once('pc-always-on-1', () => run("UPDATE users SET pc_notice_at=?, pc_activity='servers' WHERE pc_activity IS NOT NULL AND pc_activity<>'servers'", Date.now()));
// avatares padrão renomeados para ficar na ordem certa (mapeado pelo conteúdo dos arquivos)
once('avatars-rename-1', () => db.exec(`UPDATE users SET avatar = CASE avatar
  WHEN '/avatars/6.png' THEN '/avatars/1.png' WHEN '/avatars/9.png' THEN '/avatars/4.png'
  WHEN '/avatars/4.png' THEN '/avatars/9.png' WHEN '/avatars/10.png' THEN '/avatars/6.png'
  WHEN '/avatars/1.webp' THEN '/avatars/10.webp' ELSE avatar END
  WHERE avatar IN ('/avatars/6.png','/avatars/9.png','/avatars/4.png','/avatars/10.png','/avatars/1.webp')`));
db.exec(`CREATE TABLE IF NOT EXISTS sounds(id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE, name TEXT NOT NULL, emoji TEXT, url TEXT NOT NULL, volume INTEGER DEFAULT 100, creator_id TEXT, created_at INTEGER);`);
// ---- Fase 1: contas vinculadas e atividade (sem tokens: a Steam usa OpenID, que não gera segredo por usuário) ----
db.exec(`CREATE TABLE IF NOT EXISTS linked_accounts(
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, platform TEXT NOT NULL, external_id TEXT NOT NULL,
  display_name TEXT, avatar TEXT, profile_url TEXT, visibility TEXT NOT NULL DEFAULT 'friends',
  linked_at INTEGER, last_sync INTEGER, sync_state TEXT,
  PRIMARY KEY(user_id, platform), UNIQUE(platform, external_id));
CREATE TABLE IF NOT EXISTS activities(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, platform TEXT NOT NULL,
  kind TEXT NOT NULL, game_id TEXT, title TEXT, data TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS activities_user ON activities(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS game_prefs(
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, platform TEXT NOT NULL, game_id TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id, platform, game_id));`);
// visibilidade do FATO de ter a conta vinculada (independente de 'visibility', que controla só a atividade/jogo atual)
addCol('linked_accounts', 'link_visibility', "TEXT NOT NULL DEFAULT 'friends'");

// Galeria de clipes: cada clipe é um vídeo enviado + a mensagem que o mostra no chat da sala
db.exec(`CREATE TABLE IF NOT EXISTS clips(
  id TEXT PRIMARY KEY, guild_id TEXT REFERENCES guilds(id) ON DELETE CASCADE, channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  message_id TEXT, author_id TEXT NOT NULL, streamer_id TEXT, title TEXT NOT NULL, url TEXT NOT NULL, size INTEGER DEFAULT 0,
  secs INTEGER DEFAULT 0, has_audio INTEGER DEFAULT 1, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_clips_guild ON clips(guild_id, id);
CREATE INDEX IF NOT EXISTS idx_clips_message ON clips(message_id);
CREATE TABLE IF NOT EXISTS clip_favs(user_id TEXT NOT NULL, clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE, PRIMARY KEY(user_id, clip_id));
-- clipe compartilhado por link numa mensagem (DM ou canal de outro servidor): quem vê a mensagem pode assistir o clipe
CREATE TABLE IF NOT EXISTS clip_shares(message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE, clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL, PRIMARY KEY(message_id, clip_id));
CREATE INDEX IF NOT EXISTS idx_clip_shares_clip ON clip_shares(clip_id);`);
// quem assistiu cada clipe (uma linha por pessoa; at = a última vez): visualizações únicas e "em alta" dos Clipes da semana
db.exec(`CREATE TABLE IF NOT EXISTS clip_views(clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE, user_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(clip_id, user_id));
CREATE INDEX IF NOT EXISTS idx_clip_views_user ON clip_views(user_id);
CREATE INDEX IF NOT EXISTS idx_msg_reply ON messages(reply_to) WHERE reply_to IS NOT NULL;`); // respostas à mensagem do clipe
// comentários nos clipes (server/routes/clips.js): somem junto com o clipe
db.exec(`CREATE TABLE IF NOT EXISTS clip_comments(id TEXT PRIMARY KEY, clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE, author_id TEXT NOT NULL,
  content TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_clip_comments_clip ON clip_comments(clip_id, id);`);

// Enquetes: uma mensagem do chat com pergunta, opções e votos (visíveis: cada opção mostra quem votou)
db.exec(`CREATE TABLE IF NOT EXISTS polls(
  id TEXT PRIMARY KEY, message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE, channel_id TEXT NOT NULL,
  author_id TEXT NOT NULL, question TEXT NOT NULL, options TEXT NOT NULL, multi INTEGER DEFAULT 0, ends_at INTEGER, closed_at INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS poll_votes(poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE, user_id TEXT NOT NULL, option_id TEXT NOT NULL, voted_at INTEGER, PRIMARY KEY(poll_id, user_id, option_id));`);

// Procurar jogadores (LFG): anúncios, pedidos para entrar e perfil de jogador por jogo
db.exec(`CREATE TABLE IF NOT EXISTS lfg_posts(
  id TEXT PRIMARY KEY, author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, game TEXT NOT NULL, game_name TEXT NOT NULL, mode TEXT NOT NULL,
  slots INTEGER NOT NULL, rank_min TEXT, rank_max TEXT, roles TEXT DEFAULT '[]', mic INTEGER DEFAULT 0, when_at INTEGER, note TEXT DEFAULT '',
  channel_id TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, closed_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_lfg_open ON lfg_posts(expires_at);
CREATE TABLE IF NOT EXISTS lfg_requests(post_id TEXT NOT NULL REFERENCES lfg_posts(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, state TEXT NOT NULL, created_at INTEGER, PRIMARY KEY(post_id, user_id));
CREATE TABLE IF NOT EXISTS lfg_profiles(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, game TEXT NOT NULL, ign TEXT DEFAULT '', rank TEXT, roles TEXT DEFAULT '[]', updated_at INTEGER, PRIMARY KEY(user_id, game));`);
// conversa de cada anúncio (como o tópico do post no canal LFG do Discord): combinar antes de entrar
db.exec(`CREATE TABLE IF NOT EXISTS lfg_messages(id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES lfg_posts(id) ON DELETE CASCADE, author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, content TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_lfg_msgs ON lfg_messages(post_id, created_at);`);
addCol('lfg_posts', 'platform', "TEXT DEFAULT 'pc'"); // pc | playstation | xbox | switch | mobile | cross (crossplay)
addCol('lfg_posts', 'join_mode', "TEXT DEFAULT 'ask'"); // ask = o autor aceita cada pedido | open = quem clica já entra
// GIFs favoritos (por pessoa)
// ícones de jogos detectados no PC (app desktop), guardados pelo hash do conteúdo: cada atividade aponta para a imagem que o
// próprio PC da pessoa mandou (ninguém troca o ícone do jogo dos outros); os que ninguém usa há 90 dias são apagados
db.exec(`CREATE TABLE IF NOT EXISTS game_icons(hash TEXT PRIMARY KEY, png BLOB NOT NULL, created_at INTEGER, used_at INTEGER)`);
// amizades desfeitas pelo outro lado: aviso na caixa de entrada (Pedidos) de quem perdeu o amigo, por 30 dias
db.exec(`CREATE TABLE IF NOT EXISTS friend_losses(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, other_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY(user_id, other_id));`);
db.exec(`CREATE TABLE IF NOT EXISTS gif_favs(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, url TEXT NOT NULL, preview TEXT, w INTEGER DEFAULT 0, h INTEGER DEFAULT 0, title TEXT DEFAULT '', created_at INTEGER, PRIMARY KEY(user_id, url));`);
// (2026-11-11: refeito com o plano de todas as 268 consultas; sobraram clipes do canal, anúncios LFG da conta e o admin)
// índices das consultas do dia a dia que varriam a tabela inteira (achados com EXPLAIN QUERY PLAN em cada consulta do servidor):
// montar cada servidor na abertura (cargos, canais, emojis, sons, membros), conversas privadas, sessões e convites; e
// os filhos das exclusões em cascata (apagar canal/cargo/clipe não varre as tabelas filhas)
db.exec(`
CREATE INDEX IF NOT EXISTS idx_roles_guild ON roles(guild_id, position);
CREATE INDEX IF NOT EXISTS idx_channels_guild ON channels(guild_id, position);
CREATE INDEX IF NOT EXISTS idx_channels_parent ON channels(parent_id);
CREATE INDEX IF NOT EXISTS idx_emojis_guild ON emojis(guild_id);
CREATE INDEX IF NOT EXISTS idx_sounds_guild ON sounds(guild_id, created_at);
CREATE INDEX IF NOT EXISTS idx_members_user ON members(user_id);
CREATE INDEX IF NOT EXISTS idx_member_roles_role ON member_roles(role_id);
CREATE INDEX IF NOT EXISTS idx_dmp_user ON dm_participants(user_id, channel_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_invites_guild ON invites(guild_id, created_at);
CREATE INDEX IF NOT EXISTS idx_guilds_owner ON guilds(owner_id);
CREATE INDEX IF NOT EXISTS idx_relationships_other ON relationships(other_id);
CREATE INDEX IF NOT EXISTS idx_msg_author ON messages(author_id);
CREATE INDEX IF NOT EXISTS idx_clips_author ON clips(author_id, created_at);
CREATE INDEX IF NOT EXISTS idx_clip_favs_clip ON clip_favs(clip_id);
CREATE INDEX IF NOT EXISTS idx_activities_game ON activities(user_id, game_id, created_at);
CREATE INDEX IF NOT EXISTS idx_polls_open ON polls(ends_at) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_game_icons_used ON game_icons(used_at);
CREATE INDEX IF NOT EXISTS idx_clips_channel ON clips(channel_id);
CREATE INDEX IF NOT EXISTS idx_lfg_author ON lfg_posts(author_id);
CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at, id);
`);
// Radar (scouting de Clash, server/radar.js): scoutings, os jogadores de cada um (dados já resumidos), quem recebeu,
// observações do time, cache das respostas da Riot e o maior elo que o Radar já viu de cada conta
db.exec(`CREATE TABLE IF NOT EXISTS radar_scouts(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, platform TEXT NOT NULL, created_at INTEGER, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_radar_owner ON radar_scouts(owner_id, updated_at);
CREATE TABLE IF NOT EXISTS radar_players(scout_id TEXT NOT NULL REFERENCES radar_scouts(id) ON DELETE CASCADE, slot INTEGER NOT NULL, riot_id TEXT NOT NULL, puuid TEXT, status TEXT NOT NULL, error TEXT, progress TEXT, data TEXT, fetched_at INTEGER, PRIMARY KEY(scout_id, slot));
CREATE TABLE IF NOT EXISTS radar_members(scout_id TEXT NOT NULL REFERENCES radar_scouts(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, added_by TEXT, added_at INTEGER, PRIMARY KEY(scout_id, user_id));
CREATE INDEX IF NOT EXISTS idx_radar_members_user ON radar_members(user_id);
CREATE TABLE IF NOT EXISTS radar_notes(id TEXT PRIMARY KEY, scout_id TEXT NOT NULL REFERENCES radar_scouts(id) ON DELETE CASCADE, author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, slot INTEGER, content TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_radar_notes ON radar_notes(scout_id, created_at);
CREATE TABLE IF NOT EXISTS radar_cache(k TEXT PRIMARY KEY, body TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS join_requests(id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE, from_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, to_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, state TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, answered_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_join_requests_from ON join_requests(from_id, created_at);
CREATE TABLE IF NOT EXISTS applications(id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, state TEXT NOT NULL, answers TEXT, invite_code TEXT, dm_id TEXT, created_at INTEGER NOT NULL, decided_at INTEGER, decided_by TEXT);
CREATE INDEX IF NOT EXISTS idx_applications_guild ON applications(guild_id, state, created_at);
CREATE INDEX IF NOT EXISTS idx_applications_user ON applications(user_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_pending ON applications(guild_id, user_id) WHERE state='pending';
CREATE TABLE IF NOT EXISTS public_joins(guild_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_public_joins_g ON public_joins(guild_id, at);
CREATE INDEX IF NOT EXISTS idx_public_joins_u ON public_joins(user_id, at);
CREATE TABLE IF NOT EXISTS guild_reports(id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE, reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, reason TEXT NOT NULL, created_at INTEGER NOT NULL, resolved_at INTEGER, resolved_by TEXT);
CREATE INDEX IF NOT EXISTS idx_guild_reports ON guild_reports(resolved_at, created_at);
CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, data TEXT, created_at INTEGER NOT NULL, seen_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_notices_user ON notices(user_id, seen_at);
CREATE TABLE IF NOT EXISTS radar_peaks(puuid TEXT NOT NULL, queue TEXT NOT NULL, tier TEXT, rank TEXT, lp INTEGER, score INTEGER, seen_at INTEGER, first_seen INTEGER, PRIMARY KEY(puuid, queue));`);
// F2: o pedido antigo "amigos de membros" (I14) saiu. Os pendentes viram 'expired' (não são migrados: não têm respostas e iam
// para um amigo, não para quem revisa) e quem pediu nos últimos 7 dias recebe um aviso de que o servidor mudou a forma de entrada
{
  const old = db.prepare("SELECT j.id, j.from_id, j.guild_id, j.created_at, g.name, g.icon FROM join_requests j LEFT JOIN guilds g ON g.id=j.guild_id WHERE j.state='pending'").all();
  for (const r of old) {
    db.prepare("UPDATE join_requests SET state='expired' WHERE id=?").run(r.id);
    if (r.name && Date.now() - r.created_at < 7 * 864e5) db.prepare('INSERT INTO notices(user_id,kind,data,created_at) VALUES(?,?,?,?)').run(r.from_id, 'join_mode_changed', JSON.stringify({ guild: { id: r.guild_id, name: r.name, icon: r.icon || null } }), Date.now());
  }
}
db.exec('PRAGMA optimize'); // o SQLite atualiza as estatísticas que usa para escolher os índices
