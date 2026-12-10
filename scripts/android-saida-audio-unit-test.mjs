// Saída de áudio da chamada no app Android (#156; mobile/android: SaidaAudioPlugin.java, MainActivity.java, manifesto):
// confere no código as regras do pedido (não há aparelho no CI; o APK é montado em .github/workflows/android-apk.yml e o
// teste de verdade é num celular com fone com fio e Bluetooth). A parte da página é scripts/saida-audio-test.mjs.
// Uso: node scripts/android-saida-audio-unit-test.mjs
// tempo-ci: 1
import fs from 'node:fs';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const dir = 'mobile/android/app/src/main/';
const pl = fs.readFileSync(dir + 'java/io/resenha/app/SaidaAudioPlugin.java', 'utf8');
const act = fs.readFileSync(dir + 'java/io/resenha/app/MainActivity.java', 'utf8');
const man = fs.readFileSync(dir + 'AndroidManifest.xml', 'utf8');
const js = fs.readFileSync('public/saidaaudio.js', 'utf8');
const fn = (nome) => { const i = pl.indexOf(nome); return i < 0 ? '' : pl.slice(i, pl.indexOf('\n    }\n', i) > 0 ? pl.indexOf('\n    }\n', i) : pl.indexOf('\r\n    }\r\n', i)); };

ok(/@CapacitorPlugin\(name = "SaidaAudio"\)/.test(pl) && /nativePromise\('SaidaAudio', 'listar'/.test(js) && /nativePromise\('SaidaAudio', 'escolher'/.test(js), 'plugin "SaidaAudio" com listar e escolher, usados pela página');
ok(/@PluginMethod\s+public void listar/.test(pl) && /@PluginMethod\s+public void escolher/.test(pl), 'listar e escolher são métodos do plugin');
ok(/notifyListeners\("mudou"/.test(pl) && /eventName: 'mudou'/.test(js), 'troca sozinha avisa a página (evento "mudou")');
ok(act.indexOf('registerPlugin(SaidaAudioPlugin.class)') > 0 && act.indexOf('registerPlugin(SaidaAudioPlugin.class)') < act.indexOf('super.onCreate'), 'plugin registrado antes do super.onCreate');
ok(/SaidaAudioPlugin\.chamada\(on\)/.test(act), 'a checagem da chamada (MainActivity.probe) avisa o plugin');
for (const t of ['TYPE_BUILTIN_SPEAKER', 'TYPE_BUILTIN_EARPIECE', 'TYPE_WIRED_HEADSET', 'TYPE_USB_HEADSET', 'TYPE_BLUETOOTH_SCO', 'TYPE_BLE_HEADSET']) ok(pl.includes('AudioDeviceInfo.' + t), 'reconhece ' + t);
const pad = fn('private String padrao');
ok(pad.indexOf('FIO') < pad.indexOf('BT') && /saidaInterna", ALTO/.test(pad), 'padrão: fone com fio, Bluetooth, senão o último entre alto-falante e celular (começa no alto-falante)');
ok(/putString\("saidaAudio", id\)/.test(pl) && /putString\("saidaInterna", id\)/.test(pl), 'lembra a última escolha');
const conf = fn('private void conferir');
ok(/!antes\.contains\(k\)/.test(conf) && /atual = novo/.test(conf), 'fone conectado na chamada vira a saída sozinho');
ok(/!d\.contains\(atual\)\) atual = padrao\(d\)/.test(conf), 'fone desconectado: volta ao padrão');
ok(/registerAudioDeviceCallback/.test(pl) && /unregisterAudioDeviceCallback/.test(pl), 'ouve conectar e desconectar só durante a chamada');
const ap = fn('private void aplicar');
ok(/SDK_INT >= 31/.test(ap) && /setCommunicationDevice/.test(ap) && /setSpeakerphoneOn/.test(ap) && /startBluetoothSco/.test(ap), 'Android 12+: setCommunicationDevice; antes: alto-falante e Bluetooth do jeito antigo');
ok(/proximidade\(OUVIDO\.equals\(atual\)\)/.test(ap) && /PROXIMITY_SCREEN_OFF_WAKE_LOCK/.test(pl) && /RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY/.test(pl), 'celular perto do ouvido: sensor de proximidade apaga a tela (e só com ele)');
const dev = fn('private void devolver');
ok(/clearCommunicationDevice/.test(dev) && /proximidade\(false\)/.test(dev) && /devolver\(\)/.test(fn('private void naChamada')), 'fim da chamada: devolve a saída ao Android (Bluetooth sai do modo de ligação) e solta o sensor');
// Android 8 a 11 (#160, #161): ao sair, desliga o alto-falante que o app forçou; as marcas sobrevivem à tela recriada
ok(/if \(altoNosso\) \{ am\.setSpeakerphoneOn\(false\)/.test(dev) && /altoNosso = alto;/.test(ap), 'Android 8 a 11: ao sair da chamada, desliga o alto-falante que o app ligou (#160)');
ok(/private static boolean scoNosso = false, altoNosso = false;/.test(pl) && /if \(scoNosso\) \{ am\.setBluetoothScoOn\(false\); am\.stopBluetoothSco\(\)/.test(dev), 'Android 8 a 11: a marca do modo de ligação do Bluetooth é estática e vale para a tela recriada (#161)');
ok(/android\.permission\.BLUETOOTH" android:maxSdkVersion="30"/.test(man) && /MODIFY_AUDIO_SETTINGS/.test(man), 'manifesto: Bluetooth só até o Android 11, ajuste de áudio');
console.log(fails ? `\n${fails} FALHA(S)` : '\nandroid-saida-audio-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
