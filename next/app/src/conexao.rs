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
use crate::chat::{Acao, Enviando, POR_VEZ};
use crate::dados::Dados;
use crate::{avisos, historico, ident, voz};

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
    vendo: Mutex<(Option<String>, Option<String>)>, // servidor e canal na tela (VIEW)
    digitou: Mutex<Option<(String, Instant)>>,      // último "digitando…" mandado
    token: String,
    aba: String, // identifica esta janela para o servidor (o mesmo papel do id da aba no site)
    acorda: Poller,
    parar: AtomicBool,
    ja: AtomicBool,
    #[cfg(test)]
    cair: AtomicBool,
    avisar: Box<dyn Fn() + Send + Sync>,
    ger: u64, // do histórico no PC: depois de "Sair", esta conexão não grava mais
    voz: voz::Voz,
    me: std::sync::Weak<Conexao>,
    foco: AtomicBool,  // a janela está na frente
    atencao: AtomicBool, // chegou aviso: a barra de tarefas pisca
    abrir: Mutex<Option<(Option<String>, String)>>, // clicou numa notificação: servidor e canal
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
/// `retomar`: caiu no meio de uma chamada; o servidor segura a sala para o VOICE_RESUME (sem isso, tira a pessoa na hora).
fn abrir(bilhete: &str, aba: &str, retomar: bool) -> Result<Linha, String> {
    let base = ident::server();
    if !api::seguro(&base) {
        return Err("servidor sem HTTPS".into());
    }
    let url = format!("{}/gateway?ticket={bilhete}&tab={aba}{}", base.trim_end_matches('/').replacen("http", "ws", 1), if retomar { "&resume=1" } else { "" });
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
    /// `do_pc`: começa com a conta guardada no PC (abriu com a sessão do cofre), que aparece na hora, também sem internet.
    fn nova(token: String, avisar: Box<dyn Fn() + Send + Sync>, do_pc: bool) -> Result<Arc<Self>, String> {
        let dados = do_pc.then(|| historico::conta_guardada(historico::geracao())).flatten().map(|v| Dados::guardada(&v)).unwrap_or_default();
        let acorda = Poller::new().map_err(|e| e.to_string())?;
        Ok(Arc::new_cyclic(|me| Conexao {
            dados: Mutex::new(dados),
            ligacao: Mutex::new(Ligacao::Conectando),
            saida: Mutex::new(VecDeque::new()),
            vendo: Mutex::new((None, None)),
            digitou: Mutex::new(None),
            token,
            aba: format!("next{:08x}", (sorte() * u32::MAX as f64) as u32),
            acorda,
            parar: AtomicBool::new(false),
            ja: AtomicBool::new(false),
            #[cfg(test)]
            cair: AtomicBool::new(false),
            avisar,
            ger: historico::geracao(),
            voz: voz::Voz::default(),
            me: me.clone(),
            foco: AtomicBool::new(false),
            atencao: AtomicBool::new(false),
            abrir: Mutex::new(None),
        }))
    }

    /// Liga e mantém ligada até `desligar`. `encerrada`: o servidor não aceita mais a sessão (senha trocada, saiu em outro
    /// aparelho).
    pub fn ligar(token: String, do_pc: bool, avisar: impl Fn() + Send + Sync + 'static, encerrada: impl FnOnce() + Send + 'static) -> Result<Arc<Self>, String> {
        let c = Self::nova(token, Box::new(avisar), do_pc)?;
        let x = c.clone();
        let corpo = move || {
            if x.manter(&x.token) {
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
        self.voz.encerrar();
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

    /// Servidor e canal na tela (nenhum com a janela escondida): o servidor manda quem está online nele (PRESENCE_SYNC), as
    /// mudanças de presença e o "digitando…" de lá, e não avisa no celular o que chega no canal aberto. Só avisa quando
    /// muda; depois de reconectar, o READY manda de novo.
    pub fn olhar(&self, servidor: Option<&str>, canal: Option<&str>) {
        {
            let mut v = preso(&self.vendo);
            if v.0.as_deref() == servidor && v.1.as_deref() == canal {
                return;
            }
            *v = (servidor.map(str::to_string), canal.map(str::to_string));
        }
        preso(&self.dados).aberto = canal.map(str::to_string);
        self.mandar("VIEW", json!({ "guild_id": servidor, "channel_id": canal }));
    }

    /// Pedidos do chat (navegar.rs), cada um numa linha de execução curta, com a sessão desta conexão.
    pub fn fazer(self: &Arc<Self>, a: Acao) {
        match a {
            Acao::Abrir(canal) => self.carregar(canal, false),
            Acao::Antigas(canal) => self.carregar(canal, true),
            Acao::Enviar { canal, texto, resposta } => {
                let nonce = format!("next{:014x}", (sorte() * (1u64 << 53) as f64) as u64);
                {
                    let mut d = preso(&self.dados);
                    let h = d.chat.h(&canal);
                    h.aviso = None;
                    h.enviando.push(Enviando { nonce: nonce.clone(), texto: texto.clone() });
                }
                (self.avisar)();
                let corpo = json!({ "content": texto, "reply_to": resposta, "nonce": nonce });
                self.pedir("POST", format!("/channels/{canal}/messages"), Some(corpo), move |x, r| {
                    let mut d = preso(&x.dados);
                    if let Ok(v) = &r {
                        d.chat.chegou(v);
                    }
                    let h = d.chat.h(&canal);
                    h.enviando.retain(|e| e.nonce != nonce);
                    if let Err(e) = r {
                        h.aviso = Some(format!("Não foi enviada: {}", e.texto()));
                        h.devolver = Some(texto);
                    }
                });
            }
            Acao::Editar { canal, id, texto } => {
                self.pedir("PATCH", format!("/channels/{canal}/messages/{id}"), Some(json!({ "content": texto })), move |x, r| {
                    if let Err(e) = r {
                        preso(&x.dados).chat.h(&canal).aviso = Some(format!("Não deu para editar: {}", e.texto()));
                    }
                });
            }
            Acao::Apagar { canal, id } => {
                self.pedir("DELETE", format!("/channels/{canal}/messages/{id}"), None, move |x, r| {
                    let mut d = preso(&x.dados);
                    match r {
                        Ok(_) => {
                            d.chat.apagou(&json!({ "id": id, "channel_id": canal }));
                        }
                        Err(e) => d.chat.h(&canal).aviso = Some(format!("Não deu para apagar: {}", e.texto())),
                    }
                });
            }
            // a contagem muda quando o servidor confirma (MESSAGE_UPDATE, também para quem reagiu)
            Acao::Reagir { canal, id, emoji, por } => {
                let caminho = format!("/channels/{canal}/messages/{id}/reactions/{}", api::escapar(&emoji));
                let (metodo, corpo) = if por { ("PUT", Some(json!({}))) } else { ("DELETE", None) };
                self.pedir(metodo, caminho, corpo, move |x, r| {
                    if let Err(e) = r {
                        preso(&x.dados).chat.h(&canal).aviso = Some(format!("Não deu para reagir: {}", e.texto()));
                    }
                });
            }
            Acao::Canais(id) => {
                match preso(&self.dados).servidores.iter_mut().find(|g| g.id == id && !g.buscando) {
                    Some(g) => g.buscando = true, // se falhar, o próximo aviso de cargo ou a reconexão pede de novo
                    None => return,
                }
                self.pedir("GET", format!("/guilds/{id}/channels"), None, move |x, r| {
                    if let Ok(v) = r {
                        preso(&x.dados).canais_chegaram(&id, &v);
                    }
                });
            }
            Acao::AvisoVisto(canal) => preso(&self.dados).chat.h(&canal).aviso = None,
            // "digitando…": no máximo um aviso a cada 4 s por canal (o servidor limita)
            Acao::Digitar(canal) => {
                {
                    let mut u = preso(&self.digitou);
                    if u.as_ref().is_some_and(|(c, t)| *c == canal && t.elapsed() < Duration::from_secs(4)) {
                        return;
                    }
                    *u = Some((canal.clone(), Instant::now()));
                }
                self.mandar("TYPING", json!({ "channel_id": canal }));
            }
            Acao::Lido(canal) => {
                let (tirou, id) = {
                    let mut d = preso(&self.dados);
                    let tirou = d.nao_lidas.remove(&canal).is_some();
                    let h = d.chat.h(&canal);
                    let id = h.msgs.last().map(|m| m.id.clone()).filter(|u| *u != h.lido);
                    if let Some(u) = &id {
                        h.lido = u.clone();
                    }
                    (tirou, id)
                };
                if tirou {
                    (self.avisar)();
                }
                if let Some(id) = id {
                    self.pedir("POST", format!("/channels/{canal}/ack"), Some(json!({ "message_id": id })), |_, _| {});
                }
            }
            Acao::Devolvido(canal) => preso(&self.dados).chat.h(&canal).devolver = None,
            Acao::Voz(voz::Pedido::Entrar(canal)) => self.entrar_na_voz(canal, Box::new(voz::Som::do_pc)),
            Acao::Voz(p) => self.voz.pedir(p),
        }
    }

    /// O que a tela mostra da chamada.
    /// A janela está na frente (a tela diz a cada quadro): o que chega no canal aberto nela não avisa.
    pub fn em_foco(&self, sim: bool) {
        self.foco.store(sim, Ordering::Relaxed);
    }

    /// Chegou aviso desde a última vez (a barra de tarefas pisca).
    pub fn atencao(&self) -> bool {
        self.atencao.swap(false, Ordering::SeqCst)
    }

    /// Clicou numa notificação: (servidor, canal) para abrir.
    pub fn pedido_de_abrir(&self) -> Option<(Option<String>, String)> {
        preso(&self.abrir).take()
    }

    /// "Não perturbe" (pela bandeja): muda o status da conta, como no site.
    pub fn mudar_status(self: &Arc<Self>, s: &'static str) {
        self.pedir("PATCH", "/api/me".into(), Some(json!({ "status": s })), move |c, r| {
            if r.is_ok() {
                let mut d = preso(&c.dados);
                let eu = d.eu.clone();
                if let Some(p) = d.pessoas.get_mut(&eu) {
                    p.status = if s == "dnd" { crate::dados::Status::Ocupado } else { crate::dados::Status::Online };
                }
            }
        });
    }

    /// Menção ou mensagem direta: som, notificação (clicar abre a conversa) e a barra de tarefas piscando.
    fn avisar_pc(&self, a: avisos::Aviso) {
        if let Some(t) = a.som {
            avisos::tocar(t);
        }
        if !a.notificar {
            return;
        }
        self.atencao.store(true, Ordering::SeqCst);
        (self.avisar)();
        let me = self.me.clone();
        let corpo = move || {
            let alvo = (a.servidor.clone(), a.canal.clone());
            avisos::notificar(&a, move || {
                if let Some(x) = me.upgrade() {
                    *preso(&x.abrir) = Some(alvo.clone());
                    (x.avisar)();
                }
            });
        };
        if let Err(e) = thread::Builder::new().name("aviso".into()).spawn(corpo) {
            crate::log::line(&format!("avisos: {e}"));
        }
    }

    pub fn painel_voz(&self) -> voz::Painel {
        self.voz.painel()
    }

    /// Entra numa sala de voz (sai da que estava). `som`: abre o microfone e o alto-falante, já na linha da chamada.
    pub fn entrar_na_voz(self: &Arc<Self>, canal: String, som: Box<dyn FnOnce() -> voz::Som + Send>) {
        let (a, b) = (Arc::downgrade(self), Arc::downgrade(self));
        let mandar: voz::Mandar = Arc::new(move |t: &str, d: Value| {
            if let Some(c) = a.upgrade() {
                c.mandar(t, d);
            }
        });
        let avisar: voz::Avisar = Arc::new(move || {
            if let Some(c) = b.upgrade() {
                (c.avisar)();
            }
        });
        let eu = preso(&self.dados).eu.clone();
        self.voz.entrar(canal, eu, mandar, avisar, som);
    }

    /// As últimas mensagens do canal (antes, as guardadas no PC, que aparecem enquanto o servidor responde), ou as de antes
    /// da mais velha que já está aqui.
    fn carregar(self: &Arc<Self>, canal: String, antigas: bool) {
        let velha = {
            let mut d = preso(&self.dados);
            let h = d.chat.h(&canal);
            let velha = h.msgs.first().map(|m| m.id.clone());
            let pode = if antigas { h.carregado && !h.comeco && velha.is_some() } else { !h.carregado };
            if h.pedindo || !pode {
                return;
            }
            h.pedindo = true;
            h.erro = None;
            velha
        };
        (self.avisar)();
        if let (true, Some(id)) = (antigas, velha) {
            return self.pedir("GET", format!("/channels/{canal}/messages?limit={POR_VEZ}&before={id}"), None, move |x, r| x.carregou(&canal, r, false, POR_VEZ));
        }
        let x = self.clone();
        let tarefa = move || {
            let eu = preso(&x.dados).eu.clone();
            let guardadas = historico::ler(x.ger, &eu, &canal);
            // pede tantas quantas o PC mostrou: todas são conferidas (apagadas e editadas com o app fechado)
            let pedidas = guardadas.len().clamp(POR_VEZ, historico::CANAL);
            if preso(&x.dados).chat.do_pc(&canal, guardadas) {
                (x.avisar)();
            }
            x.pedir("GET", format!("/channels/{canal}/messages?limit={pedidas}"), None, move |x, r| x.carregou(&canal, r, true, pedidas));
        };
        if let Err(e) = thread::Builder::new().name("chat".into()).spawn(tarefa) {
            crate::log::line(&format!("chat: {e}"));
        }
    }

    fn carregou(&self, canal: &str, r: api::Res<Value>, ultimas: bool, pedidas: usize) {
        let mut d = preso(&self.dados);
        match r {
            Ok(v) => d.chat.carregou(canal, &v, ultimas, pedidas),
            Err(e) => {
                let h = d.chat.h(canal);
                h.pedindo = false;
                h.erro = Some(e.texto());
            }
        }
    }

    /// Guarda no PC o que mudou no chat (historico.rs). Fora da tela: na linha da conexão ou na de um pedido.
    fn guardar(&self) {
        historico::guardar(self.ger, || {
            let mut d = preso(&self.dados);
            (d.eu.clone(), d.lote())
        });
    }

    fn pedir(self: &Arc<Self>, metodo: &'static str, caminho: String, corpo: Option<Value>, fim: impl FnOnce(&Conexao, api::Res<Value>) + Send + 'static) {
        let x = self.clone();
        let tarefa = move || {
            let r = api::pedir(metodo, &caminho, Some(x.token.as_str()), Some(("X-LC-Tab", x.aba.as_str())), corpo.as_ref());
            if let Err(e) = &r {
                crate::log::line(&format!("chat: {metodo} {}: {e:?}", caminho.split('?').next().unwrap_or("")));
            }
            fim(&*x, r);
            (x.avisar)();
            x.guardar();
        };
        if let Err(e) = thread::Builder::new().name("chat".into()).spawn(tarefa) {
            crate::log::line(&format!("chat: {e}"));
        }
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
        let mut n = 0;
        while !self.parou() {
            let fim = match api::bilhete(token) {
                Ok(b) => match abrir(&b, &self.aba, self.voz.painel().sala.is_some()) {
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
        let (mudou, aviso) = {
            let mut dd = preso(&self.dados);
            let aviso = if t == "MESSAGE_CREATE" { avisos::decidir(&dd, &d, &avisos::Contexto::agora(self.foco.load(Ordering::Relaxed))) } else { None };
            (dd.aplicar(t, &d), aviso)
        };
        self.guardar();
        if t == "READY" {
            historico::guardar_conta(self.ger, d["user"]["id"].as_str().unwrap_or(""), &d); // para abrir sem internet
            *n = 0;
            self.mudar(Ligacao::Ligada);
            self.mandar("CLIENT_INFO", json!({ "desktop": null, "kind": "desktop" }));
            let (servidor, canal) = preso(&self.vendo).clone();
            self.mandar("VIEW", json!({ "guild_id": servidor, "channel_id": canal }));
            self.mandar("ACTIVE", json!({ "active": false, "kind": "desktop" }));
            // os ajustes da conta (como cada canal avisa, sons): nos testes, só contra um servidor local
            if let Some(x) = self.me.upgrade().filter(|_| !cfg!(test) || std::env::var_os("RESENHA_NEXT_SERVER").is_some()) {
                x.pedir("GET", "/api/me/settings".into(), None, |c, r| {
                    if let Ok(mut v) = r {
                        preso(&c.dados).ajustes = v["settings"].take();
                    }
                });
            }
        }
        if let Some(a) = aviso {
            self.avisar_pc(a);
        }
        if t == "READY" || t.starts_with("VOICE_") || t.starts_with("SFU_") {
            self.voz.recado(t, &d); // depois do READY marcar a conexão como ligada: a voz já pode mandar recados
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
        let x = Conexao::nova(String::new(), Box::new(|| {}), false).unwrap();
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
        x.olhar(Some("10"), None);
        assert_eq!(ler(&mut s), json!({ "t": "VIEW", "d": { "guild_id": "10", "channel_id": null } }), "abriu um servidor");
        x.olhar(Some("10"), None);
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

    /// Abrir sem internet (#297): a conta guardada no PC aparece na hora; o READY de verdade troca tudo.
    #[test]
    fn abre_com_a_conta_do_pc() {
        let _g = historico::tests::arquivo_de_teste("conexao-pc");
        let ready = json!({ "user": { "id": "1", "username": "ana" }, "guilds": [{ "id": "10", "name": "Turma", "owner_id": "1", "channels": [{ "id": "20", "type": 0, "name": "geral", "position": 0 }] }] });
        let x = Conexao::nova(String::new(), Box::new(|| {}), true).unwrap();
        assert!(x.ver(|d| !d.do_pc && d.servidores.is_empty()), "nada guardado ainda");
        x.receber(&json!({ "t": "READY", "d": ready }).to_string(), &mut 0);
        assert_eq!(historico::conta_guardada(historico::geracao()), Some(ready), "o READY fica guardado");
        let y = Conexao::nova(String::new(), Box::new(|| {}), true).unwrap();
        assert!(y.ver(|d| d.do_pc && d.eu == "1" && d.servidores[0].canais.len() == 1), "abriu de novo: a conta do PC na hora");
        let z = Conexao::nova(String::new(), Box::new(|| {}), false).unwrap();
        assert!(z.ver(|d| d.servidores.is_empty()), "quem acabou de entrar espera o READY");
        y.receber(&json!({ "t": "READY", "d": { "user": { "id": "1", "username": "ana" }, "guilds": [] } }).to_string(), &mut 0);
        assert!(y.ver(|d| !d.do_pc && d.servidores.is_empty()), "o READY de verdade troca tudo");
        historico::apagar_tudo();
    }

    #[test]
    fn desligar_fecha_na_hora() {
        let (c, mut s) = par();
        let x = Conexao::nova(String::new(), Box::new(|| {}), false).unwrap();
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
