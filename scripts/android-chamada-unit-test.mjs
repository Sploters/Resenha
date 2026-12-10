// Chamada em segundo plano no app Android (mobile/android: CallService.java, MainActivity.java, manifesto): confere no
// código as correções do bug "a chamada para ao bloquear a tela" (não há aparelho no CI; o APK é montado em
// .github/workflows/android-apk.yml e o teste de verdade é num celular).
// - o serviço não para quando o Android recusa o tipo microfone: segue com o som e tenta o microfone de novo à vista;
// - o tipo microfone só é pedido no Android 11+ (no 10 ele derrubava o serviço na hora);
// - fora da tela o serviço só desliga depois de ~1 min fora da chamada (ou com Sair na notificação), não em 10 s;
// - o pedido de bateria sem restrição existe e está no manifesto.
// Uso: node scripts/android-chamada-unit-test.mjs
// tempo-ci: 1
import fs from 'node:fs';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const dir = 'mobile/android/app/src/main/';
const svc = fs.readFileSync(dir + 'java/io/resenha/app/CallService.java', 'utf8');
const act = fs.readFileSync(dir + 'java/io/resenha/app/MainActivity.java', 'utf8');
const man = fs.readFileSync(dir + 'AndroidManifest.xml', 'utf8');

const start = svc.slice(svc.indexOf('boolean mudo = intent'), svc.indexOf('public void onTaskRemoved')); // o início normal (depois das ações dos botões e da câmera)
const catch1 = start.slice(start.indexOf('} catch (Exception e) {'), start.indexOf('muted = mudo;'));
ok(/tipos\(false(, false)?\)/.test(catch1) && /micOk = false/.test(catch1), 'microfone recusado: o serviço segue só com o som (tipos(false))');
ok(catch1.indexOf('stopSelf()') > catch1.indexOf('catch (Exception e2)'), 'só para se nem o som o Android aceitar');
ok(/SDK_INT >= 30\) t \|= ServiceInfo\.FOREGROUND_SERVICE_TYPE_MICROPHONE/.test(svc), 'tipo microfone só no Android 11+ (API 30)');
ok(/FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK/.test(svc.slice(svc.indexOf('private static int tipos'))), 'o som da chamada também segura o serviço (mediaPlayback)');
ok(/OFF_VISIVEL = 2, OFF_ESCONDIDO = 12/.test(act) && /visible \? OFF_VISIVEL : OFF_ESCONDIDO/.test(act), 'fora da tela: só desliga depois de 12 checagens (~1 min) fora da chamada');
ok(/saindo \? offCount >= 1/.test(act) && /if \(sair\) saindo = true/.test(act), 'Sair na notificação desliga na próxima checagem');
ok(/!CallService\.micOk && !micTentado/.test(act), 'à vista, tenta pôr o microfone de novo (uma vez por vez que o app aparece)');
ok(/ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/.test(act) && /bateriaPerguntada/.test(act), 'pede bateria sem restrição uma vez só');
ok(/REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/.test(man) && /FOREGROUND_SERVICE_MEDIA_PLAYBACK/.test(man) && /foregroundServiceType="microphone(\|camera)?\|mediaPlayback"/.test(man), 'manifesto: permissões e tipos do serviço');
ok(/A chamada pode parar com a tela bloqueada/.test(act), 'falha ao ligar o serviço vira aviso para a pessoa');
console.log(fails ? `\n${fails} FALHA(S)` : '\nandroid-chamada-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
