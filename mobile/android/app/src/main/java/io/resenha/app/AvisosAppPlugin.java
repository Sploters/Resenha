package io.resenha.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Avisos do app pelo Firebase (public/avisosapp.js, server/fcm.js). O plugin de push do Capacitor fecha o app se o Firebase
// não estiver configurado (APK montado sem o google-services.json, que fica fora do repositório): a página pergunta aqui
// antes de pedir o registro. O plugin do Google gera o google_app_id a partir do google-services.json; sem ele, nada feito.
@CapacitorPlugin(name = "AvisosApp")
public class AvisosAppPlugin extends Plugin {
    // canal das ligações (server/push.js manda kind "call" com channel_id "chamadas"): toque de chamada do celular, vibra
    // e aparece por cima. Criado ao abrir o app; aparelho sem o canal (APK antigo) cai no canal "avisos".
    public static void canalChamadas(Context ctx) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel("chamadas") != null) return;
        NotificationChannel ch = new NotificationChannel("chamadas", "Ligações", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Alguém está ligando numa DM ou num grupo");
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[] { 0, 800, 600, 800, 600, 800 });
        ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }

    @PluginMethod
    public void pronto(PluginCall call) {
        int id = getContext().getResources().getIdentifier("google_app_id", "string", getContext().getPackageName());
        JSObject r = new JSObject();
        r.put("ok", id != 0);
        call.resolve(r);
    }
}
