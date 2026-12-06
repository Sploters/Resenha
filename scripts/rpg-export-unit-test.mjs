// Exportar a ficha da Mesa de RPG (public/rpgexport.js): o .docx é um ZIP válido (CRC e diretório central) com o XML do
// Word, traz os campos da ficha e só traz as anotações privadas quando elas vieram (dono e mestre); a página de impressão
// escapa o texto. Uso: node scripts/rpg-export-unit-test.mjs
import { docxFiles, zip, sheetHtml, fileName, textSecs } from '../public/rpgexport.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const base = { name: 'Bruk <&>', sub: 'Meio-orc · Bárbaro · nível 1', level: 1, origin: 'Meio-orc', cls: 'Bárbaro', img: null, hp: '14 / 14', res: 'Fúria: 2 / 2', tags: ['faminto', 'leal'],
  attrs: [{ k: 'FOR', v: 16, mod: '+3' }, { k: 'DES', v: 12, mod: '+1' }], items: [{ name: 'Machado ×2', info: 'Arma · equipado', desc: 'Afiado' }], abil: [{ name: 'Fúria', info: 'Habilidade · 1 fúria', desc: '' }],
  skills: 'Forte', story: 'Veio das montanhas\nsozinho', notes: 'Deve 10 po', pnotes: 'Segredo do mestre' };
// leitor de ZIP mínimo: confere assinatura, CRC e tamanho de cada arquivo pelo diretório central
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function unzip(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), e = buf.length - 22;
  if (v.getUint32(e, true) !== 0x06054b50) throw new Error('sem fim do diretório');
  const n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true); const out = {};
  for (let i = 0; i < n; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('diretório central');
    const crc = v.getUint32(p + 16, true), size = v.getUint32(p + 24, true), nl = v.getUint16(p + 28, true), off = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl));
    if (v.getUint32(off, true) !== 0x04034b50) throw new Error('cabeçalho local de ' + name);
    const data = buf.subarray(off + 30 + v.getUint16(off + 26, true), off + 30 + v.getUint16(off + 26, true) + size);
    if (crc32(data) !== crc) throw new Error('CRC de ' + name);
    out[name] = data; p += 46 + nl;
  }
  return out;
}
const docx = async (d, img) => unzip(new Uint8Array(await zip(docxFiles(d, img)).arrayBuffer()));
const f1 = await docx(base);
ok(['[Content_Types].xml', '_rels/.rels', 'word/_rels/document.xml.rels', 'word/document.xml'].every(k => f1[k]), 'o .docx tem as partes do Word e o ZIP confere (CRC, diretório)', Object.keys(f1));
const doc = new TextDecoder().decode(f1['word/document.xml']);
ok(doc.includes('Bruk &lt;&amp;&gt;') && !doc.includes('Bruk <&>'), 'o texto vai escapado no XML');
ok(['Meio-orc', 'Bárbaro', '14 / 14', 'Fúria: 2 / 2', 'faminto, leal', 'FOR', '16 (+3)', 'Machado ×2', 'Arma · equipado', 'Afiado', 'Forte', 'Veio das montanhas', 'Deve 10 po'].every(t => doc.includes(t)), 'traz nível, origem, classe, vida, recurso, tags, atributos, itens, habilidades e textos');
ok(doc.includes('<w:br/>'), 'quebra de linha da história vira quebra no Word');
ok(/<w:tblPr>.*?<\/w:tblPr><w:tblGrid>(<w:gridCol w:w="\d+"\/>)+<\/w:tblGrid><w:tr>/.test(doc) && (doc.match(/<w:gridCol /g) || []).length === base.attrs.length, 'tabela dos atributos com w:tblGrid (uma coluna por atributo, exigido pelo padrão)');
ok(doc.includes('Segredo do mestre') && doc.includes('Anotações privadas'), 'com as anotações privadas (dono ou mestre), elas entram');
const tags = doc.match(/<\/?w:[a-zA-Z]+[^>]*?\/?>/g) || [], stack = [];
for (const t of tags) { if (t.endsWith('/>')) continue; const nm = t.match(/^<\/?(w:[a-zA-Z]+)/)[1]; if (t[1] === '/') { if (stack.pop() !== nm) { stack.push('ERRO'); break; } } else stack.push(nm); }
ok(stack.length === 0, 'as tags do XML do Word abrem e fecham certo', stack.slice(-3));
const f2 = await docx({ ...base, pnotes: null });
ok(!new TextDecoder().decode(f2['word/document.xml']).includes('Anotações privadas'), 'sem as anotações privadas (outro jogador), nada delas no arquivo');
ok(!textSecs({ ...base, pnotes: undefined }).some(([t]) => /privadas/.test(t)), '…e nem na página de impressão');
const f3 = await docx({ ...base, img: 'https://exemplo.com/a.png' }, { w: 10, h: 20, png: new Uint8Array([137, 80, 78, 71]) });
ok(f3['word/media/imagem.png']?.length === 4 && new TextDecoder().decode(f3['word/_rels/document.xml.rels']).includes('media/imagem.png') && new TextDecoder().decode(f3['word/document.xml']).includes('r:embed="rImg"'), 'com a imagem: vai dentro do arquivo, ligada ao documento');
ok(new TextDecoder().decode(f2['word/document.xml']).includes('Imagem: ') === false && new TextDecoder().decode((await docx({ ...base, img: 'https://x/y.png' }))['word/document.xml']).includes('https://x/y.png'), 'imagem que não deu para baixar: vai o endereço');
const html = sheetHtml({ ...base, name: '<script>x</script>' });
ok(!html.includes('<script>x') && html.includes('&lt;script&gt;') && html.includes('@page'), 'página de impressão: texto escapado e CSS de impressão');
// campos do modelo de ficha: seções na ordem do mestre, textos longos junto da história, campos antigos no fim
{
  const m = { ...base, fgroups: [['Identidade', [['NEX', '25%'], ['Patente', '—']]], ['Combate', [['PE', '4 / 6'], ['Defesa', '14']]]], flong: [['Proteção e resistências', 'Colete leve']], oldf: [['Antecedente', 'Soldado']] };
  const xml = new TextDecoder().decode((await docx(m))['word/document.xml']), page = sheetHtml(m);
  const pos = (t, x) => t.indexOf(x);
  ok(pos(xml, 'Identidade') > 0 && pos(xml, 'Identidade') < pos(xml, 'NEX') && pos(xml, 'NEX') < pos(xml, 'Combate') && pos(xml, 'Combate') < pos(xml, '4 / 6'), 'Word: seções do modelo na ordem, com os valores');
  ok(pos(page, '<h2>Identidade</h2>') > 0 && pos(page, '<h2>Identidade</h2>') < pos(page, '<h2>Combate</h2>') && page.includes('<dd>25%</dd>') && page.includes('<dd>—</dd>'), 'PDF: seções do modelo na ordem; vazio sai como —');
  ok(textSecs(m).map(([t]) => t).join('|').includes('História|Proteção e resistências|Observações'), 'texto longo do modelo entra depois da história');
  ok(xml.includes('Campos antigos') && xml.includes('Soldado') && page.includes('<h2>Campos antigos</h2>'), 'campos antigos no Word e no PDF');
  ok(!new TextDecoder().decode(f1['word/document.xml']).includes('Campos antigos') && !sheetHtml(base).includes('Campos antigos'), 'sem campos do modelo: nada a mais');
}
ok(fileName({ name: 'a/b:c' }, '.docx') === 'a_b_c.docx' && fileName({ name: '' }, '.docx') === 'ficha.docx', 'nome do arquivo sem caracteres proibidos');
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
