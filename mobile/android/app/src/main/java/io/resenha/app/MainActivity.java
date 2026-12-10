package io.resenha.app;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.EdgeToEdge;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    // Chamada em segundo plano (teste do Android). A página diz se está numa sala de voz (window.__lc.voice.active,
    // public/app.js): o app pergunta a cada 2 s (5 s fora da tela) e, em chamada, liga o CallService (notificação fixa,
    // microfone e som seguem com a tela bloqueada ou em outro app). Ao voltar, um aviso curto mostra o que aconteceu fora
    // da tela (para o teste: quanto tempo e em quantas checagens a página seguia na chamada).
    // em chamada ou entrando de novo sozinho (rede ruim, troca de Wi-Fi para 4G: _joinTo, public/voice.js):
    // '1' com o microfone ligado, '2' no mudo (ou surdo), '0' fora de chamada
    private static final String PROBE = "(function(){try{var v=window.__lc&&window.__lc.voice;return v&&(v.active||v._joinTo)?(v.muted||v.deafened?'2':'1'):'0'}catch(e){return '0'}})()";
    // botões da notificação (CallService): o mesmo que os botões Mudo e Sair da tela (public/userbar.js, public/mobilecall.js)
    private static final String JS_MUDO = "(function(){try{window.__lc.voiceToggle('mute')}catch(e){}})()";
    private static final String JS_SAIR = "(function(){try{window.__lc.voice.leave()}catch(e){}})()";
    private final Handler loop = new Handler(Looper.getMainLooper());
    private boolean visible = false, askedNotif = false, askedBattery = false;
    // "fora da chamada" seguidos: o serviço só para depois de 2 com o app à vista (não pisca numa reentrada) e de 12 (~1 min)
    // fora da tela. Fora da tela o Android não deixa ligar o serviço de novo: desligar numa queda curta (troca de rede, a
    // página entrando de novo na sala) cortava o microfone e a chamada morria até a pessoa abrir o app
    private int offCount = 0;
    private static final int OFF_VISIVEL = 2, OFF_ESCONDIDO = 12;
    private boolean saindo = false; // tocou em Sair na notificação: desliga na próxima checagem, mesmo fora da tela
    private boolean micTentado = false; // já tentou pôr o microfone no serviço nesta vez que o app apareceu (uma vez só)
    private String ultimaFalha = null; // o mesmo aviso não repete na mesma chamada
    private long hiddenAt = 0;
    private int hiddenChecks = 0, hiddenInCall = 0, hiddenService = 0;
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            probe();
            loop.postDelayed(this, visible ? 2000 : 5000);
        }
    };
    private final CallService.Acoes acoes = (acao) -> loop.post(() -> {
        WebView wv = bridge != null ? bridge.getWebView() : null;
        if (wv == null) return;
        boolean sair = CallService.ACT_SAIR.equals(acao);
        wv.evaluateJavascript(sair ? JS_SAIR : JS_MUDO, null);
        if (sair) saindo = true; // a próxima checagem fora da chamada já desliga o serviço (sem esperar)
        loop.postDelayed(this::probe, 400); // redesenha a notificação (mudo) ou desliga (saiu) logo
    });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SaidaAudioPlugin.class); // saída de áudio da chamada (#156): antes do super, que monta a ponte com a página
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // a página continua com prioridade alta mesmo fora da tela: sem isso o Android pode congelar ou matar o processo
        // que desenha a página (e com ele a chamada) quando o app sai da frente
        WebView wv = bridge != null ? bridge.getWebView() : null;
        if (wv != null) wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        CallService.acoes = acoes;
        loop.post(tick);
    }

    @Override
    public void onResume() {
        super.onResume();
        visible = true;
        micTentado = false;
        if (hiddenAt > 0) {
            long s = (SystemClock.elapsedRealtime() - hiddenAt) / 1000;
            if (s >= 20 && hiddenChecks > 0) {
                Toast.makeText(this, "Fora da tela: " + (s / 60) + " min " + (s % 60) + " s · em chamada em " + hiddenInCall + " de "
                    + hiddenChecks + " checagens · notificação em " + hiddenService, Toast.LENGTH_LONG).show();
            }
            hiddenAt = 0;
        }
        probe();
    }

    @Override
    public void onPause() {
        super.onPause();
        probe(); // última olhada com o app ainda na frente (o Android só deixa ligar o serviço do microfone assim): entrou
        visible = false; // na sala e bloqueou a tela em menos de 2 s ainda liga
    }

    @Override
    public void onStop() {
        super.onStop();
        hiddenAt = SystemClock.elapsedRealtime();
        hiddenChecks = hiddenInCall = hiddenService = 0;
    }

    @Override
    public void onDestroy() {
        loop.removeCallbacksAndMessages(null);
        if (CallService.acoes == acoes) CallService.acoes = null; // tela recriada: a nova já se registrou
        if (isFinishing()) CallService.stop(this);
        super.onDestroy();
    }

    private void probe() {
        WebView wv = bridge != null ? bridge.getWebView() : null;
        if (wv == null) return;
        // à vista quando perguntou (a resposta chega depois do onPause) e sem estar fechando (nota do QA no #71)
        final boolean canStart = visible && !isFinishing();
        wv.evaluateJavascript(PROBE, (v) -> {
            boolean mudo = "\"2\"".equals(v), on = mudo || "\"1\"".equals(v);
            if (hiddenAt > 0) { hiddenChecks++; if (on) hiddenInCall++; if (CallService.running) hiddenService++; }
            offCount = on ? 0 : offCount + 1;
            if (on) saindo = false;
            SaidaAudioPlugin.chamada(on); // começa, confere ou devolve a saída de áudio escolhida (#156)
            // o serviço do microfone só liga com a permissão do microfone dada (senão o Android derruba o app)
            boolean mic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (on && mic && canStart && (!CallService.running || (!CallService.micOk && !micTentado))) {
                // liga; ou, se ligou só com o som (o Android recusou o microfone), tenta pôr o microfone agora que está à vista
                if (CallService.running) micTentado = true;
                askNotifications();
                if (CallService.start(this, mudo)) askBattery(); // fora da tela o Android recusa: tenta de novo quando o app aparecer
            } else if (on && CallService.running) {
                CallService.refresh(this, mudo); // mudo mudou (tela, fone ou notificação): troca o botão da notificação
            } else if (CallService.running && (saindo ? offCount >= 1 : offCount >= (visible ? OFF_VISIVEL : OFF_ESCONDIDO))) {
                // vale também com a tela recriada (fonte maior, tema): o serviço é do processo, não desta tela
                CallService.stop(this);
                saindo = false;
                ultimaFalha = null;
            }
            // deu errado ligar o serviço ou pôr o microfone: a pessoa fica sabendo (uma vez por motivo), com o app à vista
            String f = CallService.falha;
            if (f != null && visible) {
                CallService.falha = null;
                if (!f.equals(ultimaFalha)) Toast.makeText(this, "A chamada pode parar com a tela bloqueada: " + f + ".", Toast.LENGTH_LONG).show();
                ultimaFalha = f;
            }
        });
    }

    // Economia de bateria (Samsung, Xiaomi e outros congelam o app mesmo com a notificação da chamada): na primeira chamada,
    // uma vez só, explica e abre o pedido do Android para deixar o Resenha sem restrição. "Agora não" não pergunta de novo;
    // dá para mudar depois nas configurações do Android (Apps › Resenha › Bateria)
    private void askBattery() {
        if (askedBattery) return;
        askedBattery = true;
        PowerManager pm = getSystemService(PowerManager.class);
        if (pm == null || pm.isIgnoringBatteryOptimizations(getPackageName())) return;
        SharedPreferences sp = getSharedPreferences("resenha", MODE_PRIVATE);
        if (sp.getBoolean("bateriaPerguntada", false)) return;
        sp.edit().putBoolean("bateriaPerguntada", true).apply();
        new AlertDialog.Builder(this)
            .setTitle("Chamada com a tela bloqueada")
            .setMessage("Para a chamada não cair quando você bloquear a tela ou abrir outro app, deixe o Resenha usar a bateria sem restrição. O Resenha só fica acordado enquanto você está numa sala de voz.")
            .setNegativeButton("Agora não", null)
            .setPositiveButton("Permitir", (d, w) -> {
                try {
                    startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
                } catch (Exception e) {
                    try { startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); } catch (Exception ignored) { }
                }
            })
            .show();
    }

    // Android 13+: sem esta permissão a chamada segue, mas a notificação não aparece
    private void askNotifications() {
        if (askedNotif || Build.VERSION.SDK_INT < 33) return;
        askedNotif = true;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[] { Manifest.permission.POST_NOTIFICATIONS }, 71);
        }
    }
}
