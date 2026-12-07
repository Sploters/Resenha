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
 * Chamada em segundo plano (teste do Android): serviço em primeiro plano do tipo "microphone" enquanto a pessoa está numa
 * sala de voz. Com ele o Android não corta o microfone nem o som da chamada com a tela bloqueada ou em outro app, e não
 * congela o processo. Segura a CPU (wake lock parcial) e o Wi-Fi (sem economia) durante a chamada.
 * Começa só com o app à vista (exigência do Android 14 para o microfone); para quando a chamada acaba ou quando a pessoa
 * fecha o app pela lista de apps recentes (stopWithTask no manifesto).
 */
public class CallService extends Service {
    private static final String CHANNEL = "chamada";
    private static final int NOTIF_ID = 1;
    static volatile boolean running = false;
    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;

    /** Liga o serviço. Falha (e devolve false) se o Android não deixar, por exemplo com o app já fora da tela. */
    static boolean start(Context c) {
        try {
            ContextCompat.startForegroundService(c, new Intent(c, CallService.class));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, CallService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26 && nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Chamada em andamento", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Em chamada no Resenha")
            .setContentText("A chamada continua com a tela bloqueada ou em outro app")
            .setOngoing(true)
            .setContentIntent(pi)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            else startForeground(NOTIF_ID, n);
        } catch (Exception e) {
            // o Android recusou o tipo microfone (permissão tirada no meio, app já fora da tela): o serviço precisa entrar
            // em primeiro plano de algum jeito antes de parar, senão o sistema fecha o app. Entra como "tocando áudio" e
            // para em seguida; a próxima checagem com o app à vista tenta de novo
            try {
                if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } catch (Exception ignored) { }
            stopSelf();
            return START_NOT_STICKY;
        }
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
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        wake = null; wifi = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
