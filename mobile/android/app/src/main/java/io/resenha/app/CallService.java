package io.resenha.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.KeyEvent;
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
 * BG5: a notificação aparece inteira na tela bloqueada (com o nome da sala e os botões, sem desbloquear); o botão do fone
 * (um toque, com fio ou Bluetooth quando o fone manda play/pausa) liga e desliga o mudo, por uma sessão de mídia ativa só
 * durante a chamada; e, se a pessoa arrastar a notificação para longe (o Android 14 deixa), ela volta enquanto a chamada
 * durar.
 * BG2: com a câmera ligada na chamada, o serviço também é do tipo "camera" (Android 11+ corta a câmera de app fora da
 * tela sem isso). O tipo só entra com o app à vista (exigência do Android) e sai quando a câmera desliga.
 */
public class CallService extends Service {
    private static final String CHANNEL = "chamada";
    private static final int NOTIF_ID = 1;
    static final String ACT_MUDO = "io.resenha.app.MUDO", ACT_SAIR = "io.resenha.app.SAIR";
    private static final String ACT_REPOR = "io.resenha.app.REPOR", ACT_TIPOS = "io.resenha.app.TIPOS";
    private static final String EXTRA_MUDO = "mudo", EXTRA_SALA = "sala", EXTRA_CAM = "camera";
    static volatile boolean running = false;
    /** estado mostrado na notificação agora (para só redesenhar quando muda) */
    static volatile boolean muted = false;
    static volatile String sala = "";
    /** o serviço está com o tipo câmera agora */
    static volatile boolean camera = false;
    /** quando o Android recusou o tipo câmera pela última vez: tenta de novo só depois de 30 s */
    private static volatile long camRecusada = 0;
    /** o Android aceitou o tipo "microfone" (com ele a voz sai com a tela bloqueada); false = só o som da chamada segue */
    static volatile boolean micOk = false;
    /** por que o serviço não ligou ou ligou sem o microfone (a MainActivity mostra num aviso e limpa); null = tudo certo */
    static volatile String falha = null;

    /** Quem executa os botões da notificação na página (a MainActivity enquanto existe). */
    interface Acoes { void executar(String acao); }
    static volatile Acoes acoes;

    private PowerManager.WakeLock wake;
    private WifiManager.WifiLock wifi;
    private MediaSession media;

    /** Liga o serviço. Falha (e devolve false) se o Android não deixar, por exemplo com o app já fora da tela. */
    static boolean start(Context c, boolean mudo, String nomeSala, boolean cam) {
        try {
            ContextCompat.startForegroundService(c, new Intent(c, CallService.class).putExtra(EXTRA_MUDO, mudo).putExtra(EXTRA_SALA, nomeSala).putExtra(EXTRA_CAM, cam));
            return true;
        } catch (Exception e) {
            falha = "o Android não deixou ligar o serviço da chamada (" + e.getClass().getSimpleName() + ")";
            return false;
        }
    }

    /** Câmera ligou (só com o app à vista) ou desligou: troca os tipos do serviço já ligado. */
    static void setCamera(Context c, boolean cam) {
        if (!running || cam == camera) return;
        if (cam && camRecusada > 0 && SystemClock.elapsedRealtime() - camRecusada < 30000) return;
        try { c.startService(new Intent(c, CallService.class).setAction(ACT_TIPOS).putExtra(EXTRA_CAM, cam)); } catch (Exception ignored) { }
    }

    /**
     * Tipos do serviço: reprodução de mídia (o som dos outros segue tocando), microfone (a voz segue saindo) e câmera quando
     * pedida. Microfone e câmera só existem a partir do Android 11; no 10 pedir o microfone derrubava o serviço na hora.
     */
    private static int tipos(boolean comMic, boolean cam) {
        int t = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0;
        if (comMic && Build.VERSION.SDK_INT >= 30) t |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        if (comMic && cam && Build.VERSION.SDK_INT >= 30) t |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
        return t;
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, CallService.class));
    }

    /** Mudo ou sala mudou (na tela, no fone ou pela notificação): redesenha a notificação com o botão e o nome certos. */
    static void refresh(Context c, boolean mudo, String nomeSala) {
        String s = nomeSala == null ? "" : nomeSala;
        if (!running || (mudo == muted && s.equals(sala))) return;
        muted = mudo;
        sala = s;
        repost(c);
    }

    private static void repost(Context c) {
        Context app = c.getApplicationContext();
        NotificationManager nm = app.getSystemService(NotificationManager.class);
        try { if (nm != null) nm.notify(NOTIF_ID, build(app, muted, sala)); } catch (Exception ignored) { }
    }

    private static void ensureChannel(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26 && nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Chamada em andamento", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC); // nome da sala e botões também com a tela bloqueada
            nm.createNotificationChannel(ch);
        }
    }

    static PendingIntent acao(Context c, String acao, int req) { // também os botões da janelinha (MainActivity, BG4)
        return PendingIntent.getService(c, req, new Intent(c, CallService.class).setAction(acao), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** Botão que funciona sem desbloquear (Mudo e Sair na tela bloqueada, como numa ligação). */
    private static NotificationCompat.Action botao(Context c, String titulo, String acao, int req) {
        return new NotificationCompat.Action.Builder(0, titulo, acao(c, acao, req)).setAuthenticationRequired(false).build();
    }

    static Notification build(Context c, boolean mudo, String nomeSala) {
        ensureChannel(c);
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        boolean temSala = nomeSala != null && !nomeSala.isEmpty();
        return new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(mudo ? android.R.drawable.ic_lock_silent_mode : android.R.drawable.ic_btn_speak_now)
            .setContentTitle(temSala ? "Em chamada · " + nomeSala : "Em chamada no Resenha")
            .setContentText((mudo ? "Você está no mudo · o botão do fone liga o microfone" : "Microfone ligado · o botão do fone põe no mudo") + (camera ? " · câmera ligada" : ""))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setContentIntent(pi)
            .setDeleteIntent(acao(c, ACT_REPOR, 3)) // arrastou para longe no meio da chamada: volta (onStartCommand)
            .addAction(botao(c, mudo ? "Ativar microfone" : "Mudo", ACT_MUDO, 1))
            .addAction(botao(c, "Sair", ACT_SAIR, 2))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent != null ? intent.getAction() : null;
        if (ACT_TIPOS.equals(a)) {
            if (!running) { stopSelf(); return START_NOT_STICKY; }
            boolean cam = intent.getBooleanExtra(EXTRA_CAM, false);
            boolean antes = camera;
            camera = cam;
            try {
                if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, build(this, muted, sala), tipos(micOk, cam));
            } catch (Exception e) {
                // o Android recusou a câmera (permissão tirada, app já fora da tela): segue só com o microfone; a próxima
                // checagem com o app à vista tenta de novo
                camera = false;
                camRecusada = SystemClock.elapsedRealtime();
                try { if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, build(this, muted, sala), tipos(micOk, false)); } catch (Exception ignored) { }
            }
            if (antes == camera) repost(this);
            return START_NOT_STICKY;
        }
        if (ACT_REPOR.equals(a)) {
            if (running) repost(this); else stopSelf();
            return START_NOT_STICKY;
        }
        if (ACT_MUDO.equals(a) || ACT_SAIR.equals(a)) {
            // botão da notificação: a página decide (mesmo caminho dos botões da tela). Sem página (a tela foi destruída e o
            // processo ficou), não há chamada para controlar: Sair só encerra o serviço
            Acoes ac = acoes;
            if (ac != null) ac.executar(a);
            if (!running || (ac == null && ACT_SAIR.equals(a))) stopSelf(); // !running: aviso velho, o serviço nem estava ligado
            return START_NOT_STICKY;
        }
        boolean mudo = intent != null && intent.getBooleanExtra(EXTRA_MUDO, false);
        String nome = intent != null ? intent.getStringExtra(EXTRA_SALA) : null;
        if (nome == null) nome = "";
        boolean cam = intent != null && intent.getBooleanExtra(EXTRA_CAM, false);
        camera = cam;
        Notification n = build(this, mudo, nome);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                try { startForeground(NOTIF_ID, n, tipos(true, cam)); }
                catch (Exception e) { if (!cam) throw e; camera = false; camRecusada = SystemClock.elapsedRealtime(); startForeground(NOTIF_ID, build(this, mudo, nome), tipos(true, false)); } // câmera recusada: só o microfone
            } else startForeground(NOTIF_ID, n);
            micOk = true;
        } catch (Exception e) {
            // o Android recusou o tipo microfone (permissão tirada no meio, "só desta vez", app já fora da tela). Antes o
            // serviço parava aqui e a chamada inteira morria com a tela bloqueada; agora segue só com o som (os outros
            // continuam sendo ouvidos) e a próxima checagem com o app à vista tenta pôr o microfone de novo (MainActivity)
            camera = false;
            micOk = false;
            falha = "o Android não deixou manter o microfone com a tela bloqueada (" + e.getClass().getSimpleName() + ")";
            try {
                if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, tipos(false, false));
                else startForeground(NOTIF_ID, n);
            } catch (Exception e2) {
                falha = "o Android não deixou manter a chamada com a tela bloqueada (" + e2.getClass().getSimpleName() + ")";
                stopSelf();
                return START_NOT_STICKY;
            }
        }
        muted = mudo;
        sala = nome;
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
        if (media == null) startMedia();
        return START_NOT_STICKY; // morto pelo sistema: não volta sozinho sem a página (a página decide se está em chamada)
    }

    /**
     * Botão do fone: com uma sessão de mídia ativa e "tocando", o Android entrega aqui o toque do fone com fio (gancho) e o
     * play/pausa do Bluetooth. Um toque troca o mudo (o mesmo que o botão Mudo da notificação). Avançar e voltar ficam com
     * o sistema. Se falhar (aparelho sem suporte), a chamada segue igual, só sem o botão do fone.
     */
    private void startMedia() {
        try {
            MediaSession ms = new MediaSession(this, "resenha-chamada");
            ms.setCallback(new MediaSession.Callback() {
                @Override
                public boolean onMediaButtonEvent(Intent i) {
                    KeyEvent k = Build.VERSION.SDK_INT >= 33 ? i.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent.class) : i.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                    if (k == null) return super.onMediaButtonEvent(i);
                    int code = k.getKeyCode();
                    boolean mudo = code == KeyEvent.KEYCODE_HEADSETHOOK || code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
                        || code == KeyEvent.KEYCODE_MEDIA_PLAY || code == KeyEvent.KEYCODE_MEDIA_PAUSE;
                    // sem a tela do app (o Android destruiu só ela e o serviço ficou: nota do QA no #82) não há página para
                    // trocar o mudo: o botão volta para o sistema (música etc.), em vez de ficar sem efeito
                    Acoes ac = acoes;
                    if (!mudo || ac == null) return super.onMediaButtonEvent(i);
                    if (k.getAction() == KeyEvent.ACTION_UP && running) ac.executar(ACT_MUDO); // um toque (o segurar repete o DOWN: ignora)
                    return true;
                }
            });
            ms.setPlaybackState(new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE)
                .setState(PlaybackState.STATE_PLAYING, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f)
                .build());
            ms.setActive(true);
            media = ms;
        } catch (Exception ignored) { }
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) { // fechou o app pela lista de recentes: encerra tudo
        stopSelf();
    }

    @Override
    public void onDestroy() {
        running = false;
        muted = false;
        sala = "";
        camera = false;
        micOk = false;
        if (media != null) { try { media.setActive(false); media.release(); } catch (Exception ignored) { } media = null; }
        if (wake != null && wake.isHeld()) wake.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        wake = null; wifi = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
