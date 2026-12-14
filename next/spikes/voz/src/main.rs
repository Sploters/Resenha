// Spike N1: voz do Resenha Next em Rust contra o SFU (mediasoup) do servidor, sem mudar nada no servidor.
// Entra numa sala pelo gateway, abre os dois transportes WebRTC (envio e recepção) com o str0m, manda um tom de 440 Hz
// em Opus como "microfone" e recebe e decodifica a voz de quem está na sala. No fim imprime um resumo em JSON.
// Uso: voz-spike <http://host:porta> <chave da sessão> <id da sala> [segundos] [ip local]
// Só para servidor de teste local (a chave vai na URL do gateway, que só vale com WS_URL_TOKEN=1).
use std::collections::{HashMap, VecDeque};
use std::io::ErrorKind;
use std::net::{SocketAddr, TcpStream, UdpSocket};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use str0m::config::Fingerprint;
use str0m::format::{Codec, FormatParams};
use str0m::media::{Frequency, MediaKind, MediaTime, Mid};
use str0m::net::{Protocol, Receive};
use str0m::rtp::{Extension, Ssrc};
use str0m::{Candidate, Event, IceConnectionState, IceCreds, Input, Output, Rtc, RtcConfig};
use tungstenite::{Message, WebSocket};

type R<T> = Result<T, Box<dyn std::error::Error>>;

const EXTS: [(&str, Extension); 4] = [
    ("urn:ietf:params:rtp-hdrext:sdes:mid", Extension::RtpMid),
    ("urn:ietf:params:rtp-hdrext:ssrc-audio-level", Extension::AudioLevel),
    ("http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time", Extension::AbsoluteSendTime),
    ("http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01", Extension::TransportSequenceNumber),
];

struct Peer {
    rtc: Rtc,
    sock: UdpSocket,
    local: SocketAddr,
    id: String,
    up: Option<Instant>,
}

#[derive(Default)]
struct Stats {
    sent: u64,
    rx_pkts: u64,
    rx_bytes: u64,
    rx_samples: u64,
    rx_energy: f64,
    dec_err: u64,
    consumers: u32,
}

struct App {
    ws: WebSocket<TcpStream>,
    rid: u64,
    res: HashMap<u64, Value>,
    notes: VecDeque<Value>,
    joined: Option<Value>,
    send: Option<Peer>,
    recv: Option<Peer>,
    pt: u8,
    exts: Vec<(u8, Extension, &'static str)>,
    decs: HashMap<Mid, opus::Decoder>,
    st: Stats,
    t0: Instant,
    ip: String,
}

fn ms(t0: Instant, t: Option<Instant>) -> Value {
    t.map(|t| json!((t - t0).as_millis() as u64)).unwrap_or(Value::Null)
}

impl App {
    fn out(&mut self, t: &str, d: Value) -> R<()> {
        self.ws.send(Message::Text(json!({ "t": t, "d": d }).to_string().into()))
            .or_else(|e| match e {
                tungstenite::Error::Io(ref io) if io.kind() == ErrorKind::WouldBlock => Ok(()),
                e => Err(e),
            })?;
        Ok(())
    }

    fn on_msg(&mut self, v: Value) {
        let d = v["d"].clone();
        match v["t"].as_str().unwrap_or("") {
            "SFU_RES" => {
                if let Some(rid) = d["rid"].as_u64() {
                    self.res.insert(rid, d);
                }
            }
            "SFU_NEW_PRODUCER" => self.notes.push_back(d),
            "VOICE_JOINED" => self.joined = Some(d),
            t @ ("VOICE_DENIED" | "SFU_RESET") => eprintln!("servidor: {t} {d}"),
            _ => {}
        }
    }

    fn pump(&mut self) -> R<()> {
        loop {
            match self.ws.read() {
                Ok(Message::Text(t)) => {
                    if let Ok(v) = serde_json::from_str::<Value>(t.as_str()) {
                        self.on_msg(v);
                    }
                }
                Ok(Message::Close(_)) => return Err("gateway fechou".into()),
                Ok(_) => {}
                Err(tungstenite::Error::Io(e)) if e.kind() == ErrorKind::WouldBlock => break,
                Err(e) => return Err(e.into()),
            }
        }
        match self.ws.flush() {
            Err(tungstenite::Error::Io(e)) if e.kind() == ErrorKind::WouldBlock => {}
            r => r?,
        }
        for which in 0..2 {
            let p = if which == 0 { self.send.as_mut() } else { self.recv.as_mut() };
            let Some(p) = p else { continue };
            for ev in drive(p)? {
                match ev {
                    Event::Connected => {
                        p.up.get_or_insert(Instant::now());
                    }
                    Event::IceConnectionStateChange(s) => {
                        if s == IceConnectionState::Disconnected {
                            eprintln!("ICE desconectou ({})", if which == 0 { "envio" } else { "recepção" });
                        }
                    }
                    Event::MediaData(m) => {
                        self.st.rx_pkts += 1;
                        self.st.rx_bytes += m.data.len() as u64;
                        if let Some(dec) = self.decs.get_mut(&m.mid) {
                            let mut pcm = [0i16; 5760 * 2];
                            match dec.decode(&m.data, &mut pcm, false) {
                                Ok(n) => {
                                    self.st.rx_samples += n as u64;
                                    for s in &pcm[..n * 2] {
                                        let x = *s as f64 / 32768.0;
                                        self.st.rx_energy += x * x;
                                    }
                                }
                                Err(_) => self.st.dec_err += 1,
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
        Ok(())
    }

    fn wait<T>(&mut self, secs: u64, what: &str, mut f: impl FnMut(&mut Self) -> Option<T>) -> R<T> {
        let until = Instant::now() + Duration::from_secs(secs);
        loop {
            self.pump()?;
            if let Some(x) = f(self) {
                return Ok(x);
            }
            if Instant::now() > until {
                return Err(format!("tempo esgotado esperando {what}").into());
            }
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    fn sfu(&mut self, op: &str, mut d: Value) -> R<Value> {
        self.rid += 1;
        let rid = self.rid;
        d["rid"] = json!(rid);
        d["op"] = json!(op);
        self.out("SFU", d)?;
        let r = self.wait(10, op, |a| a.res.remove(&rid))?;
        if let Some(e) = r.get("error") {
            return Err(format!("SFU {op}: {e}").into());
        }
        Ok(r["data"].clone())
    }

    // a capacidade de receber que o servidor usa para montar o consumidor: só Opus e as extensões que o str0m entende
    fn caps(&self) -> Value {
        json!({
            "codecs": [{ "kind": "audio", "mimeType": "audio/opus", "preferredPayloadType": self.pt, "clockRate": 48000, "channels": 2,
                         "parameters": { "useinbandfec": 1 }, "rtcpFeedback": [] }],
            "headerExtensions": self.exts.iter().map(|(id, _, uri)| json!({ "kind": "audio", "uri": uri, "preferredId": id, "direction": "sendrecv" })).collect::<Vec<_>>(),
        })
    }

    fn transport(&mut self, dir: &str) -> R<Peer> {
        let t = self.sfu("transport", json!({ "dir": dir }))?;
        let mut cfg = RtcConfig::new().clear_codecs().clear_extension_map();
        cfg.codec_config().add_config(
            self.pt.into(), None, Codec::Opus, Frequency::FORTY_EIGHT_KHZ, Some(2),
            FormatParams { min_p_time: Some(10), use_inband_fec: Some(true), ..Default::default() },
        );
        for (id, ext, _) in &self.exts {
            cfg = cfg.set_extension(*id, ext.clone());
        }
        let mut rtc = cfg.build(Instant::now());
        let sock = UdpSocket::bind(format!("{}:0", self.ip))?;
        sock.set_nonblocking(true)?;
        let local = sock.local_addr()?;
        rtc.add_local_candidate(Candidate::host(local, "udp")?);
        let mut n = 0;
        for c in t["iceCandidates"].as_array().ok_or("sem candidatos")? {
            if c["protocol"] != "udp" {
                continue;
            }
            let ip = c["address"].as_str().or(c["ip"].as_str()).ok_or("candidato sem endereço")?;
            let addr: SocketAddr = format!("{ip}:{}", c["port"]).parse()?;
            if addr.is_ipv4() == local.is_ipv4() {
                rtc.add_remote_candidate(Candidate::host(addr, "udp")?);
                n += 1;
            }
        }
        if n == 0 {
            return Err("nenhum candidato UDP do servidor".into());
        }
        let fp = t["dtlsParameters"]["fingerprints"].as_array().ok_or("sem impressão DTLS")?
            .iter().find(|f| f["algorithm"] == "sha-256").ok_or("sem sha-256")?;
        let fp: Fingerprint = format!("sha-256 {}", fp["value"].as_str().unwrap_or("")).parse()?;
        let ice = &t["iceParameters"];
        let mut api = rtc.direct_api();
        api.set_remote_fingerprint(fp);
        api.set_remote_ice_credentials(IceCreds {
            ufrag: ice["usernameFragment"].as_str().unwrap_or("").into(),
            pass: ice["password"].as_str().unwrap_or("").into(),
        });
        api.set_ice_controlling(true); // o mediasoup é ICE-lite: quem conecta controla
        api.start_dtls(true)?; // cliente DTLS (role 'client' no connect)
        let mine = api.local_dtls_fingerprint().to_string();
        let id = t["id"].as_str().ok_or("transporte sem id")?.to_string();
        let value = mine.split_once(' ').map(|x| x.1).unwrap_or("");
        self.sfu("connect", json!({ "transport_id": id, "dtlsParameters": { "role": "client", "fingerprints": [{ "algorithm": "sha-256", "value": value }] } }))?;
        Ok(Peer { rtc, sock, local, id, up: None })
    }

    fn consume(&mut self, producer: &Value) -> R<()> {
        if producer["kind"] != "audio" {
            return Ok(());
        }
        let tid = self.recv.as_ref().ok_or("sem recepção")?.id.clone();
        let c = self.sfu("consume", json!({ "transport_id": tid, "producer_id": producer["producer_id"], "rtpCapabilities": self.caps() }))?;
        let p = &c["rtpParameters"];
        let mid: Mid = p["mid"].as_str().ok_or("consumidor sem mid")?.into();
        let ssrc: Ssrc = (p["encodings"][0]["ssrc"].as_u64().ok_or("consumidor sem ssrc")? as u32).into();
        let rtc = &mut self.recv.as_mut().unwrap().rtc;
        rtc.direct_api().declare_media(mid, MediaKind::Audio);
        rtc.direct_api().expect_stream_rx(ssrc, None, mid, None);
        self.decs.insert(mid, opus::Decoder::new(48000, opus::Channels::Stereo)?);
        self.sfu("resume", json!({ "consumer_id": c["id"] }))?;
        self.st.consumers += 1;
        Ok(())
    }
}

fn drive(p: &mut Peer) -> R<Vec<Event>> {
    let mut evs = Vec::new();
    let mut buf = [0u8; 2048];
    loop {
        match p.sock.recv_from(&mut buf) {
            Ok((n, src)) => {
                if let Ok(r) = Receive::new(Protocol::Udp, src, p.local, &buf[..n]) {
                    p.rtc.handle_input(Input::Receive(Instant::now(), r))?;
                }
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => break,
            Err(e) if e.kind() == ErrorKind::ConnectionReset => continue, // Windows: ICMP de porta fechada
            Err(e) => return Err(e.into()),
        }
    }
    loop {
        match p.rtc.poll_output()? {
            Output::Timeout(t) => {
                let now = Instant::now();
                if t <= now {
                    p.rtc.handle_input(Input::Timeout(now))?;
                    continue;
                }
                break;
            }
            Output::Transmit(t) => {
                let _ = p.sock.send_to(&t.contents, t.destination);
            }
            Output::Event(e) => evs.push(e),
        }
    }
    Ok(evs)
}

fn main() {
    if let Err(e) = run() {
        println!("{}", json!({ "ok": false, "erro": e.to_string() }));
        std::process::exit(1);
    }
}

fn run() -> R<()> {
    let a: Vec<String> = std::env::args().collect();
    if a.len() < 4 {
        return Err("uso: voz-spike <http://host:porta> <chave> <sala> [segundos] [ip local]".into());
    }
    let host = a[1].trim_start_matches("http://").trim_end_matches('/').to_string();
    let secs: u64 = a.get(4).and_then(|s| s.parse().ok()).unwrap_or(10);
    let ip = a.get(5).cloned().unwrap_or_else(|| "127.0.0.1".into());
    let stream = TcpStream::connect(&host)?;
    stream.set_nodelay(true)?;
    let (ws, _) = tungstenite::client::client(format!("ws://{host}/gateway?token={}", a[2]), stream)
        .map_err(|e| format!("gateway: {e}"))?;
    ws.get_ref().set_nonblocking(true)?;
    let t0 = Instant::now();
    let mut app = App {
        ws, rid: 0, res: HashMap::new(), notes: VecDeque::new(), joined: None, send: None, recv: None,
        pt: 100, exts: Vec::new(), decs: HashMap::new(), st: Stats::default(), t0, ip,
    };

    app.out("VOICE_JOIN", json!({ "channel_id": a[3] }))?;
    let joined = app.wait(15, "VOICE_JOINED", |a| a.joined.take())?;
    let caps = &joined["sfu"]["rtpCapabilities"];
    app.pt = caps["codecs"].as_array().ok_or("sem codecs")?.iter()
        .find(|c| c["mimeType"].as_str().is_some_and(|m| m.eq_ignore_ascii_case("audio/opus")))
        .and_then(|c| c["preferredPayloadType"].as_u64()).ok_or("sala sem Opus")? as u8;
    for h in caps["headerExtensions"].as_array().ok_or("sem extensões")? {
        if h["kind"] != "audio" {
            continue;
        }
        if let (Some(uri), Some(id)) = (h["uri"].as_str(), h["preferredId"].as_u64()) {
            if let Some((u, e)) = EXTS.iter().find(|(u, _)| *u == uri) {
                app.exts.push((id as u8, e.clone(), u));
            }
        }
    }
    let t_join = Instant::now();

    // envio: transporte, conexão e o "microfone" (Opus)
    let send = app.transport("send")?;
    let mid: Mid = "0".into();
    let mut send = send;
    send.rtc.direct_api().declare_media(mid, MediaKind::Audio);
    let ssrc = send.rtc.direct_api().new_ssrc();
    send.rtc.direct_api().declare_stream_tx(ssrc, None, mid, None);
    let tid = send.id.clone();
    app.send = Some(send);
    let exts: Vec<Value> = app.exts.iter().map(|(id, _, uri)| json!({ "uri": uri, "id": id })).collect();
    let prod = app.sfu("produce", json!({
        "transport_id": tid, "kind": "audio", "source": "mic",
        "rtpParameters": {
            "mid": "0",
            "codecs": [{ "mimeType": "audio/opus", "payloadType": app.pt, "clockRate": 48000, "channels": 2,
                         "parameters": { "useinbandfec": 1, "minptime": 10 }, "rtcpFeedback": [] }],
            "headerExtensions": exts,
            "encodings": [{ "ssrc": *ssrc }],
            "rtcp": { "cname": "voz-spike", "reducedSize": true },
        },
    }))?;

    // recepção: transporte e o que já toca na sala
    let recv = app.transport("recv")?;
    app.recv = Some(recv);
    let list = app.sfu("producers", json!({}))?;
    for p in list["producers"].as_array().cloned().unwrap_or_default() {
        app.consume(&p)?;
    }

    let mut enc = opus::Encoder::new(48000, opus::Channels::Stereo, opus::Application::Voip)?;
    let mut pcm = [0i16; 960 * 2];
    let mut ts: u64 = 0;
    let mut phase = 0f64;
    let mut next = Instant::now();
    let until = Instant::now() + Duration::from_secs(secs);
    let mut pkt = [0u8; 1500];
    while Instant::now() < until {
        app.pump()?;
        while let Some(n) = app.notes.pop_front() {
            app.consume(&n)?;
        }
        let now = Instant::now();
        let up = app.send.as_ref().is_some_and(|p| p.up.is_some());
        if up && now >= next {
            for i in 0..960 {
                let s = (phase.sin() * 8000.0) as i16;
                phase += 2.0 * std::f64::consts::PI * 440.0 / 48000.0;
                pcm[i * 2] = s;
                pcm[i * 2 + 1] = s;
            }
            let n = enc.encode(&pcm, &mut pkt)?;
            let p = app.send.as_mut().unwrap();
            if let Some(w) = p.rtc.writer(mid) {
                w.audio_level(-20, true).write(
                    app.pt.into(), now, MediaTime::new(ts, Frequency::FORTY_EIGHT_KHZ), pkt[..n].to_vec(),
                )?;
                app.st.sent += 1;
            }
            ts += 960;
            next += Duration::from_millis(20);
            if now > next + Duration::from_millis(200) {
                next = now; // atrasou muito (ex.: máquina ocupada): não manda rajada
            }
        } else if !up {
            next = now;
        }
        std::thread::sleep(Duration::from_millis(2));
    }
    let _ = app.out("VOICE_LEAVE", json!({}));
    let _ = app.ws.flush();

    let rms = if app.st.rx_samples > 0 { (app.st.rx_energy / (app.st.rx_samples * 2) as f64).sqrt() } else { 0.0 };
    println!("{}", json!({
        "ok": true,
        "entrou_ms": (t_join - t0).as_millis() as u64,
        "envio_conectado_ms": ms(t0, app.send.as_ref().and_then(|p| p.up)),
        "recepcao_conectada_ms": ms(t0, app.recv.as_ref().and_then(|p| p.up)),
        "producer": prod["id"],
        "pt": app.pt,
        "extensoes": app.exts.len(),
        "enviados": app.st.sent,
        "consumidores": app.st.consumers,
        "recebidos": app.st.rx_pkts,
        "bytes": app.st.rx_bytes,
        "amostras": app.st.rx_samples,
        "erros_decodificar": app.st.dec_err,
        "rms": (rms * 10000.0).round() / 10000.0,
    }));
    Ok(())
}
