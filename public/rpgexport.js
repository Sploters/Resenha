// Exporta a ficha de personagem da Mesa de RPG. Carregado só no clique em "Exportar" (public/rpg.js).
//  - PDF: monta uma página própria, com CSS de impressão, num iframe escondido e abre a impressão do navegador ("Salvar
//    como PDF"). Nada de biblioteca de PDF.
//  - Word: um .docx mínimo montado aqui (o XML do Word dentro de um ZIP sem compressão), sem biblioteca.
// Recebe só dados prontos (rpg.js monta). As anotações privadas só chegam ao dono da ficha e ao mestre: o servidor tira esse
// campo para os outros (server/rpg.js), então quem não pode ver também não exporta.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fileName = (d, ext) => (String(d.name || 'ficha').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 60) || 'ficha') + ext;
// blocos de texto livre, na ordem da ficha; vazio não entra
export const textSecs = (d) => [['Características', d.skills], ['História', d.story], ...(d.flong || []), ['Observações', d.notes],
  d.pnotes != null && ['Anotações privadas (só o dono e o mestre veem)', d.pnotes]].filter((x) => x && String(x[1] || '').trim());
// linhas de "rótulo: valor" do topo
export const facts = (d) => [['Nível', d.level], ['Origem', d.origin], ['Classe', d.cls], ['Vida', d.hp], ['Recurso', d.res],
  ['Tags', (d.tags || []).join(', ')]].filter(([, v]) => v != null && String(v).trim() !== '');

// ---------- PDF (impressão do navegador) ----------
export function sheetHtml(d) {
  const list = (t, arr) => arr.length ? `<h2>${t}</h2><ul class="it">${arr.map((x) => `<li><b>${esc(x.name)}</b>${x.info ? ` <span>${esc(x.info)}</span>` : ''}${x.desc ? `<p>${esc(x.desc)}</p>` : ''}</li>`).join('')}</ul>` : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(d.name)} · ficha</title><style>
@page { size: A4; margin: 14mm; }
* { box-sizing: border-box; }
body { margin: 0; color: #111; background: #fff; font: 10.5pt/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
header { display: flex; gap: 14px; align-items: center; border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 10px; }
header img { width: 30mm; height: 30mm; object-fit: cover; border-radius: 6px; border: 1px solid #ccc; }
h1 { font-size: 20pt; margin: 0; } .sub { color: #555; margin-top: 2px; }
h2 { font-size: 12pt; margin: 14px 0 6px; border-bottom: 1px solid #bbb; padding-bottom: 2px; break-after: avoid; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 2px 12px; margin: 0; } dt { font-weight: 600; } dd { margin: 0; }
table { border-collapse: collapse; } td, th { border: 1px solid #bbb; padding: 3px 8px; text-align: center; } th { background: #eee; }
.txt { white-space: pre-wrap; margin: 0; break-inside: avoid-page; }
ul.it { margin: 0; padding-left: 18px; } ul.it li { margin: 3px 0; break-inside: avoid; } ul.it span { color: #555; } ul.it p { margin: 2px 0 0; white-space: pre-wrap; }
</style></head><body>
<header>${d.img ? `<img src="${esc(d.img)}" alt="">` : ''}<div><h1>${esc(d.name)}</h1><div class="sub">${esc(d.sub || '')}</div></div></header>
<dl>${facts(d).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
${(d.fgroups || []).map(([g, l]) => `<h2>${esc(g)}</h2><dl>${l.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`).join('')}
${d.attrs.length ? `<h2>Atributos</h2><table><tr>${d.attrs.map((a) => `<th>${esc(a.k)}</th>`).join('')}</tr><tr>${d.attrs.map((a) => `<td>${esc(a.v)}${a.mod ? ` (${esc(a.mod)})` : ''}</td>`).join('')}</tr></table>` : ''}
${list('Itens', d.items)}${list('Habilidades', d.abil)}
${textSecs(d).map(([t, v]) => `<h2>${esc(t)}</h2><p class="txt">${esc(v)}</p>`).join('')}
${d.oldf?.length ? `<h2>Campos antigos</h2><dl>${d.oldf.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
</body></html>`;
}
export function printSheet(d) {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  const done = () => setTimeout(() => f.remove(), 1000);
  f.onload = () => {
    const w = f.contentWindow, imgs = [...f.contentDocument.images];
    // espera a imagem (até 3 s) para ela sair no PDF
    Promise.race([Promise.all(imgs.map((i) => i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; }))), new Promise((r) => setTimeout(r, 3000))])
      .then(() => { w.addEventListener('afterprint', done, { once: true }); w.focus(); w.print(); setTimeout(done, 60000); });
  };
  f.srcdoc = sheetHtml(d);
  document.body.append(f);
}

// ---------- Word (.docx) ----------
const xe = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
// um parágrafo; quebras de linha viram <w:br/>
const run = (t, o = {}) => `<w:r>${o.b || o.sz || o.color ? `<w:rPr>${o.b ? '<w:b/>' : ''}${o.color ? `<w:color w:val="${o.color}"/>` : ''}${o.sz ? `<w:sz w:val="${o.sz}"/>` : ''}</w:rPr>` : ''}${String(t ?? '').split('\n').map((l, i) => `${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${xe(l)}</w:t>`).join('')}</w:r>`;
const para = (runs, o = {}) => `<w:p>${o.after != null || o.before != null ? `<w:pPr><w:spacing${o.before != null ? ` w:before="${o.before}"` : ''}${o.after != null ? ` w:after="${o.after}"` : ''}/></w:pPr>` : ''}${runs}</w:p>`;
const EMU = 9525; // 1 px (96 dpi) em EMU
const drawing = (cx, cy) => `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Imagem"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="imagem.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rImg"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
export function docxXml(d, img) {
  const h1 = (t) => para(run(t, { b: true, sz: 40 }), { after: 60 }), h2 = (t) => para(run(t, { b: true, sz: 28 }), { before: 240, after: 80 });
  const body = [];
  if (img) body.push(para(drawing(img.w * EMU, img.h * EMU)));
  body.push(h1(d.name), d.sub ? para(run(d.sub, { color: '555555' })) : '');
  for (const [k, v] of facts(d)) body.push(para(run(k + ': ', { b: true }) + run(v), { after: 40 }));
  if (!img && d.img) body.push(para(run('Imagem: ', { b: true }) + run(d.img), { after: 40 }));
  if (d.attrs.length) {
    const cell = (t, b) => `<w:tc><w:p><w:pPr><w:jc w:val="center"/></w:pPr>${run(t, { b })}</w:p></w:tc>`;
    body.push(h2('Atributos'), `<w:tbl><w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:color="BBBBBB"/>`).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${d.attrs.map(() => `<w:gridCol w:w="${Math.floor(9000 / d.attrs.length)}"/>`).join('')}</w:tblGrid>`
      + `<w:tr>${d.attrs.map((a) => cell(a.k, true)).join('')}</w:tr><w:tr>${d.attrs.map((a) => cell(`${a.v}${a.mod ? ` (${a.mod})` : ''}`)).join('')}</w:tr></w:tbl>`);
  }
  const kv = (t, rows) => { if (!rows?.length) return; body.push(h2(t)); for (const [k, v] of rows) body.push(para(run(k + ': ', { b: true }) + run(v), { after: 40 })); };
  for (const [g, l] of d.fgroups || []) kv(g, l); // campos do modelo, por seção
  const list = (t, arr) => { if (!arr.length) return; body.push(h2(t)); for (const x of arr) body.push(para(run('• ' + x.name, { b: true }) + (x.info ? run('  ' + x.info, { color: '555555' }) : '') + (x.desc ? run('\n' + x.desc) : ''), { after: 80 })); };
  list('Itens', d.items); list('Habilidades', d.abil);
  for (const [t, v] of textSecs(d)) body.push(h2(t), para(run(v)));
  kv('Campos antigos', d.oldf);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}
export function docxFiles(d, img) {
  const enc = (s) => new TextEncoder().encode(s);
  return [
    ['[Content_Types].xml', enc(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`)],
    ['_rels/.rels', enc(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`)],
    ['word/_rels/document.xml.rels', enc(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${img ? '<Relationship Id="rImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/imagem.png"/>' : ''}</Relationships>`)],
    ['word/document.xml', enc(docxXml(d, img))],
    ...(img ? [['word/media/imagem.png', img.png]] : []),
  ];
}
// ZIP sem compressão (método 0): cabeçalho local + dados de cada arquivo, diretório central e o fim
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function zip(files) {
  const parts = [], central = []; let off = 0;
  for (const [name, data] of files) {
    const nm = new TextEncoder().encode(name), crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint32(10, 0x00210000, true); // 01/01/1980
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nm.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), nm, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint32(12, 0x00210000, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), nm);
    off += 30 + nm.length + data.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
// imagem do personagem como PNG (canvas), até 180 px de lado. Imagem de outro site sem permissão (CORS) não entra no
// arquivo: aí vai o endereço dela como texto
async function pngOf(url) {
  if (!url) return null;
  try {
    const im = new Image(); im.crossOrigin = 'anonymous'; im.src = url; await im.decode();
    const s = Math.min(1, 180 / Math.max(im.naturalWidth, im.naturalHeight)), w = Math.max(1, Math.round(im.naturalWidth * s)), h = Math.max(1, Math.round(im.naturalHeight * s));
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(im, 0, 0, w, h);
    const b = await new Promise((r) => c.toBlob(r, 'image/png')); if (!b) return null;
    return { w, h, png: new Uint8Array(await b.arrayBuffer()) };
  } catch { return null; }
}
export async function docxSheet(d) {
  const blob = zip(docxFiles(d, await pngOf(d.img)));
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fileName(d, '.docx');
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
