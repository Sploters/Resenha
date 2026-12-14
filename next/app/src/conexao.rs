// Conexão viva com o servidor (/gateway, a mesma do site): bilhete de uso único, READY, eventos e volta sozinha quando cai,
// com espera que cresce e um sorteio (public/backoff.js), para não voltar todo mundo no mesmo instante.
// Uma linha de execução só, dormindo enquanto nada acontece: acorda com algo do servidor, algo para mandar ou a hora de
// conferir se a conexão ainda responde.
use std::collections::VecDeque;
use std::hash::{BuildHasher, Hasher};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use polling::{Event, Events, Poller};
use serde_json::{Value, json};
use tungstenite::client::IntoClientRequest;
use tungstenite::protocol::frame::coding::CloseCode;
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Error as Ws, Message, WebSocket};

use crate::api::{self, Erro};
use crate::dados::Dados;
use crate::ident;

const ABRIR: Duration = Duration::from_secs(8); // por endereço: a rede que some sem avisar não segura a próxima tentativa
const BATIDA: Duration = Duration::from_secs(25); // tanto tempo calado: pergunta se o servidor ainda está aí
const RESPOSTA: Duration = Duration::from_secs(10); // e espera isso pela resposta
const TETO: u64 = 10_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ligacao {
    Conectando,
    Ligada,
    Caida,
    /// o servidor avisou que ia reiniciar (atualização): volta em segundos
    Reiniciando,
}

#[derive(Debug, PartialEq)]
enum Fim {
    Caiu(String),
    SessaoEncerrada,
}

type Linha = WebSocket<MaybeTlsStream<TcpStream>>;

pub struct Conexao {
    dados: Mutex<Dados>,
    ligacao: Mutex<Ligacao>,
    saida: Mutex<VecDeque<String>>,
    vendo: Mutex<Option<String>>, // servidor na tela (VIEW)
    acorda: Poller,
    parar: AtomicBool,
    ja: AtomicBool,
    #[cfg(test)]
    cair: AtomicBool,
    avisar: Box<dyn Fn() + Send + Sync>,
}

fn preso<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Espera antes da tentativa `n` (0 = a primeira depois de cair): 1, 2, 4, 8 e 10 s, de metade a uma vez e meia disso.
fn espera(n: u32, sorte: f64) -> Duration {
    let base = (1000u64 << n.min(5)).min(TETO) as f64;
    Duration::from_millis((base * (0.5 + sorte)) as u64)
}

/// Número de 0 a 1 (sem chegar a 1), diferente a cada vez.
fn sorte() -> f64 {
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u8(0);
    (h.finish() >> 11) as f64 / (1u64 << 53) as f64
}

fn tcp(c: &Linha) -> Option<&TcpStream> {
    match c.get_ref() {
        MaybeTlsStream::Plain(s) => Some(s),
        MaybeTlsStream::Rustls(s) => Some(&s.sock),
        _ => None,
    }
}

fn ocupado(e: &Ws) -> bool {
    matches!(e, Ws::Io(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut))
}

/// Abre o WebSocket. O bilhete vai no endereço, como no site: vale uma vez, por 30 s, e nunca vai para o registro do app.
fn abrir(bilhete: &str, aba: &str) -> Result<Linha, String> {
    let base = ident::server();
    if !api::seguro(&base) {
        return Err("servidor sem HTTPS".into());
    }
    let url = format!("{}/gateway?ticket={bilhete}&tab={aba}", base.trim_end_matches('/').replacen("http", "ws", 1));
    let mut pedido = url.into_client_request().map_err(|_| "endereço inválido")?;
    pedido.headers_mut().insert("user-agent", api::user_agent().parse().map_err(|_| "cabeçalho inválido")?);
    let (host, porta) = {
        let u = pedido.uri();
        let h = u.host().ok_or("endereço sem servidor")?.trim_matches(['[', ']']).to_string();
        (h, u.port_u16().unwrap_or(if u.scheme_str() == Some("wss") { 443 } else { 80 }))
    };
    let mut erro = "o endereço do servidor não foi encontrado".to_string();
    for destino in (host.as_str(), porta).to_socket_addrs().map_err(|e| e.to_string())?.take(4) {
        let s = match TcpStream::connect_timeout(&destino, ABRIR) {
            Ok(s) => s,
            Err(e) => {
                erro = e.to_string();
                continue;
            }
        };
        let _ = s.set_nodelay(true);
        s.set_read_timeout(Some(ABRIR)).and_then(|_| s.set_write_timeout(Some(ABRIR))).map_err(|e| e.to_string())?;
        match tungstenite::client_tls_with_config(pedido.clone(), s, None, None) {
            Ok((c, _)) => {
                tcp(&c).ok_or("conexão desconhecida")?.set_nonblocking(true).map_err(|e| e.to_string())?;
                return Ok(c);
            }
            Err(e) => erro = e.to_string(),
        }
    }
    Err(erro)
}

impl Conexao {
    fn nova(avisar: Box<dyn Fn() + Send + Sync>) -> Result<Arc<Self>, String> {
        Ok(Arc::new(Conexao {
            dados: Mutex::new(Dados::default()),
            ligacao: Mutex::new(Ligacao::Conectando),
            saida: Mutex::new(VecDeque::new()),
            vendo: Mutex::new(None),
            acorda: Poller::new().map_err(|e| e.to_string())?,
            parar: AtomicBool::new(false),
            ja: AtomicBool::new(false),
            #[cfg(test)]
            cair: AtomicBool::new(false),
            avisar,
        }))
    }

    /// Liga e mantém ligada até `desligar`. `encerrada`: o servidor não aceita mais a sessão (senha trocada, saiu em outro
    /// aparelho).
    pub fn ligar(token: String, avisar: impl Fn() + Send + Sync + 'static, encerrada: impl FnOnce() + Send + 'static) -> Result<Arc<Self>, String> {
        let c = Self::nova(Box::new(avisar))?;
        let x = c.clone();
        let corpo = move || {
            if x.manter(&token) {
                encerrada();
            }
        };
        thread::Builder::new().name("conexao".into()).spawn(corpo).map_err(|e| e.to_string())?;
        Ok(c)
    }

    pub fn ligacao(&self) -> Ligacao {
        *preso(&self.ligacao)
    }

    /// Lê os dados da conta sem copiar. Não segurar por muito tempo: os eventos esperam.
    pub fn ver<T>(&self, f: impl FnOnce(&Dados) -> T) -> T {
        f(&preso(&self.dados))
    }

    pub fn desligar(&self) {
        self.parar.store(true, Ordering::SeqCst);
        let _ = self.acorda.notify();
    }

    pub fn tentar_agora(&self) {
        self.ja.store(true, Ordering::SeqCst);
        let _ = self.acorda.notify();
    }

    /// Faz a conexão cair, como se a rede tivesse sumido.
    #[cfg(test)]
    pub fn derrubar(&self) {
        self.cair.store(true, Ordering::SeqCst);
        let _ = self.acorda.notify();
    }

    /// Manda um recado ao servidor. Sem conexão, é descartado: ao voltar, o READY traz tudo de novo.
    pub fn mandar(&self, t: &str, d: Value) {
        if self.ligacao() == Ligacao::Ligada {
            preso(&self.saida).push_back(json!({ "t": t, "d": d }).to_string());
            let _ = self.acorda.notify();
        }
    }

    /// Servidor na tela (nenhum com a janela escondida): o servidor manda quem está online nele (PRESENCE_SYNC) e as
    /// mudanças de presença de lá. Só avisa quando muda; depois de reconectar, o READY manda de novo.
    pub fn olhar(&self, servidor: Option<&str>) {
        {
            let mut v = preso(&self.vendo);
            if v.as_deref() == servidor {
                return;
            }
            *v = servidor.map(str::to_string);
        }
        // nenhum canal na tela: ainda não há chat aqui, e o servidor acharia que a pessoa está lendo e não avisaria no celular
        self.mandar("VIEW", json!({ "guild_id": servidor, "channel_id": null }));
    }

    fn mudar(&self, l: Ligacao) {
        let antes = std::mem::replace(&mut *preso(&self.ligacao), l);
        if antes != l {
            (self.avisar)();
        }
    }

    fn parou(&self) -> bool {
        self.parar.load(Ordering::SeqCst)
    }

    /// Devolve se parou porque a sessão foi encerrada.
    fn manter(&self, token: &str) -> bool {
        // identifica esta janela para o servidor (o mesmo papel do id da aba no site)
        let aba = format!("next{:08x}", (sorte() * u32::MAX as f64) as u32);
        let mut n = 0;
        while !self.parou() {
            let fim = match api::bilhete(token) {
                Ok(b) => match abrir(&b, &aba) {
                    Ok(c) => self.conversar(c, &mut n),
                    Err(e) => Fim::Caiu(e),
                },
                Err(Erro::Servidor(401, _)) => Fim::SessaoEncerrada,
                Err(e) => Fim::Caiu(format!("{e:?}")),
            };
            if self.parou() {
                break;
            }
            match fim {
                Fim::SessaoEncerrada => return true,
                Fim::Caiu(porque) => {
                    crate::log::line(&format!("conexão: {porque}"));
                    if self.ligacao() != Ligacao::Reiniciando {
                        self.mudar(Ligacao::Caida);
                    }
                }
            }
            preso(&self.saida).clear();
            let ate = Instant::now() + espera(n, sorte());
            n += 1;
            let mut ev = Events::new();
            while Instant::now() < ate && !self.parou() && !self.ja.swap(false, Ordering::SeqCst) {
                ev.clear();
                if self.acorda.wait_deadline(&mut ev, ate).is_err() {
                    thread::sleep(Duration::from_millis(500));
                }
            }
        }
        false
    }

    /// Uma conexão aberta, do READY até cair.
    fn conversar(&self, mut c: Linha, n: &mut u32) -> Fim {
        {
            let Some(s) = tcp(&c) else { return Fim::Caiu("conexão desconhecida".into()) };
            // SAFETY: o socket sai do Poller (delete, abaixo) antes de `c`, que é o dono dele, ser descartado.
            if let Err(e) = unsafe { self.acorda.add(s, Event::readable(1)) } {
                return Fim::Caiu(e.to_string());
            }
        }
        let fim = self.laco(&mut c, n);
        if let Some(s) = tcp(&c) {
            let _ = self.acorda.delete(s);
            let _ = s.set_nonblocking(false);
            let _ = s.set_write_timeout(Some(Duration::from_secs(1)));
        }
        let _ = c.close(None); // avisa o servidor: ele tira esta conexão na hora, sem esperar o tempo dele
        let _ = c.flush();
        fim
    }

    fn laco(&self, c: &mut Linha, n: &mut u32) -> Fim {
        let (mut visto, mut pergunta, mut falta_mandar) = (Instant::now(), None::<Instant>, false);
        let mut ev = Events::new();
        loop {
            if self.parou() {
                return Fim::Caiu("desligada".into());
            }
            #[cfg(test)]
            if self.cair.swap(false, Ordering::SeqCst) {
                return Fim::Caiu("derrubada pelo teste".into());
            }
            loop {
                match c.read() {
                    Ok(Message::Close(f)) => {
                        let codigo = f.map(|f| f.code);
                        if codigo == Some(CloseCode::Restart) {
                            self.mudar(Ligacao::Reiniciando);
                        }
                        return Fim::Caiu(format!("fechada pelo servidor ({codigo:?})"));
                    }
                    Ok(m) => {
                        (visto, pergunta) = (Instant::now(), None);
                        if let Message::Text(t) = m {
                            self.receber(&t, n);
                        }
                    }
                    Err(e) if ocupado(&e) => break,
                    Err(e) => return Fim::Caiu(e.to_string()),
                }
            }
            let agora = Instant::now();
            let prazo = match pergunta {
                Some(p) if agora >= p + RESPOSTA => return Fim::Caiu("o servidor parou de responder".into()),
                Some(p) => p + RESPOSTA,
                None if agora >= visto + BATIDA => {
                    pergunta = Some(agora);
                    preso(&self.saida).push_back(r#"{"t":"PING","d":{"n":0}}"#.into());
                    agora + RESPOSTA
                }
                None => visto + BATIDA,
            };
            loop {
                let Some(m) = preso(&self.saida).pop_front() else { break };
                match c.send(Message::text(m)) {
                    Ok(()) => {}
                    Err(e) if ocupado(&e) => {
                        falta_mandar = true; // já está na fila da conexão: termina de sair quando ela puder
                        break;
                    }
                    Err(e) => return Fim::Caiu(e.to_string()),
                }
            }
            let Some(s) = tcp(c) else { return Fim::Caiu("conexão desconhecida".into()) };
            let quero = if falta_mandar { Event::all(1) } else { Event::readable(1) };
            ev.clear();
            if let Err(e) = self.acorda.modify(s, quero).and_then(|_| self.acorda.wait_deadline(&mut ev, prazo)) {
                return Fim::Caiu(e.to_string());
            }
            if falta_mandar {
                match c.flush() {
                    Ok(()) => falta_mandar = false,
                    Err(e) if ocupado(&e) => {}
                    Err(e) => return Fim::Caiu(e.to_string()),
                }
            }
        }
    }

    fn receber(&self, texto: &str, n: &mut u32) {
        let Ok(mut v) = serde_json::from_str::<Value>(texto) else { return };
        let d = v["d"].take();
        let Some(t) = v["t"].as_str() else { return };
        if t == "SERVER_RESTART" {
            return self.mudar(Ligacao::Reiniciando);
        }
        let mudou = preso(&self.dados).aplicar(t, &d);
        if t == "READY" {
            *n = 0;
            self.mudar(Ligacao::Ligada);
            self.mandar("CLIENT_INFO", json!({ "desktop": null, "kind": "desktop" }));
            // o servidor aberto, sem canal: ainda não há chat nem avisos aqui, senão o servidor acharia que a pessoa está lendo
            // tudo neste PC e deixaria de avisar no celular
            let vendo = preso(&self.vendo).clone();
            self.mandar("VIEW", json!({ "guild_id": vendo, "channel_id": null }));
            self.mandar("ACTIVE", json!({ "active": false, "kind": "desktop" }));
        }
        if mudou {
            (self.avisar)();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn espera_cresce_ate_o_teto() {
        let ms = |n, s| espera(n, s).as_millis();
        assert_eq!([ms(0, 0.5), ms(1, 0.5), ms(2, 0.5), ms(3, 0.5), ms(4, 0.5), ms(40, 0.5)], [1000, 2000, 4000, 8000, 10000, 10000]);
        assert_eq!((ms(0, 0.0), ms(40, 1.0)), (500, 15000));
        for _ in 0..100 {
            assert!((0.0..1.0).contains(&sorte()));
        }
        assert_ne!(sorte(), sorte());
    }

    /// Servidor de mentira, neste PC: aceita o WebSocket e devolve as duas pontas.
    fn par() -> (Linha, WebSocket<TcpStream>) {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let end = l.local_addr().unwrap();
        let servidor = thread::spawn(move || tungstenite::accept(l.accept().unwrap().0).unwrap());
        let (c, _) = tungstenite::client_tls_with_config(format!("ws://{end}/gateway"), TcpStream::connect(end).unwrap(), None, None).unwrap();
        tcp(&c).unwrap().set_nonblocking(true).unwrap();
        (c, servidor.join().unwrap())
    }

    #[test]
    fn conversa_e_queda() {
        let (c, mut s) = par();
        let x = Conexao::nova(Box::new(|| {})).unwrap();
        let y = x.clone();
        let t = thread::spawn(move || {
            let mut n = 7;
            (y.conversar(c, &mut n), n)
        });
        s.send(Message::text(r#"{"t":"READY","d":{"user":{"id":"1","username":"ana"},"users":[],"guilds":[],"dms":[],"relationships":[],"unread":{}}}"#)).unwrap();
        let ler = |s: &mut WebSocket<TcpStream>| serde_json::from_str::<Value>(s.read().unwrap().to_text().unwrap()).unwrap();
        let tipo = |s: &mut WebSocket<TcpStream>| ler(s)["t"].as_str().unwrap().to_string();
        assert_eq!([tipo(&mut s), tipo(&mut s), tipo(&mut s)], ["CLIENT_INFO", "VIEW", "ACTIVE"]);
        assert_eq!((x.ligacao(), x.ver(|d| d.eu.clone())), (Ligacao::Ligada, "1".to_string()));
        x.olhar(Some("10"));
        assert_eq!(ler(&mut s), json!({ "t": "VIEW", "d": { "guild_id": "10", "channel_id": null } }), "abriu um servidor");
        x.olhar(Some("10"));
        let antes = Instant::now();
        x.mandar("TYPING", json!({ "channel_id": "5" }));
        assert_eq!(tipo(&mut s), "TYPING");
        assert!(antes.elapsed() < Duration::from_secs(2), "acorda na hora, sem esperar a batida");
        // mensagem grande, em vários pedaços
        let grande = format!(r#"{{"t":"USER_UPDATE","d":{{"id":"2","username":"beto","custom_status":"{}"}}}}"#, "é".repeat(400_000));
        s.send(Message::text(grande)).unwrap();
        s.send(Message::text(r#"{"t":"SERVER_RESTART","d":{}}"#)).unwrap();
        s.close(Some(tungstenite::protocol::CloseFrame { code: CloseCode::Restart, reason: "".into() })).unwrap();
        let (fim, n) = t.join().unwrap();
        assert!(matches!(fim, Fim::Caiu(_)) && n == 0, "{fim:?} {n}");
        assert_eq!((x.ligacao(), x.ver(|d| d.pessoas["2"].recado.chars().count())), (Ligacao::Reiniciando, 400_000));
        x.mandar("TYPING", json!({}));
        assert!(preso(&x.saida).is_empty(), "sem conexão, não acumula");
    }

    #[test]
    fn desligar_fecha_na_hora() {
        let (c, mut s) = par();
        let x = Conexao::nova(Box::new(|| {})).unwrap();
        let y = x.clone();
        let t = thread::spawn(move || y.conversar(c, &mut 0));
        thread::sleep(Duration::from_millis(100));
        let antes = Instant::now();
        x.desligar();
        t.join().unwrap();
        assert!(antes.elapsed() < Duration::from_secs(2));
        assert!(matches!(s.read(), Ok(Message::Close(_))), "o servidor fica sabendo");
    }
}
