// Gera os ícones dos botões da miniatura na barra de tarefas (desktop/thumbar.js) a partir dos mesmos desenhos do app
// (public/icones.js): build/thumb-<nome>.png (16 px) e @2x (32 px, telas com escala). Claro com contorno escuro, ou vermelho
// para "desligado" e "sair": legível com a barra no tema claro e no escuro.
//   node desktop/make-thumb-icons.mjs        (BROWSER=<caminho do Chrome/Edge> se não for o Edge padrão do Windows)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const util = fs.readFileSync(path.join(here, '..', 'public', 'icones.js'), 'utf8');
const pathOf = (n) => { const m = new RegExp(`^\\s+${n}: '([^']+)'`, 'm').exec(util); if (!m) throw new Error('ícone não encontrado: ' + n); return m[1]; };
const RED = '#f23f43', LIGHT = '#f2f3f5';
const ICONS = { mic: LIGHT, micoff: RED, headset: LIGHT, headoff: RED, phoneoff: RED };
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  for (const [name, color] of Object.entries(ICONS)) for (const [size, suffix] of [[16, ''], [32, '@2x']]) {
    await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
    // contorno por baixo do desenho (paint-order): ~1 px escuro em volta, sem engrossar o traço
    await page.setContent(`<style>html,body{margin:0;background:transparent}</style><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-1 -1 26 26"><path d="${pathOf(name)}" fill="${color}" stroke="rgba(0,0,0,.7)" stroke-width="${48 / size}" stroke-linejoin="round" paint-order="stroke"/></svg>`);
    const out = path.join(here, 'build', `thumb-${name}${suffix}.png`);
    await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    console.log(out, fs.statSync(out).size, 'bytes');
  }
} finally { await browser.close(); }
