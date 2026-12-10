package io.resenha.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Chamada em segundo plano: serviço em primeiro plano do tipo "microphone" enquanto a pessoa está numa sala de voz. Com
 * ele o Android não corta o microfone nem o som da chamada com a tela bloqueada ou em outro app, e não congela o processo.
 * Segura a CPU (wake lock parcial) e o Wi-Fi (sem economia) durante a chamada.
 * Começa só com o app à vista (exigência do Android 14 para o microfone); para quando a chamada acaba ou quando a pessoa
 * fecha o app pela lista de apps recentes (stopWithTask no manifesto).
 * A notificação tem os botões Mudo (ou Ativar microfone) e Sair: o toque chega aqui e vai para a página
 * (MainActivity, por {@link #acoes}), que faz o mesmo que os botões da tela.
 */
public class CallService extends Service {
    private static final String CHANNEL = "chamada";
    private static final int NOTIF_ID = 1;
    static final String ACT_MUDO = "io.resenha.app.MUDO", ACT_SAIR = "io.resenha.app.SAIR";
    private static final String EXTRA_MUDO = "mudo";
    static volatile boolean running = false;
    /** estado mostrado na notificação agora (para só redesenhar quando muda) */
    static volatile boolean muted = false;
    /** o Android aceitou o tipo "microfone" (com ele a voz sai com a tela bloqueada); false = só o som da chamada segue */
    static volatile boolean micOk = false;
    /** por que o serviço não ligou ou ligou sem o microfone (a MainActivity mostra num aviso e limpa); null = tudo certo */
    static volatile String falha = null;

    /** Quem executa os botões da notificação na página (a MainActivity enquanto existe). */
    interface Acoes { void executar(String acao); }
    static volatile Acoes acoes;

    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;

    /** Liga o serviço. Falha (e devolve false) se o Android não deixar, por exemplo com o app já fora da tela. */
    static boolean start(Context c, boolean mudo) {
        try {
            ContextCompat.startForegroundService(c, new Intent(c, CallService.class).putExtra(EXTRA_MUDO, mudo));
            return true;
        } catch (Exception e) {
            falha = "o Android não deixou ligar o serviço da chamada (" + e.getClass().getSimpleName() + ")";
            return false;
        }
    }

    /**
     * Tipos do serviço: microfone (a voz segue saindo) e reprodução de mídia (o som dos outros segue tocando). O tipo
     * microfone só existe a partir do Android 11; no 10 pedir ele derrubava o serviço na hora (caía no catch e parava).
     */
    private static int tipos(boolean comMic) {
        int t = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0;
        if (comMic && Build.VERSION.SDK_INT >= 30) t |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        return t;
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, CallService.class));
    }

    /** Mudo mudou (na tela, no fone ou pela notificação): redesenha a notificação com o botão certo. */
    static void refresh(Context c, boolean mudo) {
        if (!running || mudo == muted) return;
        muted = mudo;
        Context app = c.getApplicationContext();
        NotificationManager nm = app.getSystemService(NotificationManager.class);
        try { if (nm != null) nm.notify(NOTIF_ID, build(app, mudo)); } catch (Exception ignored) { }
    }

    private static void ensureChannel(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26 && nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Chamada em andamento", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
    }

    private static PendingIntent acao(Context c, String acao, int req) {
        return PendingIntent.getService(c, req, new Intent(c, CallService.class).setAction(acao), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static Notification build(Context c, boolean mudo) {
        ensureChannel(c);
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(mudo ? android.R.drawable.ic_lock_silent_mode : android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Em chamada no Resenha")
            .setContentText(mudo ? "Você está no mudo" : "Microfone ligado · a chamada continua com a tela bloqueada")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(pi)
            .addAction(new NotificationCompat.Action(0, mudo ? "Ativar microfone" : "Mudo", acao(c, ACT_MUDO, 1)))
            .addAction(new NotificationCompat.Action(0, "Sair", acao(c, ACT_SAIR, 2)))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent != null ? intent.getAction() : null;
        if (ACT_MUDO.equals(a) || ACT_SAIR.equals(a)) {
            // botão da notificação: a página decide (mesmo caminho dos botões da tela). Sem página (a tela foi destruída e o
            // processo ficou), não há chamada para controlar: Sair só encerra o serviço
            Acoes ac = acoes;
            if (ac != null) ac.executar(a);
            if (!running || (ac == null && ACT_SAIR.equals(a))) stopSelf(); // !running: aviso velho, o serviço nem estava ligado
            return START_NOT_STICKY;
        }
        boolean mudo = intent != null && intent.getBooleanExtra(EXTRA_MUDO, false);
        Notification n = build(this, mudo);
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, tipos(true));
            else startForeground(NOTIF_ID, n);
            micOk = true;
        } catch (Exception e) {
            // o Android recusou o tipo microfone (permissão tirada no meio, "só desta vez", app já fora da tela). Antes o
            // serviço parava aqui e a chamada inteira morria com a tela bloqueada; agora segue só com o som (os outros
            // continuam sendo ouvidos) e a próxima checagem com o app à vista tenta pôr o microfone de novo (MainActivity)
            micOk = false;
            falha = "o Android não deixou manter o microfone com a tela bloqueada (" + e.getClass().getSimpleName() + ")";
            try {
                if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, tipos(false));
                else startForeground(NOTIF_ID, n);
            } catch (Exception e2) {
                falha = "o Android não deixou manter a chamada com a tela bloqueada (" + e2.getClass().getSimpleName() + ")";
                stopSelf();
                return START_NOT_STICKY;
            }
        }
        muted = mudo;
        running = true;
        if (wake == null) {
            PowerManager pm = getSystemService(PowerManager.class);
            if (pm != null) { wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "resenha:chamada"); wake.setReferenceCounted(false); wake.acquire(); }
        }
        if (wifi == null) {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                int mode = Build.VERSION.SDK_INT >= 29 ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                wifi = wm.createWifiLock(mode, "resenha:chamada"); wifi.setReferenceCounted(false); wifi.acquire();
            }
        }
        return START_NOT_STICKY; // morto pelo sistema: não volta sozinho sem a página (a página decide se está em chamada)
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) { // fechou o app pela lista de recentes: encerra tudo
        stopSelf();
    }

    @Override
    public void onDestroy() {
        running = false;
        muted = false;
        micOk = false;
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        wake = null; wifi = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
