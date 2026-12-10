// Prévia dos links no WhatsApp, Discord, Telegram etc. Os robôs dessas redes não rodam JavaScript: as tags og: e twitter:
// saem prontas no HTML da própria rota.
// - /invite/<código>: convite de servidor que ainda vale;
// - /convite/<código>: código de cadastro que ainda vale e já põe num servidor (server/signup.js);
// - /s/<id>: link de servidor público (Config. do servidor › Acesso › "Público"; menu do servidor › Copiar link do servidor).
// Mostra o nome, a descrição (a do servidor público, senão o texto do "Sobre nós", senão "N membros") e o banner do
// "Sobre nós" (Boas-vindas). Sem banner: a imagem padrão do Resenha (public/og-resenha.jpg). Servidor privado só aparece
// com um convite válido; convite vencido, esgotado ou inválido, e /s/ de servidor privado: a prévia genérica do Resenha.
// O banner vai em JPEG 1200x630 leve (GET /og/<arquivo>), gerado uma vez pelo ffmpeg e guardado ao lado do original;
// se o ffmpeg falhar, vai a imagem padrão.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { normCode } from './signup.js';

const FILE = /^\/files\/([a-f0-9]{24}\.(?:png|jpe?g|webp))\//i;
const OG_FILE = /^[a-f0-9]{24}\.(png|jpe?g|webp)$/i;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
export const GENERIC = { title: 'Resenha', description: 'Chat, voz, vídeo e transmissão de tela com os seus amigos, no seu servidor.' };

export function createPreview({ get, uploadDir, publicUrl = () => '', ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg' }) {
  const live = (i, now = Date.now()) => i && !(i.expires_at && i.expires_at <= now) && !(i.max_uses > 0 && i.uses >= i.max_uses);
  const aboutOf = (gid) => {
    let blocks = null; try { blocks = JSON.parse(get('SELECT blocks FROM guild_welcome WHERE guild_id=?', gid)?.blocks || 'null'); } catch { blocks = null; }
    return (Array.isArray(blocks) ? blocks : []).find(b => b?.type === 'about') || null;
  };
  const guildInfo = (gid) => {
    const g = get('SELECT id, name, description FROM guilds WHERE id=?', gid); if (!g) return null;
    const ab = aboutOf(gid), n = get('SELECT COUNT(*) n FROM members WHERE guild_id=?', gid)?.n || 0;
    const intro = (() => { try { return JSON.parse(get('SELECT data FROM guild_onboarding WHERE guild_id=?', gid)?.data || '{}').intro || ''; } catch { return ''; } })();
    const img = FILE.exec(String(ab?.img || ''))?.[1];
    return {
      title: cut(g.name, 80),
      description: cut(g.description || ab?.text || intro || `Servidor no Resenha · ${n} ${n === 1 ? 'membro' : 'membros'}`, 200),
      img: img && fs.existsSync(path.join(uploadDir, img)) ? '/og/' + img : null,
    };
  };
  // o que mostrar para este caminho (null: não é rota de prévia)
  function info(p) {
    let m = /^\/invite\/([\w-]{1,64})\/?$/.exec(p);
    if (m) { const i = get('SELECT guild_id, expires_at, max_uses, uses FROM invites WHERE code=?', m[1]); return (live(i) && guildInfo(i.guild_id)) || GENERIC; }
    m = /^\/convite\/([\w-]{4,40})\/?$/.exec(p);
    if (m) {
      let c = null; try { c = get('SELECT guild_id, expires_at, max_uses, uses, revoked_at FROM signup_codes WHERE code=?', normCode(m[1])); } catch { c = null; } // tabela do server/signup.js
      return (c && !c.revoked_at && live(c) && c.guild_id && guildInfo(c.guild_id)) || GENERIC;
    }
    m = /^\/s\/(\d{1,24})\/?$/.exec(p);
    if (m) return (get('SELECT 1 x FROM guilds WHERE id=? AND access_mode=?', m[1], 'public') && guildInfo(m[1])) || GENERIC;
    return null;
  }
  const base = (req) => String(publicUrl() || `https://${req.get('host')}`).replace(/\/+$/, '');
  // tags da página (troca o título e a descrição do index.html e põe as og:/twitter: antes do </head>)
  function inject(html, req, x) {
    const b = base(req), img = b + (x.img || '/og-resenha.jpg'), url = b + req.path;
    const tags = [
      ['property', 'og:type', 'website'], ['property', 'og:site_name', 'Resenha'], ['property', 'og:title', x.title],
      ['property', 'og:description', x.description], ['property', 'og:url', url], ['property', 'og:image', img],
      ['property', 'og:image:type', 'image/jpeg'], ['property', 'og:image:width', '1200'], ['property', 'og:image:height', '630'],
      ['name', 'twitter:card', 'summary_large_image'], ['name', 'twitter:title', x.title], ['name', 'twitter:description', x.description], ['name', 'twitter:image', img],
    ].map(([k, n, v]) => `<meta ${k}="${n}" content="${esc(v)}">`).join('\n');
    const title = x === GENERIC ? 'Resenha' : `${x.title} · Resenha`;
    return html.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
      .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(x.description)}">`)
      .replace('</head>', tags + '\n</head>');
  }
  // banner em JPEG 1200x630 (recorte do centro), uma vez por imagem; fila de 1 em 1
  const pending = new Map(); let chain = Promise.resolve();
  const make = (src, out) => new Promise((ok) => {
    const tmp = out + '.tmp.jpg';
    const p = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-frames:v', '1',
      '-vf', 'scale=1200:630:force_original_aspect_ratio=increase,crop=1200:630', '-q:v', '5', tmp], { stdio: 'ignore', windowsHide: true });
    const t = setTimeout(() => p.kill('SIGKILL'), 20000);
    p.on('error', () => { clearTimeout(t); ok(false); });
    p.on('close', (code) => { clearTimeout(t); if (code === 0 && fs.existsSync(tmp)) { fs.renameSync(tmp, out); ok(true); } else { try { fs.unlinkSync(tmp); } catch { } ok(false); } });
  });
  function image(req, res) {
    const f = path.basename(String(req.params.f || ''));
    if (!OG_FILE.test(f)) return res.sendStatus(404);
    const src = path.join(uploadDir, f), out = src + '.og.jpg';
    const done = (ok) => {
      if (!ok) return res.redirect(302, '/og-resenha.jpg');
      res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=86400' }); res.type('image/jpeg'); res.sendFile(path.resolve(out));
    };
    if (fs.existsSync(out)) return done(true);
    if (!fs.existsSync(src)) return res.sendStatus(404);
    if (!pending.has(f)) pending.set(f, (chain = chain.then(() => make(src, out))).finally(() => pending.delete(f)));
    // sendFile exige caminho absoluto (DATA_DIR pode ser relativo); um erro aqui não derruba o servidor
    pending.get(f).then(done, () => done(false)).catch(() => { if (!res.headersSent) res.sendStatus(500); });
  }
  return { info, inject, image };
}
