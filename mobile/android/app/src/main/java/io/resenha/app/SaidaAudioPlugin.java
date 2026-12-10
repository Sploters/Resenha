package io.resenha.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;

// Saída de áudio da chamada no app Android (#156): alto-falante, celular perto do ouvido (auricular), fone com fio ou
// Bluetooth. A página (public/saidaaudio.js) mostra o botão na barra da chamada e pede a troca por aqui; o microfone
// acompanha o aparelho (no Bluetooth, o do fone). A MainActivity avisa quando a chamada começa e termina (a mesma
// checagem do CallService) e a cada checagem a escolha é conferida de novo: o WebView refaz a saída quando reabre o
// microfone e trocaria sozinho para o alto-falante.
// - Padrão: alto-falante. Fone com fio ou Bluetooth ligado na hora de entrar, ou conectado durante a chamada, vira a saída
//   sozinho; desconectou, volta para o alto-falante (ou o celular, se foi o último escolhido).
// - Lembra a última escolha (SharedPreferences "resenha"): saidaAudio = a última; saidaInterna = alto-falante ou celular.
// - Celular perto do ouvido: o sensor de proximidade apaga a tela encostada no rosto (como numa ligação).
// - Bluetooth: com o microfone aberto o Android usa o modo de ligação do fone (som de ligação, qualidade menor que a de
//   música). Isso só vale durante a chamada: ao sair, a saída é devolvida ao Android e o fone volta à qualidade normal.
@CapacitorPlugin(name = "SaidaAudio")
public class SaidaAudioPlugin extends Plugin {
    static final String ALTO = "speaker", OUVIDO = "earpiece", FIO = "wired", BT = "bluetooth";
    private static final String[] ORDEM = { ALTO, OUVIDO, FIO, BT };
    private static SaidaAudioPlugin ativo; // o da tela atual: a MainActivity fala com ele
    private final Handler h = new Handler(Looper.getMainLooper());
    private AudioManager am;
    private PowerManager.WakeLock perto;
    private boolean emChamada = false;
    // Android 8 a 11: o que este app ligou (modo de ligação do fone Bluetooth, alto-falante forçado). Estáticas: a tela
    // recriada no meio da chamada traz um plugin novo, que precisa saber o que desfazer ao sair (#160, #161)
    private static boolean scoNosso = false, altoNosso = false;
    private String atual = null; // saída desta chamada (escolhida ou trocada sozinha ao conectar um fone)
    private List<String> antes = new ArrayList<>(); // aparelhos da última olhada: o que não estava lá acabou de conectar
    private final Runnable conf = this::conferir;
    private final AudioDeviceCallback aparelhos = new AudioDeviceCallback() {
        @Override public void onAudioDevicesAdded(AudioDeviceInfo[] a) { depois(); }
        @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] r) { depois(); }
    };

    @Override
    public void load() {
        am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        ativo = this;
    }

    @Override
    protected void handleOnDestroy() {
        h.removeCallbacksAndMessages(null);
        if (emChamada) {
            try { am.unregisterAudioDeviceCallback(aparelhos); } catch (Exception ignored) { }
            proximidade(false);
            if (getActivity() == null || getActivity().isFinishing()) devolver();
            emChamada = false;
        }
        if (ativo == this) ativo = null;
    }

    // MainActivity.probe: em chamada ou não, a cada checagem (2 s com o app à vista, 5 s fora da tela)
    static void chamada(boolean on) {
        SaidaAudioPlugin p = ativo;
        if (p != null) p.naChamada(on);
    }

    private void naChamada(boolean on) {
        if (am == null) return;
        if (on && !emChamada) {
            emChamada = true;
            antes = disponiveis();
            atual = inicial(antes);
            try { am.registerAudioDeviceCallback(aparelhos, h); } catch (Exception ignored) { }
            aplicar();
            h.postDelayed(conf, 1500); // o WebView abre o microfone logo depois de entrar e refaz a saída dele
            avisar();
        } else if (!on && emChamada) {
            emChamada = false;
            h.removeCallbacks(conf);
            try { am.unregisterAudioDeviceCallback(aparelhos); } catch (Exception ignored) { }
            devolver();
            atual = null;
            avisar();
        } else if (on) {
            conferir();
        }
    }

    @PluginMethod
    public void listar(PluginCall call) {
        h.post(() -> call.resolve(estado()));
    }

    @PluginMethod
    public void escolher(PluginCall call) {
        String id = call.getString("id", "");
        h.post(() -> {
            List<String> d = disponiveis();
            if (!d.contains(id)) { call.reject("Essa saída não está disponível agora"); return; }
            SharedPreferences.Editor e = prefs().edit().putString("saidaAudio", id);
            if (ALTO.equals(id) || OUVIDO.equals(id)) e.putString("saidaInterna", id);
            e.apply();
            atual = id;
            antes = d;
            aplicar();
            avisar();
            call.resolve(estado());
        });
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("resenha", Context.MODE_PRIVATE);
    }

    private static String tipo(AudioDeviceInfo d) {
        switch (d.getType()) {
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER: return ALTO;
            case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE: return OUVIDO;
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
            case AudioDeviceInfo.TYPE_USB_HEADSET: return FIO;
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
            case AudioDeviceInfo.TYPE_BLE_HEADSET:
            case AudioDeviceInfo.TYPE_BLE_SPEAKER: return BT;
            default: return null;
        }
    }

    // Android 12+: os aparelhos de chamada que o próprio Android oferece. Antes: as saídas ligadas (o Bluetooth só se dá para
    // chamada; com fone com fio o auricular não toca)
    private List<AudioDeviceInfo> lista() {
        List<AudioDeviceInfo> r = new ArrayList<>();
        try {
            if (Build.VERSION.SDK_INT >= 31) r.addAll(am.getAvailableCommunicationDevices());
            else for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) r.add(d);
        } catch (Exception ignored) { }
        return r;
    }

    private List<String> disponiveis() {
        List<String> tem = new ArrayList<>(), r = new ArrayList<>();
        for (AudioDeviceInfo d : lista()) { String t = tipo(d); if (t != null && !tem.contains(t)) tem.add(t); }
        if (Build.VERSION.SDK_INT < 31) {
            if (tem.contains(FIO)) tem.remove(OUVIDO);
            if (!am.isBluetoothScoAvailableOffCall()) tem.remove(BT);
        }
        for (String k : ORDEM) if (tem.contains(k)) r.add(k);
        return r;
    }

    // fone com fio, depois Bluetooth, depois o que a pessoa usou por último entre alto-falante e celular
    private String padrao(List<String> d) {
        if (d.contains(FIO)) return FIO;
        if (d.contains(BT)) return BT;
        String i = prefs().getString("saidaInterna", ALTO);
        return d.contains(i) ? i : d.contains(ALTO) ? ALTO : d.isEmpty() ? null : d.get(0);
    }

    private String inicial(List<String> d) {
        String u = prefs().getString("saidaAudio", ALTO);
        return (FIO.equals(u) || BT.equals(u)) && d.contains(u) ? u : padrao(d);
    }

    private void depois() {
        h.removeCallbacks(conf);
        h.postDelayed(conf, 600);
    }

    // conectou um fone: vai para ele; a saída de agora sumiu: volta ao padrão; e a escolha continua valendo
    private void conferir() {
        if (!emChamada) return;
        List<String> d = disponiveis();
        String novo = null;
        for (String k : d) if ((FIO.equals(k) || BT.equals(k)) && !antes.contains(k)) novo = k;
        boolean mudou = !d.equals(antes);
        String era = atual;
        antes = d;
        if (novo != null) atual = novo;
        else if (atual == null || !d.contains(atual)) atual = padrao(d);
        aplicar();
        if (mudou || (atual != null && !atual.equals(era))) avisar();
    }

    private void aplicar() {
        if (!emChamada || atual == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                AudioDeviceInfo alvo = null;
                for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) if (atual.equals(tipo(d))) { alvo = d; break; }
                AudioDeviceInfo agora = am.getCommunicationDevice();
                if (alvo != null && (agora == null || agora.getId() != alvo.getId())) am.setCommunicationDevice(alvo);
            } else {
                boolean bt = BT.equals(atual), alto = ALTO.equals(atual);
                if (bt && !am.isBluetoothScoOn()) { am.startBluetoothSco(); am.setBluetoothScoOn(true); scoNosso = true; }
                if (!bt && am.isBluetoothScoOn()) { am.setBluetoothScoOn(false); if (scoNosso) am.stopBluetoothSco(); scoNosso = false; }
                if (am.isSpeakerphoneOn() != alto) am.setSpeakerphoneOn(alto);
                altoNosso = alto;
            }
        } catch (Exception ignored) { }
        proximidade(OUVIDO.equals(atual));
    }

    // fim da chamada: a saída volta a ser do Android (o Bluetooth sai do modo de ligação; no Android 8 a 11, o alto-falante
    // que o app ligou é desligado)
    private void devolver() {
        proximidade(false);
        try {
            if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice();
            else {
                if (scoNosso) { am.setBluetoothScoOn(false); am.stopBluetoothSco(); scoNosso = false; }
                if (altoNosso) { am.setSpeakerphoneOn(false); altoNosso = false; } // #160: o alto-falante não fica forçado depois
            }
        } catch (Exception ignored) { }
    }

    private void proximidade(boolean on) {
        try {
            if (on) {
                if (perto == null) {
                    PowerManager pm = getContext().getSystemService(PowerManager.class);
                    if (pm == null || !pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) return;
                    perto = pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "resenha:perto-do-ouvido");
                    perto.setReferenceCounted(false);
                }
                if (!perto.isHeld()) perto.acquire(4 * 60 * 60 * 1000L); // as checagens renovam se a chamada passar disso
            } else if (perto != null && perto.isHeld()) {
                perto.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY); // a tela acende quando o rosto sai
            }
        } catch (Exception ignored) { }
    }

    private JSObject estado() {
        JSObject o = new JSObject();
        JSArray itens = new JSArray();
        List<AudioDeviceInfo> l = lista();
        for (String k : disponiveis()) {
            JSObject i = new JSObject();
            i.put("id", k);
            if (BT.equals(k)) for (AudioDeviceInfo d : l) {
                CharSequence n = BT.equals(tipo(d)) ? d.getProductName() : null;
                if (n != null && n.length() > 0) { i.put("nome", n.toString()); break; }
            }
            itens.put(i);
        }
        o.put("itens", itens);
        o.put("emChamada", emChamada);
        if (atual != null) o.put("atual", atual);
        return o;
    }

    private void avisar() {
        notifyListeners("mudou", estado());
    }
}
