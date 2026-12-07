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
    // em chamada ou entrando de novo sozinho (rede ruim, troca de Wi-Fi para 4G: _joinTo, public/voice.js):
    // '1' com o microfone ligado, '2' no mudo (ou surdo), '0' fora de chamada; em chamada, depois de '|', o nome da sala e do
    // servidor para a notificação (BG5: aparece também na tela bloqueada)
    private static final String PROBE = "(function(){try{var L=window.__lc,v=L&&L.voice;if(!v||!(v.active||v._joinTo))return '0';"
        + "var st=v.muted||v.deafened?'2':'1',id=v.channelId,n='';try{var S=L.S;if(S.dms.has(id))n='Chamada privada';"
        + "else for(var g of S.guilds.values()){var c=g.channels.find(function(x){return x.id===id});if(c){n=c.name+(g.name?' · '+g.name:'');break}}}catch(e){}"
        + "return n?st+'|'+n:st}catch(e){return '0'}})()";
    // botões da notificação (CallService): o mesmo que os botões Mudo e Sair da tela (public/userbar.js, public/mobilecall.js)
    private static final String JS_MUDO = "(function(){try{window.__lc.voiceToggle('mute')}catch(e){}})()";
    private static final String JS_SAIR = "(function(){try{window.__lc.voice.leave()}catch(e){}})()";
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
    private final CallService.Acoes acoes = (acao) -> loop.post(() -> {
        WebView wv = bridge != null ? bridge.getWebView() : null;
        if (wv == null) return;
        boolean sair = CallService.ACT_SAIR.equals(acao);
        wv.evaluateJavascript(sair ? JS_SAIR : JS_MUDO, null);
        if (sair) offCount = 1; // a próxima checagem fora da chamada já desliga o serviço (sem esperar 2)
        loop.postDelayed(this::probe, 400); // redesenha a notificação (mudo) ou desliga (saiu) logo
    });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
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
        wv.evaluateJavascript(PROBE, (json) -> {
            String v = texto(json), estado = v, sala = "";
            int bar = v.indexOf('|');
            if (bar >= 0) { estado = v.substring(0, bar); sala = v.substring(bar + 1); }
            if (sala.length() > 60) sala = sala.substring(0, 60) + "…";
            boolean mudo = "2".equals(estado), on = mudo || "1".equals(estado);
            if (hiddenAt > 0) { hiddenChecks++; if (on) hiddenInCall++; if (CallService.running) hiddenService++; }
            offCount = on ? 0 : offCount + 1;
            // o serviço do microfone só liga com a permissão do microfone dada (senão o Android derruba o app)
            boolean mic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (on && mic && canStart && !CallService.running) {
                askNotifications();
                CallService.start(this, mudo, sala); // fora da tela o Android recusa: tenta de novo na próxima vez que o app aparecer
            } else if (on && CallService.running) {
                CallService.refresh(this, mudo, sala); // mudo ou sala mudou (tela, fone ou notificação): redesenha a notificação
            } else if (offCount >= 2 && CallService.running) {
                // vale também com a tela recriada (fonte maior, tema): o serviço é do processo, não desta tela
                CallService.stop(this);
            }
        });
    }

    /** resposta do evaluateJavascript (texto em JSON, com aspas e escapes) para o texto em si; null ou erro viram "" */
    private static String texto(String json) {
        if (json == null || json.length() < 2 || json.charAt(0) != '"') return "";
        try { return new org.json.JSONArray("[" + json + "]").optString(0, ""); } catch (Exception e) { return ""; }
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
