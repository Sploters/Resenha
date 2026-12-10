// Saída de áudio da chamada no app Android (#156; o lado nativo é mobile/android/app/src/main/java/io/resenha/app/
// SaidaAudioPlugin.java): botão na barra da chamada (stage.js) para trocar entre alto-falante, celular perto do ouvido,
// fone com fio e Bluetooth (só os que estão ligados). O app lembra a última escolha e troca sozinho quando um fone conecta
// ou sai (evento "mudou"). Fora do app, ou num APK antigo sem o plugin, o botão não aparece.
import { h, icon } from './util.js';
import { menu, toast } from './state.js';

const NOME = { speaker: 'Alto-falante', earpiece: 'Celular (perto do ouvido)', wired: 'Fone com fio', bluetooth: 'Bluetooth' };
const ICONE = { speaker: 'vol', earpiece: 'phone', wired: 'headset', bluetooth: 'bt' };
const DICA = { earpiece: 'A tela apaga quando encosta no rosto', bluetooth: 'Na chamada o fone usa o som de ligação' };
let st = null, ligado = false, redesenha = null;
const cap = () => window.Capacitor;
const valido = (d) => d && Array.isArray(d.itens);

// estado do app ({ itens: [{ id, nome? }], atual, emChamada }) ou null; na 1ª vez pergunta ao app e redesenha quando ele responde
export function saidaAudio(onChange) {
  redesenha = onChange;
  const c = cap(); if (!c?.nativePromise) return null;
  if (!ligado) {
    ligado = true;
    try { c.nativeCallback?.('SaidaAudio', 'addListener', { eventName: 'mudou' }, (d) => { if (valido(d)) { st = d; redesenha?.(); } }); } catch { /* APK sem o plugin */ }
    c.nativePromise('SaidaAudio', 'listar', {}).then((d) => { if (valido(d)) { st = d; redesenha?.(); } }, () => { /* APK sem o plugin: sem botão */ });
  }
  return st;
}

function escolher(id) {
  cap()?.nativePromise('SaidaAudio', 'escolher', { id }).then((d) => { if (valido(d)) { st = d; redesenha?.(); } }, (e) => toast(e?.message || 'Não deu para trocar a saída de áudio', true));
}

function abrir(e) {
  if (!st) return;
  menu(e, [{ head: 'Saída de áudio' }, ...st.itens.filter(i => NOME[i.id]).map(i => ({
    label: NOME[i.id] + (i.nome ? ' · ' + i.nome : ''), icon: ICONE[i.id], hint: DICA[i.id], radio: i.id === st.atual, fn: () => escolher(i.id),
  }))]);
}

// botão da barra: só em chamada no app e com mais de uma saída (tablet sem auricular e sem fone: nada para escolher)
export function saidaBotao() {
  if (!st?.atual || !(st.itens?.length > 1)) return null;
  const t = 'Saída de áudio: ' + (NOME[st.atual] || 'Alto-falante');
  return h('button.roundbtn.saida-audio', { type: 'button', title: t, 'aria-label': t, 'aria-haspopup': 'menu', onclick: abrir }, icon(ICONE[st.atual] || 'vol', 24));
}
