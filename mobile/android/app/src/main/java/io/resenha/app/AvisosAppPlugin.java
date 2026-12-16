package io.resenha.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;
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

    // canal dos avisos (DM, menção, resposta, evento): criado ao abrir o app, para o aviso chegar com o app fechado mesmo se
    // a página ainda não criou o canal (dados do app apagados). Mesmo id e nome que public/avisosapp.js
    public static void canalAvisos(Context ctx) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel("avisos") != null) return;
        NotificationChannel ch = new NotificationChannel("avisos", "Avisos", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Menções, calls, Bora e convites");
        ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }

    // depois de ligar os avisos (public/avisosapp.js): pede uma vez para o Android não segurar o Resenha na economia de
    // bateria (alguns aparelhos atrasam ou cortam os avisos com o app fechado). Já liberado ou já perguntado: não faz nada
    @PluginMethod
    public void bateria(PluginCall call) {
        JSObject r = new JSObject();
        Context ctx = getContext();
        PowerManager pm = ctx.getSystemService(PowerManager.class);
        boolean livre = pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        android.content.SharedPreferences sp = ctx.getSharedPreferences("resenha", Context.MODE_PRIVATE);
        if (!livre && pm != null && !sp.getBoolean("bateriaAvisos", false)) {
            sp.edit().putBoolean("bateriaAvisos", true).apply();
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + ctx.getPackageName())));
            } catch (Exception e) {
                try { getActivity().startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); } catch (Exception ignored) { }
            }
        }
        r.put("ok", livre);
        call.resolve(r);
    }

    @PluginMethod
    public void pronto(PluginCall call) {
        int id = getContext().getResources().getIdentifier("google_app_id", "string", getContext().getPackageName());
        JSObject r = new JSObject();
        r.put("ok", id != 0);
        call.resolve(r);
    }
}
