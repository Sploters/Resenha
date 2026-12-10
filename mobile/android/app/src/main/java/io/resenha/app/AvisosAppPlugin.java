package io.resenha.app;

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
    @PluginMethod
    public void pronto(PluginCall call) {
        int id = getContext().getResources().getIdentifier("google_app_id", "string", getContext().getPackageName());
        JSObject r = new JSObject();
        r.put("ok", id != 0);
        call.resolve(r);
    }
}
