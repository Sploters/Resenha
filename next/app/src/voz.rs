// Etapa 3a: a voz do Resenha Next. Entra numa sala pelo gateway (VOICE_JOIN), abre os dois transportes WebRTC com o SFU
// (mediasoup) do servidor pelo str0m, como o spike em next/spikes/voz, manda o microfone em Opus e toca a voz de quem está
// na sala. Nada muda no servidor: é o mesmo caminho do site.
// Uma linha de execução por chamada ("voz"), dormindo enquanto nada acontece: acorda com pacote da rede, recado do
// servidor, pedido da tela ou a cada 20 ms (um quadro de áudio). O som do PC fica em som.rs.
// Caiu a mídia (ICE parado ou SFU_RESET): refaz só ela (SFU_REJOIN). Caiu o gateway: ao voltar, VOICE_RESUME; se o
// servidor já tirou a pessoa da sala, entra de novo sozinho.
// Etapa 3b: as preferências da voz (preferencias.rs) valem na hora, também no meio da chamada: aparelhos, aperte para
// falar (tecla.rs), supressão de ruído (RNNoise) e o volume de cada pessoa.
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::ErrorKind;
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use polling::{Event as Sinal, Events, Poller};
use serde_json::{Value, json};
use str0m::config::Fingerprint;
use str0m::format::{Codec, FormatParams};
use str0m::media::{Frequency, MediaData, MediaKind, MediaTime, Mid};
use str0m::net::{Protocol, Receive};
use str0m::rtp::{Extension, Ssrc};
use str0m::{Candidate, Event, IceConnectionState, IceCreds, Input, Output, Rtc, RtcConfig};

use crate::preferencias::{self, Falar, Prefs};
use crate::som::{self, Mistura, preso};

const EXTS: [(&str, Extension); 4] = [
    ("urn:ietf:params:rtp-hdrext:sdes:mid", Extension::RtpMid),
    ("urn:ietf:params:rtp-hdrext:ssrc-audio-level", Extension::AudioLevel),
    ("http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time", Extension::AbsoluteSendTime),
    ("http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01", Extension::TransportSequenceNumber),
];
/// Um quadro de áudio: 20 ms em 48 kHz.
const QUADRO: usize = 960;
const QUADRO_T: Duration = Duration::from_millis(20);
const ENTRAR: Duration = Duration::from_secs(15);
const PEDIDO: Duration = Duration::from_secs(10);
/// Mídia parada (ICE caído ou que nunca ligou) por tanto tempo: refaz.
const SEM_MIDIA: Duration = Duration::from_secs(8);
const TENTATIVAS: u32 = 3;
const CHAVE_ENVIO: usize = 1;
const CHAVE_RECEPCAO: usize = 2;
/// Aperte para falar: depois de soltar a tecla, o microfone fica aberto mais isso (não corta o fim da palavra).
const SOLTOU: Duration = Duration::from_millis(250);

#[derive(Clone, Debug, PartialEq)]
pub enum Pedido {
    Entrar(String),
    Sair,
    Mudo(bool),
    Surdo(bool),
    /// as preferências da voz mudaram (preferencias.rs): aparelhos, como falar, ruído, volumes
    Ajustes,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Fase {
    #[default]
    Fora,
    Entrando,
    Conectada,
    Reconectando,
}

/// O que a tela mostra da chamada.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Painel {
    pub sala: Option<String>,
    pub fase: Fase,
    pub mudo: bool,
    pub surdo: bool,
    pub falando: HashSet<String>,
    /// por que a chamada acabou sem a pessoa pedir, ou o que falta (sem microfone)
    pub aviso: Option<String>,
}

/// O som da chamada: o microfone entra em `mic` (48 kHz, mono) e o que toca sai da `mistura`.
pub struct Som {
    pub mic: Arc<Mutex<VecDeque<f32>>>,
    pub mistura: Arc<Mutex<Mistura>>,
    aparelhos: Option<(som::Aparelhos, Option<String>, Option<String>)>, // e os ids com que abriram
}

impl Som {
    /// O microfone e o alto-falante escolhidos (ou os padrão do Windows).
    pub fn do_pc() -> Som {
        let mut s = Som::sem_aparelho();
        let p = preferencias::ler();
        s.abrir(p.microfone, p.saida);
        s
    }

    /// Sem aparelho nenhum: quem usa põe e tira o som à mão (testes).
    pub fn sem_aparelho() -> Som {
        Som { mic: Arc::default(), mistura: Arc::default(), aparelhos: None }
    }

    fn abrir(&mut self, entrada: Option<String>, saida: Option<String>) {
        self.aparelhos = None; // fecha os de antes primeiro: o Windows pode não deixar abrir o mesmo duas vezes
        let a = som::abrir(self.mic.clone(), self.mistura.clone(), entrada.clone(), saida.clone());
        self.aparelhos = Some((a, entrada, saida));
    }

    /// Outro aparelho escolhido no meio da chamada: reabre (sem aparelho, nos testes, não faz nada).
    fn trocar(&mut self, entrada: &Option<String>, saida: &Option<String>) {
        if let Some((_, e, s)) = &self.aparelhos
            && (e != entrada || s != saida)
        {
            self.abrir(entrada.clone(), saida.clone());
        }
    }

    fn sem_microfone(&self) -> bool {
        self.aparelhos.as_ref().is_some_and(|a| a.0.sem_microfone)
    }
}

pub type Mandar = Arc<dyn Fn(&str, Value) + Send + Sync>;
pub type Avisar = Arc<dyn Fn() + Send + Sync>;

enum Msg {
    Servidor(String, Value),
    Pedido(Pedido),
    Trocou, // outra chamada começou: esta acaba sem VOICE_LEAVE (o VOICE_JOIN da nova já tira a pessoa desta sala)
}

struct Chamada {
    tx: Sender<Msg>,
    acorda: Arc<Poller>,
}

impl Chamada {
    fn mandar(&self, m: Msg) {
        if self.tx.send(m).is_ok() {
            let _ = self.acorda.notify();
        }
    }
}

/// A voz da conexão: no máximo uma chamada por vez.
#[derive(Default)]
pub struct Voz {
    chamada: Mutex<Option<Chamada>>,
    painel: Arc<Mutex<Painel>>,
    vez: Arc<AtomicU64>, // qual chamada manda no painel (a de antes pode ainda estar terminando)
}

impl Voz {
    pub fn painel(&self) -> Painel {
        preso(&self.painel).clone()
    }

    pub fn entrar(&self, canal: String, eu: String, mandar: Mandar, avisar: Avisar, som: Box<dyn FnOnce() -> Som + Send>) {
        let mut ch = preso(&self.chamada);
        if let Some(c) = ch.take() {
            c.mandar(Msg::Trocou);
        }
        let acorda = match Poller::new() {
            Ok(p) => Arc::new(p),
            Err(e) => {
                crate::log::line(&format!("voz: {e}"));
                return;
            }
        };
        let vez = self.vez.fetch_add(1, Ordering::SeqCst) + 1;
        let (mudo, surdo) = {
            let mut p = preso(&self.painel);
            *p = Painel { sala: Some(canal.clone()), fase: Fase::Entrando, mudo: p.mudo, surdo: p.surdo, ..Painel::default() };
            (p.mudo, p.surdo)
        };
        avisar();
        let (tx, rx) = mpsc::channel();
        let geral = Geral { painel: self.painel.clone(), vez: self.vez.clone(), minha: vez, avisar: avisar.clone() };
        let a = acorda.clone();
        let corpo = move || rodar(canal, eu, mandar, geral, rx, a, som, mudo, surdo);
        if let Err(e) = thread::Builder::new().name("voz".into()).spawn(corpo) {
            crate::log::line(&format!("voz: {e}"));
            preso(&self.painel).fase = Fase::Fora;
            return;
        }
        *ch = Some(Chamada { tx, acorda });
    }

    pub fn pedir(&self, p: Pedido) {
        match &*preso(&self.chamada) {
            Some(c) => c.mandar(Msg::Pedido(p)),
            None => {
                let mut x = preso(&self.painel);
                match p {
                    Pedido::Mudo(b) => x.mudo = b,
                    Pedido::Surdo(b) => x.surdo = b,
                    _ => {}
                }
            }
        }
    }

    /// Recado do gateway que pode ser da voz (VOICE_*, SFU_*, READY).
    pub fn recado(&self, t: &str, d: &Value) {
        if let Some(c) = &*preso(&self.chamada) {
            c.mandar(Msg::Servidor(t.to_string(), d.clone()));
        }
    }

    /// Sai da chamada (saiu da conta ou o app está fechando).
    pub fn encerrar(&self) {
        if let Some(c) = preso(&self.chamada).take() {
            c.mandar(Msg::Pedido(Pedido::Sair));
        }
    }
}

/// O que a linha da chamada mexe fora dela.
struct Geral {
    painel: Arc<Mutex<Painel>>,
    vez: Arc<AtomicU64>,
    minha: u64,
    avisar: Avisar,
}

impl Geral {
    fn mudar(&self, f: impl FnOnce(&mut Painel)) {
        if self.vez.load(Ordering::SeqCst) == self.minha {
            let mut p = preso(&self.painel);
            let antes = p.clone();
            f(&mut p);
            if *p != antes {
                drop(p);
                (self.avisar)();
            }
        }
    }
}

enum Fim {
    Saiu,
    Trocou,
    /// texto para a pessoa
    Negado(String),
    /// detalhe para o registro
    Falhou(String),
}

fn falhou(e: impl std::fmt::Display) -> Fim {
    Fim::Falhou(e.to_string())
}

/// Um transporte WebRTC (envio ou recepção) e o seu socket UDP.
struct Par {
    rtc: Rtc,
    sock: UdpSocket,
    local: SocketAddr,
    id: String,
    ligado: bool,
    caiu: Option<Instant>,
    criado: Instant,
    prazo: Instant,
    acorda: Arc<Poller>,
    chave: usize,
}

impl Drop for Par {
    fn drop(&mut self) {
        let _ = self.acorda.delete(&self.sock); // antes de o socket fechar
    }
}

impl Par {
    fn parado_demais(&self, agora: Instant) -> bool {
        match self.caiu {
            Some(t) => agora.duration_since(t) > SEM_MIDIA,
            None => !self.ligado && agora.duration_since(self.criado) > SEM_MIDIA,
        }
    }

    /// Lê o que chegou, entrega ao str0m, manda o que ele quer mandar e devolve os eventos.
    fn girar(&mut self, evs: &mut Vec<Event>) -> Result<(), Fim> {
        let mut buf = [0u8; 2048];
        loop {
            match self.sock.recv_from(&mut buf) {
                Ok((n, de)) => {
                    if let Ok(r) = Receive::new(Protocol::Udp, de, self.local, &buf[..n]) {
                        self.rtc.handle_input(Input::Receive(Instant::now(), r)).map_err(falhou)?;
                    }
                }
                Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                Err(e) if e.kind() == ErrorKind::ConnectionReset => continue, // Windows: ICMP de porta fechada
                Err(e) => return Err(falhou(e)),
            }
        }
        loop {
            match self.rtc.poll_output().map_err(falhou)? {
                Output::Timeout(t) => {
                    let agora = Instant::now();
                    if t <= agora {
                        self.rtc.handle_input(Input::Timeout(agora)).map_err(falhou)?;
                        continue;
                    }
                    self.prazo = t;
                    break;
                }
                Output::Transmit(t) => {
                    let _ = self.sock.send_to(&t.contents, t.destination);
                }
                Output::Event(e) => {
                    match &e {
                        Event::Connected => {
                            self.ligado = true;
                            self.caiu = None;
                        }
                        Event::IceConnectionStateChange(IceConnectionState::Disconnected) => {
                            self.caiu.get_or_insert_with(Instant::now);
                        }
                        Event::IceConnectionStateChange(IceConnectionState::Connected | IceConnectionState::Completed) => self.caiu = None,
                        _ => {}
                    }
                    evs.push(e);
                }
            }
        }
        Ok(())
    }
}

/// Endereço deste PC que chega ao servidor (o sistema escolhe a placa de rede).
fn ip_local(alvo: SocketAddr) -> std::io::Result<IpAddr> {
    let s = UdpSocket::bind(if alvo.is_ipv4() { "0.0.0.0:0" } else { "[::]:0" })?;
    s.connect(alvo)?;
    Ok(s.local_addr()?.ip())
}

struct Fonte {
    quem: String,
    produtor: String,
    consumidor: String,
    dec: opus::Decoder,
}

struct Motor {
    canal: String,
    eu: String,
    mandar: Mandar,
    geral: Geral,
    rx: Receiver<Msg>,
    acorda: Arc<Poller>,
    eventos: Events,
    som: Som,
    rid: u64,
    respostas: HashMap<u64, Value>,
    novos: VecDeque<Value>,
    entrou: Option<Value>,
    negado: Option<String>,
    fim: Option<Fim>,
    refazer: bool,
    reentrar: bool,
    envio: Option<Par>,
    recepcao: Option<Par>,
    pt: u8,
    exts: Vec<(u8, Extension, &'static str)>,
    fontes: HashMap<Mid, Fonte>,
    enc: opus::Encoder,
    pacote: Vec<u8>,
    mid: Mid,
    ts: u64,
    proximo: Instant,
    mudo: bool,
    surdo: bool,
    prefs: Prefs,
    ruido: Option<Box<nnnoiseless::DenoiseState<'static>>>,
    soltou: Option<Instant>, // aperte para falar: quando a tecla foi solta
}

const SEM_MICROFONE: &str = "Nenhum microfone funcionando: a sala não ouve você.";

#[allow(clippy::too_many_arguments)]
fn rodar(canal: String, eu: String, mandar: Mandar, geral: Geral, rx: Receiver<Msg>, acorda: Arc<Poller>, som: Box<dyn FnOnce() -> Som + Send>, mudo: bool, surdo: bool) {
    let enc = match opus::Encoder::new(som::TAXA, opus::Channels::Mono, opus::Application::Voip) {
        Ok(mut e) => {
            let _ = e.set_inband_fec(true);
            let _ = e.set_packet_loss_perc(10);
            e
        }
        Err(e) => {
            crate::log::line(&format!("voz: opus: {e}"));
            return geral.mudar(|p| *p = Painel { aviso: Some("A voz não abriu neste PC.".into()), ..Painel::default() });
        }
    };
    let som = som();
    if som.sem_microfone() {
        geral.mudar(|p| p.aviso = Some(SEM_MICROFONE.into()));
    }
    let mut m = Motor {
        canal,
        eu,
        mandar,
        geral,
        rx,
        acorda,
        eventos: Events::new(),
        som,
        rid: 0,
        respostas: HashMap::new(),
        novos: VecDeque::new(),
        entrou: None,
        negado: None,
        fim: None,
        refazer: false,
        reentrar: false,
        envio: None,
        recepcao: None,
        pt: 100,
        exts: Vec::new(),
        fontes: HashMap::new(),
        enc,
        pacote: vec![0u8; 1500],
        mid: "0".into(),
        ts: 0,
        proximo: Instant::now(),
        mudo,
        surdo,
        prefs: Prefs::default(),
        ruido: None,
        soltou: None,
    };
    m.ajustes();
    let fim = match m.chamada() {
        Ok(()) => Fim::Saiu,
        Err(f) => f,
    };
    m.envio = None;
    m.recepcao = None;
    let aviso = match fim {
        Fim::Trocou => return,
        Fim::Saiu => None,
        Fim::Negado(t) => Some(t),
        Fim::Falhou(t) => {
            crate::log::line(&format!("voz: {t}"));
            Some("A voz não conectou. Tente entrar de novo na sala.".to_string())
        }
    };
    (m.mandar)("VOICE_LEAVE", json!({}));
    m.geral.mudar(|p| *p = Painel { aviso, mudo: p.mudo, surdo: p.surdo, ..Painel::default() });
}

impl Motor {
    fn chamada(&mut self) -> Result<(), Fim> {
        (self.mandar)("VOICE_JOIN", json!({ "channel_id": self.canal }));
        let j = self.esperar(ENTRAR, "a sala", |m| m.entrou.take())?;
        self.montar(&j)?;
        loop {
            self.passo(Instant::now() + Duration::from_millis(500))?;
            if let Some(f) = self.fim.take() {
                return Err(f);
            }
            while let Some(p) = self.novos.pop_front() {
                self.consumir(&p)?;
            }
            let agora = Instant::now();
            let parado = [&self.envio, &self.recepcao].into_iter().flatten().any(|p| p.parado_demais(agora));
            if self.reentrar || self.refazer || parado {
                let entrar = std::mem::take(&mut self.reentrar);
                self.refazer = false;
                self.refazer_tudo(entrar)?;
            }
        }
    }

    /// Transportes, microfone, quem já fala na sala e o "falando" do servidor.
    fn montar(&mut self, j: &Value) -> Result<(), Fim> {
        let caps = &j["sfu"]["rtpCapabilities"];
        self.pt = caps["codecs"]
            .as_array()
            .and_then(|l| l.iter().find(|c| c["mimeType"].as_str().is_some_and(|m| m.eq_ignore_ascii_case("audio/opus"))))
            .and_then(|c| c["preferredPayloadType"].as_u64())
            .ok_or_else(|| falhou("sala sem Opus"))? as u8;
        self.exts.clear();
        for h in caps["headerExtensions"].as_array().into_iter().flatten() {
            if h["kind"] != "audio" {
                continue;
            }
            if let (Some(uri), Some(id)) = (h["uri"].as_str(), h["preferredId"].as_u64())
                && let Some((u, e)) = EXTS.iter().find(|(u, _)| *u == uri)
            {
                self.exts.push((id as u8, e.clone(), u));
            }
        }
        self.fontes.clear();
        preso(&self.som.mistura).limpar();
        self.envio = None;
        self.recepcao = None;

        let mut envio = self.transporte("send", CHAVE_ENVIO)?;
        envio.rtc.direct_api().declare_media(self.mid, MediaKind::Audio);
        let ssrc = envio.rtc.direct_api().new_ssrc();
        envio.rtc.direct_api().declare_stream_tx(ssrc, None, self.mid, None);
        let tid = envio.id.clone();
        self.envio = Some(envio);
        let exts: Vec<Value> = self.exts.iter().map(|(id, _, uri)| json!({ "uri": uri, "id": id })).collect();
        self.sfu(
            "produce",
            json!({
                "transport_id": tid, "kind": "audio", "source": "mic",
                "rtpParameters": {
                    "mid": "0",
                    "codecs": [{ "mimeType": "audio/opus", "payloadType": self.pt, "clockRate": 48000, "channels": 2,
                                 "parameters": { "useinbandfec": 1, "minptime": 10 }, "rtcpFeedback": [] }],
                    "headerExtensions": exts,
                    "encodings": [{ "ssrc": *ssrc }],
                    "rtcp": { "cname": format!("next-{}", self.eu), "reducedSize": true },
                },
            }),
        )?;
        self.recepcao = Some(self.transporte("recv", CHAVE_RECEPCAO)?);
        let lista = self.sfu("producers", json!({}))?;
        for p in lista["producers"].as_array().cloned().unwrap_or_default() {
            self.consumir(&p)?;
        }
        let fala = self.sfu("levels", json!({ "on": true }))?;
        self.falando(&fala["ids"]);
        if self.mudo || self.surdo {
            self.estado();
        }
        let (mudo, surdo) = (self.mudo, self.surdo);
        self.geral.mudar(|p| {
            p.fase = Fase::Conectada;
            p.mudo = mudo;
            p.surdo = surdo;
        });
        Ok(())
    }

    /// A mídia caiu: refaz (SFU_REJOIN) ou, se o servidor já tirou a pessoa da sala, entra de novo (VOICE_JOIN).
    fn refazer_tudo(&mut self, mut entrar: bool) -> Result<(), Fim> {
        self.geral.mudar(|p| p.fase = Fase::Reconectando);
        let mut ultimo = String::new();
        for n in 0..TENTATIVAS {
            self.envio = None;
            self.recepcao = None;
            self.entrou = None;
            if n > 0 {
                let ate = Instant::now() + Duration::from_secs(1 << n);
                while Instant::now() < ate {
                    self.passo(ate)?;
                    if let Some(f) = self.fim.take() {
                        return Err(f);
                    }
                }
            }
            let (t, d) = if entrar { ("VOICE_JOIN", json!({ "channel_id": self.canal })) } else { ("SFU_REJOIN", json!({ "channel_id": self.canal })) };
            (self.mandar)(t, d);
            let r = self.esperar(ENTRAR, "a sala de novo", |m| m.entrou.take()).and_then(|j| self.montar(&j));
            match r {
                Ok(()) => return Ok(()),
                Err(Fim::Falhou(e)) => ultimo = e,
                Err(f) => return Err(f),
            }
            entrar = true; // o SFU_REJOIN não deu: da próxima vez entra de novo na sala
        }
        crate::log::line(&format!("voz: não voltou: {ultimo}"));
        Err(Fim::Negado("A conexão de voz caiu. Entre de novo na sala.".into()))
    }

    fn transporte(&mut self, dir: &str, chave: usize) -> Result<Par, Fim> {
        let t = self.sfu("transport", json!({ "dir": dir }))?;
        let mut cfg = RtcConfig::new().clear_codecs().clear_extension_map();
        cfg.codec_config().add_config(
            self.pt.into(),
            None,
            Codec::Opus,
            Frequency::FORTY_EIGHT_KHZ,
            Some(2),
            FormatParams { min_p_time: Some(10), use_inband_fec: Some(true), ..Default::default() },
        );
        for (id, ext, _) in &self.exts {
            cfg = cfg.set_extension(*id, ext.clone());
        }
        let mut rtc = cfg.build(Instant::now());
        let mut remotos = Vec::new();
        for c in t["iceCandidates"].as_array().into_iter().flatten() {
            if c["protocol"] != "udp" {
                continue;
            }
            let ip = c["address"].as_str().or(c["ip"].as_str()).unwrap_or("");
            if let Ok(a) = format!("{ip}:{}", c["port"]).parse::<SocketAddr>().or_else(|_| format!("[{ip}]:{}", c["port"]).parse()) {
                remotos.push(a);
            }
        }
        let alvo = *remotos.iter().find(|a| a.is_ipv4()).or(remotos.first()).ok_or_else(|| falhou("nenhum candidato UDP do servidor"))?;
        let sock = UdpSocket::bind(SocketAddr::new(ip_local(alvo).map_err(falhou)?, 0)).map_err(falhou)?;
        sock.set_nonblocking(true).map_err(falhou)?;
        let local = sock.local_addr().map_err(falhou)?;
        rtc.add_local_candidate(Candidate::host(local, "udp").map_err(falhou)?);
        for a in remotos.iter().filter(|a| a.is_ipv4() == local.is_ipv4()) {
            rtc.add_remote_candidate(Candidate::host(*a, "udp").map_err(falhou)?);
        }
        let fp = t["dtlsParameters"]["fingerprints"].as_array().and_then(|l| l.iter().find(|f| f["algorithm"] == "sha-256")).ok_or_else(|| falhou("sem impressão DTLS sha-256"))?;
        let fp: Fingerprint = format!("sha-256 {}", fp["value"].as_str().unwrap_or("")).parse().map_err(falhou)?;
        let ice = &t["iceParameters"];
        let mut api = rtc.direct_api();
        api.set_remote_fingerprint(fp);
        api.set_remote_ice_credentials(IceCreds { ufrag: ice["usernameFragment"].as_str().unwrap_or("").into(), pass: ice["password"].as_str().unwrap_or("").into() });
        api.set_ice_controlling(true); // o mediasoup é ICE-lite: quem conecta controla
        api.start_dtls(true).map_err(falhou)?; // cliente DTLS (role 'client' no connect)
        let meu = api.local_dtls_fingerprint().to_string();
        let id = t["id"].as_str().ok_or_else(|| falhou("transporte sem id"))?.to_string();
        let valor = meu.split_once(' ').map(|x| x.1).unwrap_or("");
        self.sfu("connect", json!({ "transport_id": id, "dtlsParameters": { "role": "client", "fingerprints": [{ "algorithm": "sha-256", "value": valor }] } }))?;
        // SAFETY: o socket sai do Poller (Drop do Par) antes de fechar
        unsafe { self.acorda.add(&sock, Sinal::readable(chave)) }.map_err(falhou)?;
        let agora = Instant::now();
        Ok(Par { rtc, sock, local, id, ligado: false, caiu: None, criado: agora, prazo: agora, acorda: self.acorda.clone(), chave })
    }

    /// O que esta sala aceita receber: só Opus e as extensões que o str0m entende.
    fn caps(&self) -> Value {
        json!({
            "codecs": [{ "kind": "audio", "mimeType": "audio/opus", "preferredPayloadType": self.pt, "clockRate": 48000, "channels": 2,
                         "parameters": { "useinbandfec": 1 }, "rtcpFeedback": [] }],
            "headerExtensions": self.exts.iter().map(|(id, _, uri)| json!({ "kind": "audio", "uri": uri, "preferredId": id, "direction": "sendrecv" })).collect::<Vec<_>>(),
        })
    }

    /// Começa a ouvir o microfone de alguém da sala (a transmissão de tela fica para a etapa 6).
    fn consumir(&mut self, p: &Value) -> Result<(), Fim> {
        if p["kind"] != "audio" || p["source"] != "mic" {
            return Ok(());
        }
        let Some(tid) = self.recepcao.as_ref().map(|r| r.id.clone()) else { return Ok(()) };
        let produtor = p["producer_id"].as_str().unwrap_or("").to_string();
        if self.fontes.values().any(|f| f.produtor == produtor) {
            return Ok(());
        }
        let c = self.sfu("consume", json!({ "transport_id": tid, "producer_id": produtor, "rtpCapabilities": self.caps() }))?;
        let rp = &c["rtpParameters"];
        let mid: Mid = rp["mid"].as_str().ok_or_else(|| falhou("consumidor sem mid"))?.into();
        let ssrc: Ssrc = (rp["encodings"][0]["ssrc"].as_u64().ok_or_else(|| falhou("consumidor sem ssrc"))? as u32).into();
        let Some(r) = self.recepcao.as_mut() else { return Ok(()) };
        r.rtc.direct_api().declare_media(mid, MediaKind::Audio);
        r.rtc.direct_api().expect_stream_rx(ssrc, None, mid, None);
        let dec = opus::Decoder::new(som::TAXA, opus::Channels::Mono).map_err(falhou)?;
        let consumidor = c["id"].as_str().unwrap_or("").to_string();
        self.fontes.insert(mid, Fonte { quem: p["user_id"].as_str().unwrap_or("").to_string(), produtor, consumidor: consumidor.clone(), dec });
        self.sfu("resume", json!({ "consumer_id": consumidor }))?;
        Ok(())
    }

    fn tirar(&mut self, campo: impl Fn(&Fonte) -> &str, id: &str) {
        let Some(mid) = self.fontes.iter().find(|(_, f)| campo(f) == id).map(|(m, _)| *m) else { return };
        if let Some(f) = self.fontes.remove(&mid)
            && !self.fontes.values().any(|o| o.quem == f.quem)
        {
            preso(&self.som.mistura).tirar_fonte(&f.quem);
        }
    }

    fn falando(&mut self, ids: &Value) {
        let v: HashSet<String> = ids.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect();
        self.geral.mudar(|p| p.falando = v);
    }

    fn estado(&self) {
        (self.mandar)("VOICE_STATE", json!({ "mute": self.mudo || self.surdo, "deaf": self.surdo }));
    }

    fn sfu(&mut self, op: &str, mut d: Value) -> Result<Value, Fim> {
        self.rid += 1;
        let rid = self.rid;
        d["rid"] = json!(rid);
        d["op"] = json!(op);
        (self.mandar)("SFU", d);
        let r = self.esperar(PEDIDO, op, |m| m.respostas.remove(&rid))?;
        if let Some(e) = r.get("error") {
            return Err(Fim::Falhou(format!("SFU {op}: {e}")));
        }
        Ok(r["data"].clone())
    }

    fn esperar<T>(&mut self, quanto: Duration, o_que: &str, mut f: impl FnMut(&mut Self) -> Option<T>) -> Result<T, Fim> {
        let ate = Instant::now() + quanto;
        loop {
            if let Some(x) = f(self) {
                return Ok(x);
            }
            if let Some(n) = self.negado.take() {
                return Err(Fim::Negado(n));
            }
            if let Some(fim) = self.fim.take() {
                return Err(fim);
            }
            if Instant::now() >= ate {
                return Err(Fim::Falhou(format!("tempo esgotado esperando {o_que}")));
            }
            self.passo(ate)?;
        }
    }

    /// Dorme até a próxima coisa a fazer (ou `ate`) e faz o que chegou.
    fn passo(&mut self, ate: Instant) -> Result<(), Fim> {
        let mut prazo = ate.min(self.proximo);
        for p in [&self.envio, &self.recepcao].into_iter().flatten() {
            prazo = prazo.min(p.prazo);
            let _ = self.acorda.modify(&p.sock, Sinal::readable(p.chave));
        }
        self.eventos.clear();
        if Instant::now() < prazo && self.acorda.wait_deadline(&mut self.eventos, prazo).is_err() {
            thread::sleep(Duration::from_millis(5));
        }
        self.recados();
        let mut evs = Vec::new();
        if let Some(p) = self.envio.as_mut() {
            p.girar(&mut evs)?;
        }
        evs.clear();
        if let Some(p) = self.recepcao.as_mut() {
            p.girar(&mut evs)?;
        }
        for e in evs {
            if let Event::MediaData(m) = e {
                self.ouvir(m);
            }
        }
        self.quadro()
    }

    fn recados(&mut self) {
        while let Ok(m) = self.rx.try_recv() {
            match m {
                Msg::Trocou => self.fim = Some(Fim::Trocou),
                Msg::Pedido(p) => self.pedido(p),
                Msg::Servidor(t, d) => self.servidor(&t, d),
            }
        }
    }

    fn pedido(&mut self, p: Pedido) {
        match p {
            Pedido::Sair => self.fim = Some(Fim::Saiu),
            Pedido::Mudo(b) => self.mudo = b,
            Pedido::Surdo(b) => {
                self.surdo = b;
                if b {
                    preso(&self.som.mistura).limpar();
                }
            }
            Pedido::Ajustes => return self.ajustes(),
            Pedido::Entrar(_) => return,
        }
        let (mudo, surdo) = (self.mudo, self.surdo);
        self.geral.mudar(|x| {
            x.mudo = mudo;
            x.surdo = surdo;
        });
        self.estado();
    }

    /// Lê as preferências da voz e aplica: volumes, ruído, como falar e, se mudou, os aparelhos.
    fn ajustes(&mut self) {
        let p = preferencias::ler();
        preso(&self.som.mistura).ganhos(p.volumes.keys().map(|k| (k.clone(), p.ganho(k))).collect());
        if p.ruido != self.ruido.is_some() {
            self.ruido = p.ruido.then(nnnoiseless::DenoiseState::new);
        }
        let antes = self.som.sem_microfone();
        self.som.trocar(&p.microfone, &p.saida);
        let agora = self.som.sem_microfone();
        if antes != agora {
            self.geral.mudar(|x| x.aviso = agora.then(|| SEM_MICROFONE.to_string()));
        }
        self.prefs = p;
    }

    /// Aperte para falar: a tecla está apertada (ou foi solta há pouco)? Pela voz: sempre.
    fn pode_falar(&mut self, agora: Instant) -> bool {
        let Falar::Tecla(vk) = self.prefs.falar else { return true };
        if crate::tecla::apertada(vk) {
            self.soltou = None;
            return true;
        }
        let quando = *self.soltou.get_or_insert(agora);
        agora.duration_since(quando) < SOLTOU
    }

    fn servidor(&mut self, t: &str, d: Value) {
        let desta = d["channel_id"].as_str() == Some(self.canal.as_str());
        match t {
            "SFU_RES" => {
                if let Some(rid) = d["rid"].as_u64() {
                    self.respostas.insert(rid, d);
                }
            }
            "VOICE_JOINED" if desta => self.entrou = Some(d),
            "VOICE_DENIED" if desta => self.negado = Some(d["reason"].as_str().unwrap_or("Não deu para entrar nesta sala.").to_string()),
            "SFU_NEW_PRODUCER" => self.novos.push_back(d),
            "SFU_PRODUCER_CLOSED" => self.tirar(|f| f.produtor.as_str(), d["producer_id"].as_str().unwrap_or("")),
            "SFU_CONSUMER_CLOSED" => self.tirar(|f| f.consumidor.as_str(), d["consumer_id"].as_str().unwrap_or("")),
            "SFU_SPEAKING" => self.falando(&d["ids"]),
            "SFU_RESET" => {
                if d["gone"].as_bool() == Some(true) {
                    self.reentrar = true;
                } else {
                    self.refazer = true;
                }
            }
            "SFU_MIGRATE" => self.refazer = true, // a voz do servidor trocou de processo: refaz a mídia lá
            // o gateway voltou: a sala continua sendo desta conexão?
            "READY" => (self.mandar)("VOICE_RESUME", json!({ "channel_id": self.canal })),
            "VOICE_RESUMED" if desta || d["channel_id"].is_null() => {
                if d["ok"].as_bool() != Some(true) {
                    self.reentrar = true;
                }
            }
            "VOICE_STATE" if d["user_id"].as_str() == Some(self.eu.as_str()) => {
                if d["channel_id"].is_null() && d["prev_channel_id"].as_str() == Some(self.canal.as_str()) {
                    let porque = d["reason"].as_str().filter(|r| !r.is_empty() && r.contains(' ')).unwrap_or("Você saiu da sala.");
                    self.fim = Some(Fim::Negado(porque.to_string()));
                } else if d["channel_id"].as_str().is_some_and(|c| c != self.canal) {
                    self.fim = Some(Fim::Negado("Você entrou em outra sala.".into()));
                }
            }
            _ => {}
        }
    }

    fn ouvir(&mut self, m: MediaData) {
        if self.surdo {
            return;
        }
        let Some(f) = self.fontes.get_mut(&m.mid) else { return };
        let mut pcm = [0f32; 5760];
        if let Ok(n) = f.dec.decode_float(&m.data, &mut pcm, false) {
            preso(&self.som.mistura).por(&f.quem, &pcm[..n]);
        }
    }

    /// A cada 20 ms: um quadro do microfone, em Opus, para a sala (mudo ou surdo: nada sai).
    fn quadro(&mut self) -> Result<(), Fim> {
        let agora = Instant::now();
        if agora < self.proximo {
            return Ok(());
        }
        self.proximo += QUADRO_T;
        if agora > self.proximo + Duration::from_millis(200) {
            self.proximo = agora + QUADRO_T; // atrasou muito (PC ocupado): não manda rajada
        }
        let ts = self.ts;
        self.ts += QUADRO as u64;
        let mut q = [0f32; QUADRO];
        {
            let mut mic = preso(&self.som.mic);
            if mic.len() < QUADRO {
                return Ok(()); // o microfone ainda não mandou (ou não há microfone)
            }
            for (s, x) in q.iter_mut().zip(mic.drain(..QUADRO)) {
                *s = x;
            }
            if mic.len() > QUADRO * 10 {
                let n = mic.len() - QUADRO * 2;
                mic.drain(..n); // ficou para trás: segue do mais novo
            }
        }
        if self.mudo || self.surdo || !self.pode_falar(agora) {
            return Ok(());
        }
        if !self.envio.as_ref().is_some_and(|p| p.ligado) {
            return Ok(());
        }
        // supressão de ruído: o RNNoise trabalha em pedaços de 10 ms, na escala de 16 bits
        if let Some(r) = self.ruido.as_mut() {
            let mut e = [0f32; nnnoiseless::FRAME_SIZE];
            let mut s = [0f32; nnnoiseless::FRAME_SIZE];
            for pedaco in q.chunks_mut(nnnoiseless::FRAME_SIZE) {
                for (x, y) in e.iter_mut().zip(pedaco.iter()) {
                    *x = y * 32767.0;
                }
                r.process_frame(&mut s, &e);
                for (y, x) in pedaco.iter_mut().zip(s.iter()) {
                    *y = (x / 32767.0).clamp(-1.0, 1.0);
                }
            }
        }
        let Some(p) = self.envio.as_mut() else { return Ok(()) };
        let n = self.enc.encode_float(&q, &mut self.pacote).map_err(falhou)?;
        let nivel = nivel(&q);
        if let Some(w) = p.rtc.writer(self.mid) {
            w.audio_level(nivel, nivel > -50).write(self.pt.into(), agora, MediaTime::new(ts, Frequency::FORTY_EIGHT_KHZ), self.pacote[..n].to_vec()).map_err(falhou)?;
        }
        Ok(())
    }
}

/// Volume do quadro em dBov (0 = o máximo, -127 = silêncio), como vai na extensão de nível do RTP.
fn nivel(q: &[f32]) -> i8 {
    let rms = (q.iter().map(|s| s * s).sum::<f32>() / q.len().max(1) as f32).sqrt();
    (20.0 * rms.max(1e-7).log10()).round().clamp(-127.0, 0.0) as i8
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nivel_do_quadro() {
        assert_eq!(nivel(&[0.0; QUADRO]), -127);
        assert_eq!(nivel(&[1.0; QUADRO]), 0);
        assert_eq!(nivel(&[0.1; QUADRO]), -20);
    }

    #[test]
    fn painel_so_da_chamada_atual() {
        let v = Voz::default();
        let avisos = Arc::new(AtomicU64::new(0));
        let a = avisos.clone();
        let g = |minha| Geral { painel: v.painel.clone(), vez: v.vez.clone(), minha, avisar: { let a = a.clone(); Arc::new(move || { a.fetch_add(1, Ordering::SeqCst); }) } };
        v.vez.store(2, Ordering::SeqCst);
        g(1).mudar(|p| p.fase = Fase::Conectada);
        assert_eq!(v.painel().fase, Fase::Fora, "a chamada de antes não mexe mais");
        g(2).mudar(|p| p.fase = Fase::Conectada);
        g(2).mudar(|p| p.fase = Fase::Conectada);
        assert_eq!((v.painel().fase, avisos.load(Ordering::SeqCst)), (Fase::Conectada, 1), "só avisa a tela quando muda");
        v.pedir(Pedido::Mudo(true));
        assert!(v.painel().mudo, "fora de chamada: só guarda a escolha");
    }

    /// O que chegou ao "alto-falante": volume e quantas vezes a onda cruzou o zero (o dobro da frequência).
    #[derive(Default)]
    struct Ouvido {
        n: usize,
        energia: f64,
        cruzou: usize,
        antes: f32,
    }

    impl Ouvido {
        fn por(&mut self, q: &[f32]) {
            for &s in q {
                self.n += 1;
                self.energia += f64::from(s * s);
                if (s >= 0.0) != (self.antes >= 0.0) {
                    self.cruzou += 1;
                }
                self.antes = s;
            }
        }
        fn rms(&self) -> f64 {
            (self.energia / self.n.max(1) as f64).sqrt()
        }
        fn hz(&self) -> f64 {
            self.cruzou as f64 / 2.0 / (self.n.max(1) as f64 / 48_000.0)
        }
    }

    /// Duas contas do app na mesma sala de um servidor local de verdade, com o SFU (next/teste-voz.mjs, no CI). Sem
    /// aparelho de som: o "microfone" da Ana é um tom de 440 Hz, o do Beto um de 220 Hz, e cada "alto-falante" mede o
    /// que chega. Confere as duas direções, o "falando", o mudo, a queda do gateway sem derrubar a chamada e o sair.
    #[test]
    #[ignore]
    fn voz_de_verdade() {
        use crate::chat::Acao;
        use crate::conexao::{Conexao, Ligacao};
        use std::sync::atomic::AtomicBool;
        let env = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("falta {k}"));
        assert!(crate::ident::server().starts_with("http://127.0.0.1:"), "só contra um servidor local");
        let sala = env("T_SALA");
        let ligar = |t: String| Conexao::ligar(t, false, || {}, || {}).unwrap();
        let (a, b) = (ligar(env("T_TOKEN_A")), ligar(env("T_TOKEN_B")));
        let ate = |o_que: &str, segs: u64, f: &dyn Fn() -> bool| {
            let t = Instant::now();
            while !f() {
                assert!(t.elapsed() < Duration::from_secs(segs), "esperando {o_que}: Ana {:?} / Beto {:?}", a.painel_voz(), b.painel_voz());
                thread::sleep(Duration::from_millis(50));
            }
        };
        ate("as duas conexões", 20, &|| a.ligacao() == Ligacao::Ligada && b.ligacao() == Ligacao::Ligada);
        let ida = a.ver(|d| d.eu.clone());

        let (som_a, som_b) = (Som::sem_aparelho(), Som::sem_aparelho());
        let (ouve_a, ouve_b) = (Arc::new(Mutex::new(Ouvido::default())), Arc::new(Mutex::new(Ouvido::default())));
        let parar = Arc::new(AtomicBool::new(false));
        {
            let (mic_a, mic_b, mist_a, mist_b) = (som_a.mic.clone(), som_b.mic.clone(), som_a.mistura.clone(), som_b.mistura.clone());
            let (oa, ob, p) = (ouve_a.clone(), ouve_b.clone(), parar.clone());
            thread::spawn(move || {
                let (mut fase_a, mut fase_b, mut q) = (0f64, 0f64, [0f32; QUADRO]);
                let tom = |fase: &mut f64, hz: f64| -> Vec<f32> {
                    (0..QUADRO).map(|_| { *fase += 2.0 * std::f64::consts::PI * hz / 48_000.0; (fase.sin() * 0.3) as f32 }).collect()
                };
                let mut prox = Instant::now();
                while !p.load(Ordering::SeqCst) {
                    preso(&mic_a).extend(tom(&mut fase_a, 440.0));
                    preso(&mic_b).extend(tom(&mut fase_b, 220.0));
                    preso(&mist_b).tirar(&mut q);
                    preso(&ob).por(&q);
                    preso(&mist_a).tirar(&mut q);
                    preso(&oa).por(&q);
                    prox += QUADRO_T;
                    thread::sleep(prox.saturating_duration_since(Instant::now()));
                }
            });
        }
        let ouvir = |o: &Arc<Mutex<Ouvido>>, segs: f32| -> (f64, f64) {
            *preso(o) = Ouvido::default();
            thread::sleep(Duration::from_secs_f32(segs));
            let x = preso(o);
            (x.rms(), x.hz())
        };
        a.entrar_na_voz(sala.clone(), Box::new(move || som_a));
        b.entrar_na_voz(sala.clone(), Box::new(move || som_b));
        ate("as duas na sala", 30, &|| a.painel_voz().fase == Fase::Conectada && b.painel_voz().fase == Fase::Conectada);
        ate("o Beto ver a Ana na sala", 10, &|| b.ver(|d| d.voz.get(&ida).is_some_and(|v| v.canal == sala)));
        thread::sleep(Duration::from_secs(2));
        let (rms, hz) = ouvir(&ouve_b, 3.0);
        println!("  o Beto ouve a Ana: volume {rms:.3}, {hz:.0} Hz");
        assert!(rms > 0.05 && (380.0..500.0).contains(&hz), "o Beto ouve o tom de 440 Hz da Ana: {rms} {hz}");
        let (rms, hz) = ouvir(&ouve_a, 2.0);
        println!("  a Ana ouve o Beto: volume {rms:.3}, {hz:.0} Hz");
        assert!(rms > 0.05 && (180.0..260.0).contains(&hz), "a Ana ouve o tom de 220 Hz do Beto: {rms} {hz}");
        ate("o falando da Ana, pelo servidor", 10, &|| b.painel_voz().falando.contains(&ida));

        a.fazer(Acao::Voz(Pedido::Mudo(true)));
        ate("o Beto ver a Ana muda", 10, &|| b.ver(|d| d.voz.get(&ida).is_some_and(|v| v.mudo)));
        thread::sleep(Duration::from_secs(1));
        let (rms, _) = ouvir(&ouve_b, 1.5);
        assert!(rms < 0.01, "muda: nada da Ana chega ({rms})");
        ate("o falando da Ana apagar", 10, &|| !b.painel_voz().falando.contains(&ida));
        a.fazer(Acao::Voz(Pedido::Mudo(false)));
        thread::sleep(Duration::from_secs(1));
        assert!(ouvir(&ouve_b, 1.5).0 > 0.05, "sem o mudo, a voz volta");

        // o gateway do Beto cai e volta: a mídia segue e a sala continua dele
        b.derrubar();
        thread::sleep(Duration::from_millis(300));
        ate("o gateway do Beto voltar", 20, &|| b.ligacao() == Ligacao::Ligada);
        thread::sleep(Duration::from_secs(2));
        ate("o Beto continuar na sala", 20, &|| b.painel_voz().fase == Fase::Conectada);
        assert_eq!(b.painel_voz().sala.as_deref(), Some(sala.as_str()));
        assert!(ouvir(&ouve_b, 1.5).0 > 0.05, "depois da queda do gateway, o Beto segue ouvindo");

        a.fazer(Acao::Voz(Pedido::Sair));
        ate("a Ana sair da sala", 10, &|| a.painel_voz().sala.is_none() && b.ver(|d| !d.voz.contains_key(&ida)));
        assert!(a.painel_voz().aviso.is_none(), "saiu porque pediu: sem aviso");
        b.fazer(Acao::Voz(Pedido::Sair));
        ate("o Beto sair da sala", 10, &|| b.painel_voz().sala.is_none());
        parar.store(true, Ordering::SeqCst);
        a.desligar();
        b.desligar();
    }
}
