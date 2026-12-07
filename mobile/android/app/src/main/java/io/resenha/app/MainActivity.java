package io.resenha.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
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
    // em chamada ou entrando de novo sozinho (rede ruim, troca de Wi-Fi para 4G: _joinTo, public/voice.js)
    private static final String PROBE = "(function(){try{var v=window.__lc&&window.__lc.voice;return v&&(v.active||v._joinTo)?'1':'0'}catch(e){return '0'}})()";
    private final Handler loop = new Handler(Looper.getMainLooper());
    private boolean visible = false, askedNotif = false;
    private int offCount = 0; // "fora da chamada" seguidos: o serviço só para depois de 2 (não pisca numa reentrada)
    private long hiddenAt = 0;
    private int hiddenChecks = 0, hiddenInCall = 0, hiddenService = 0;
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            probe();
            loop.postDelayed(this, visible ? 2000 : 5000);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // a página continua com prioridade alta mesmo fora da tela: sem isso o Android pode congelar ou matar o processo
        // que desenha a página (e com ele a chamada) quando o app sai da frente
        WebView wv = bridge != null ? bridge.getWebView() : null;
        if (wv != null) wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        loop.post(tick);
    }

    @Override
    public void onResume() {
        super.onResume();
        visible = true;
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
        loop.removeCallbacks(tick);
        if (isFinishing()) CallService.stop(this);
        super.onDestroy();
    }

    private void probe() {
        WebView wv = bridge != null ? bridge.getWebView() : null;
        if (wv == null) return;
        final boolean canStart = visible; // à vista quando perguntou (a resposta chega depois do onPause)
        wv.evaluateJavascript(PROBE, (v) -> {
            boolean on = "\"1\"".equals(v);
            if (hiddenAt > 0) { hiddenChecks++; if (on) hiddenInCall++; if (CallService.running) hiddenService++; }
            offCount = on ? 0 : offCount + 1;
            // o serviço do microfone só liga com a permissão do microfone dada (senão o Android derruba o app)
            boolean mic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (on && mic && canStart && !CallService.running) {
                askNotifications();
                CallService.start(this); // fora da tela o Android recusa: tenta de novo na próxima vez que o app aparecer
            } else if (offCount >= 2 && CallService.running) {
                // vale também com a tela recriada (fonte maior, tema): o serviço é do processo, não desta tela
                CallService.stop(this);
            }
        });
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
