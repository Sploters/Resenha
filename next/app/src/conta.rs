// Conta neste PC: quem está entrando, por onde (senha, QR Code, Discord ou Google) e a sessão guardada no cofre do Windows.
// Cada tentativa tem um número (`vez`): cancelar ou começar outra muda o número, e a resposta atrasada da antiga é jogada
// fora (se ela trouxe uma sessão, a sessão é encerrada no servidor). As consultas rodam fora da tela, que só é
// redesenhada quando algo muda.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Map, Value, json};

use crate::api::{self, Erro, ExternoEstado, QrEstado};
use crate::cofre;
use crate::conexao::Conexao;

const SESSAO: &str = "sessao";
const APARELHOS: &str = "aparelhos"; // { usuário: código }, no máximo MAX_APARELHOS
const MAX_APARELHOS: usize = 10;
/// sessões que saíram sem internet: o app encerra no servidor quando a internet voltar (com ele aberto ou ao abrir de novo)
const PENDENTES: &str = "sair-pendente";
const MAX_PENDENTES: usize = 10;
const TERMINOU: &str = "Sua sessão terminou. Entre de novo.";
const PASSO: Duration = Duration::from_millis(1500);
/// quanto tempo insistir para cancelar um pedido sem internet (o servidor esquece os pedidos sozinho em 10 min)
const LARGAR: Duration = Duration::from_secs(600);

/// Pedido aberto no servidor, esperando o celular ou o navegador. Cancelar ou fechar o app encerra ele lá também: senão
/// quem terminasse depois criaria uma sessão que ninguém recebe.
#[derive(Clone)]
enum Pedido {
    Qr(api::QrNovo),
    Externo(api::Externo),
}

impl Pedido {
    fn largar(&self, prazo: Duration) {
        let t = Instant::now();
        loop {
            let r = match self {
                Pedido::Qr(q) => api::qr_largar(q),
                Pedido::Externo(x) => api::externo_largar(x),
            };
            match r {
                Err(Erro::Rede(_)) | Err(Erro::Servidor(429 | 500..=599, _)) if t.elapsed() + PASSO < prazo => thread::sleep(PASSO),
                Err(Erro::Servidor(403 | 410, _)) | Ok(()) => return, // encerrado, ou o servidor já tinha esquecido
                Err(e) => return crate::log::line(&format!("cancelando o pedido de entrada: {e:?}")),
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Tela {
    Abrindo,
    Entrar,
    SemConexao(String),
    Dentro(Option<String>),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Qr {
    Fechado,
    Gerando,
    Aberto(Arc<Pontos>),
    Lido(String),
    Parou(String),
}

/// Desenho do QR Code: `lado` x `lado` quadrinhos, true = preto.
#[derive(Debug, PartialEq)]
pub struct Pontos {
    pub lado: usize,
    pub preto: Vec<bool>,
}

#[derive(Clone)]
pub struct Estado {
    pub tela: Tela,
    pub ocupado: bool,
    pub erro: Option<String>,
    pub qr: Qr,
    /// esperando o Discord ou o Google no navegador (nome do provedor)
    pub externo: Option<String>,
    pub provedores: Vec<(String, String)>,
    pub(crate) vez: u64,
}

impl Estado {
    pub fn novo(tela: Tela) -> Self {
        Estado { tela, ocupado: false, erro: None, qr: Qr::Fechado, externo: None, provedores: vec![], vez: 0 }
    }
}

pub struct Conta {
    st: Mutex<Estado>,
    sessao: Mutex<Option<String>>,
    pedido: Mutex<Option<Pedido>>,
    /// ligada enquanto a pessoa está dentro da conta
    conexao: Mutex<Option<Arc<Conexao>>>,
    tentar: AtomicBool,
    avisar: Arc<dyn Fn() + Send + Sync>,
    abrir_url: Box<dyn Fn(&str) + Send + Sync>,
}

pub fn pontos(texto: &str) -> Option<Arc<Pontos>> {
    let q = qrcodegen::QrCode::encode_text(texto, qrcodegen::QrCodeEcc::Medium).ok()?;
    let n = q.size();
    Some(Arc::new(Pontos { lado: n as usize, preto: (0..n).flat_map(|y| (0..n).map(move |x| (x, y))).map(|(x, y)| q.get_module(x, y)).collect() }))
}

fn ler_sessao() -> Option<(String, Option<String>)> {
    let j: Value = serde_json::from_str(&cofre::ler(SESSAO)?).ok()?;
    Some((j["token"].as_str().filter(|t| !t.is_empty())?.to_string(), j["nome"].as_str().map(str::to_string)))
}

fn aparelhos() -> Map<String, Value> {
    cofre::ler(APARELHOS).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn chave_do_usuario(u: &str) -> String {
    u.trim().to_lowercase()
}

fn pendentes() -> Vec<String> {
    cofre::ler(PENDENTES).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// Muda a lista de sessões a encerrar (uma mudança por vez: a faxina e o "Sair" mexem nela ao mesmo tempo).
fn mexer_pendentes(f: impl FnOnce(&mut Vec<String>)) {
    static TRAVA: Mutex<()> = Mutex::new(());
    let _t = TRAVA.lock().unwrap_or_else(|e| e.into_inner());
    let mut v = pendentes();
    f(&mut v);
    if v.is_empty() {
        cofre::apagar(PENDENTES);
    } else if let Err(m) = cofre::guardar(PENDENTES, "Resenha", &json!(v).to_string()) {
        crate::log::line(&format!("guardando a saída para depois: {m}"));
    }
}

/// Encerra a sessão no servidor. Devolve false se não deu agora (sem internet, servidor fora do ar): fica para depois.
fn encerrar(token: &str) -> bool {
    match api::sair(token) {
        Ok(()) | Err(Erro::Servidor(401 | 403, _)) => true, // encerrada, ou já não valia
        Err(Erro::Rede(_)) | Err(Erro::Servidor(429 | 500..=599, _)) => false,
        Err(e) => {
            crate::log::line(&format!("encerrando a sessão no servidor: {e:?}"));
            true // outra recusa: tentar de novo não muda nada
        }
    }
}

static FAXINA: AtomicBool = AtomicBool::new(false);
static ACORDAR: AtomicBool = AtomicBool::new(false);

/// Encerra no servidor as sessões que saíram sem internet, de fundo, enquanto o app estiver aberto: tenta de novo de
/// 5 s até 60 s, ou na hora quando outra saída chega. Uma faxina só por vez.
fn encerrar_pendentes() {
    if pendentes().is_empty() {
        return;
    }
    if FAXINA.swap(true, Ordering::SeqCst) {
        return ACORDAR.store(true, Ordering::SeqCst);
    }
    thread::spawn(|| {
        let mut espera = 5;
        loop {
            ACORDAR.store(false, Ordering::SeqCst);
            for t in pendentes() {
                if encerrar(&t) {
                    mexer_pendentes(|v| v.retain(|x| x != &t));
                }
            }
            if pendentes().is_empty() {
                FAXINA.store(false, Ordering::SeqCst);
                if pendentes().is_empty() || FAXINA.swap(true, Ordering::SeqCst) {
                    return; // chegou outra no meio: quem chegou começa outra faxina
                }
                continue;
            }
            let t = Instant::now();
            while t.elapsed() < Duration::from_secs(espera) && !ACORDAR.load(Ordering::SeqCst) {
                thread::sleep(Duration::from_millis(250));
            }
            espera = (espera * 2).min(60);
        }
    });
}

/// Desinstalar: encerra a sessão no servidor (e as que saíram sem internet) e nada da conta fica no PC. Sem internet,
/// espera no máximo 8 s; a chave some do PC mesmo assim e a sessão vence sozinha no servidor (30 dias sem uso).
pub fn esquecer() {
    let mut ts = pendentes();
    ts.extend(ler_sessao().map(|x| x.0));
    if !ts.is_empty() {
        let (fim, acabou) = std::sync::mpsc::channel();
        thread::spawn(move || {
            for t in ts {
                encerrar(&t);
            }
            let _ = fim.send(());
        });
        let _ = acabou.recv_timeout(Duration::from_secs(8));
    }
    cofre::apagar(SESSAO);
    cofre::apagar(APARELHOS);
    cofre::apagar(PENDENTES);
    cofre::apagar(crate::historico::COFRE); // o histórico que ficar na pasta de dados não abre mais
}

impl Conta {
    pub fn nova(avisar: impl Fn() + Send + Sync + 'static, abrir_url: impl Fn(&str) + Send + Sync + 'static) -> Arc<Self> {
        Arc::new(Conta {
            st: Mutex::new(Estado::novo(Tela::Abrindo)),
            sessao: Mutex::new(None),
            pedido: Mutex::new(None),
            conexao: Mutex::new(None),
            tentar: AtomicBool::new(false),
            avisar: Arc::new(avisar),
            abrir_url: Box::new(abrir_url),
        })
    }

    fn st(&self) -> MutexGuard<'_, Estado> {
        self.st.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn ver(&self) -> Estado {
        self.st().clone()
    }

    /// A chave da sessão, para os pedidos das próximas partes (conexão, chat e voz).
    #[allow(dead_code)]
    pub fn token(&self) -> Option<String> {
        self.sessao.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// A conexão com o servidor e os dados da conta (só dentro da conta).
    pub fn conexao(&self) -> Option<Arc<Conexao>> {
        self.conexao.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// `do_pc`: começa com a conta guardada no PC (abriu com a sessão do cofre).
    fn ligar(self: &Arc<Self>, token: &str, do_pc: bool) {
        let (a, fraca, t) = (self.avisar.clone(), Arc::downgrade(self), token.to_string());
        let encerrada = move || {
            if let Some(s) = fraca.upgrade() {
                s.sessao_encerrada(&t);
            }
        };
        let c = Conexao::ligar(token.to_string(), do_pc, move || a(), encerrada).map_err(|e| crate::log::line(&format!("conexão: {e}"))).ok();
        self.trocar_conexao(c);
    }

    fn trocar_conexao(&self, nova: Option<Arc<Conexao>>) {
        let velha = std::mem::replace(&mut *self.conexao.lock().unwrap_or_else(|e| e.into_inner()), nova);
        if let Some(c) = velha {
            c.desligar();
        }
    }

    /// O servidor não aceita mais a sessão `token` (senha trocada ou encerrada em outro aparelho).
    fn sessao_encerrada(self: &Arc<Self>, token: &str) {
        {
            let mut atual = self.sessao.lock().unwrap_or_else(|e| e.into_inner());
            if atual.as_deref() != Some(token) {
                return; // já saiu, ou entrou de novo com outra
            }
            *atual = None;
        }
        crate::log::line("a sessão terminou no servidor");
        cofre::apagar(SESSAO);
        crate::historico::apagar_tudo(); // senha trocada ou saiu em outro aparelho: as conversas não ficam no PC
        self.mostrar_entrada(Some(TERMINOU.into()));
    }

    /// Muda o estado se a tentativa `v` ainda vale. Devolve se valia.
    fn se_vale(&self, v: u64, f: impl FnOnce(&mut Estado)) -> bool {
        {
            let mut e = self.st();
            if e.vez != v {
                return false;
            }
            f(&mut e);
        }
        (self.avisar)();
        true
    }

    /// Guarda o pedido aberto pela tentativa `v`. Se ela já foi cancelada, encerra o pedido e devolve false.
    fn segurar(&self, v: u64, p: Pedido) -> bool {
        let e = self.st(); // com o estado preso, nenhum cancelamento passa no meio
        if e.vez == v {
            *self.pedido.lock().unwrap_or_else(|e| e.into_inner()) = Some(p);
            return true;
        }
        drop(e);
        p.largar(LARGAR);
        false
    }

    fn soltar(&self) -> Option<Pedido> {
        self.pedido.lock().unwrap_or_else(|e| e.into_inner()).take()
    }

    /// Encerra no servidor o pedido que estava aberto, sem segurar a tela.
    fn largar(&self) {
        if let Some(p) = self.soltar() {
            thread::spawn(move || p.largar(LARGAR));
        }
    }

    /// O app vai fechar: desliga a conexão e encerra o pedido aberto, esperando no máximo 3 s.
    pub fn fechar(&self) {
        self.st().vez += 1;
        self.trocar_conexao(None);
        if let Some(p) = self.soltar() {
            let (fim, acabou) = std::sync::mpsc::channel();
            thread::spawn(move || {
                p.largar(Duration::ZERO);
                let _ = fim.send(());
            });
            let _ = acabou.recv_timeout(Duration::from_secs(3));
        }
    }

    /// Começa outra tentativa: a anterior deixa de valer.
    fn nova_vez(&self, f: impl FnOnce(&mut Estado)) -> u64 {
        let v = {
            let mut e = self.st();
            e.vez += 1;
            e.ocupado = false;
            e.erro = None;
            e.qr = Qr::Fechado;
            e.externo = None;
            f(&mut e);
            e.vez
        };
        self.largar();
        (self.avisar)();
        v
    }

    fn mostrar_entrada(self: &Arc<Self>, erro: Option<String>) {
        let falta = {
            let mut e = self.st();
            e.vez += 1;
            e.tela = Tela::Entrar;
            e.ocupado = false;
            e.erro = erro;
            e.qr = Qr::Fechado;
            e.externo = None;
            e.provedores.is_empty()
        };
        self.trocar_conexao(None);
        self.largar();
        (self.avisar)();
        if falta {
            let s = self.clone();
            thread::spawn(move || {
                if let Ok(x) = api::servidor() {
                    s.st().provedores = x.provedores;
                    (s.avisar)();
                }
            });
        }
    }

    /// Ao abrir o app: usa a sessão do cofre, se o servidor ainda aceitar. Sem internet, guarda a sessão e tenta de novo.
    pub fn abrir(self: &Arc<Self>) {
        let s = self.clone();
        thread::spawn(move || {
            encerrar_pendentes(); // saiu sem internet da última vez
            let Some((token, nome)) = ler_sessao() else { return s.mostrar_entrada(None) };
            let v = s.st().vez;
            let mut espera = 5;
            loop {
                match api::conferir(&token) {
                    Ok(()) => {
                        s.concluir(v, token, nome, false);
                        return;
                    }
                    Err(Erro::Servidor(401, _)) => {
                        if s.st().vez != v {
                            return; // saiu da conta enquanto conferia
                        }
                        cofre::apagar(SESSAO);
                        crate::historico::apagar_tudo();
                        return s.mostrar_entrada(Some(TERMINOU.into()));
                    }
                    Err(e) => {
                        crate::log::line(&format!("conferindo a sessão: {e:?}"));
                        if crate::historico::tem_conta() {
                            // sem internet, com a conta guardada no PC: abre com ela e a conexão tenta de novo sozinha (#297);
                            // se a sessão tiver terminado, a conexão avisa ao voltar e tudo é apagado
                            s.concluir(v, token, nome, false);
                            return;
                        }
                        if !s.se_vale(v, |x| x.tela = Tela::SemConexao(e.texto())) {
                            return;
                        }
                    }
                }
                let t = Instant::now();
                while t.elapsed() < Duration::from_secs(espera) && !s.tentar.swap(false, Ordering::SeqCst) {
                    thread::sleep(Duration::from_millis(250));
                    if s.st().vez != v {
                        return;
                    }
                }
                espera = (espera * 2).min(60);
            }
        });
    }

    pub fn tentar_agora(&self) {
        self.tentar.store(true, Ordering::SeqCst);
    }

    /// Guarda a sessão recebida e mostra o app; se a tentativa foi cancelada no meio, encerra a sessão no servidor.
    fn concluir(self: &Arc<Self>, v: u64, token: String, nome: Option<String>, guardar: bool) -> bool {
        {
            let mut e = self.st();
            if e.vez != v {
                drop(e);
                if guardar {
                    let _ = api::sair(&token);
                }
                return false;
            }
            e.vez += 1;
            e.ocupado = false;
            e.erro = None;
            e.qr = Qr::Fechado;
            e.externo = None;
            e.tela = Tela::Dentro(nome.clone());
            self.soltar(); // a chave já foi entregue: o pedido acabou
            *self.sessao.lock().unwrap_or_else(|e| e.into_inner()) = Some(token.clone());
            self.ligar(&token, !guardar); // com o estado preso: sair no meio não deixa uma conexão para trás
            if guardar && let Err(m) = cofre::guardar(SESSAO, nome.as_deref().unwrap_or("Resenha"), &json!({ "token": token, "nome": nome }).to_string()) {
                crate::log::line(&format!("guardando a sessão: {m}"));
                e.erro = Some("Você entrou, mas o Windows não deixou guardar a sessão. Da próxima vez será preciso entrar de novo.".into());
            }
        }
        crate::log::line("entrou");
        (self.avisar)();
        true
    }

    pub fn entrar(self: &Arc<Self>, usuario: &str, senha: String) {
        let usuario = usuario.trim().to_string();
        if usuario.is_empty() || senha.is_empty() {
            self.nova_vez(|e| e.erro = Some("Digite o nome de usuário e a senha.".into()));
            return;
        }
        let v = self.nova_vez(|e| e.ocupado = true);
        let s = self.clone();
        thread::spawn(move || {
            let k = chave_do_usuario(&usuario);
            let atual = aparelhos().get(&k).and_then(|x| x.as_str()).map(str::to_string);
            let r = api::entrar(&usuario, &senha, atual.as_deref());
            senha.into_bytes().fill(0);
            match r {
                Ok(token) => {
                    if s.concluir(v, token.clone(), Some(usuario.clone()), true) && let Ok(novo) = api::codigo_do_aparelho(&token, atual.as_deref()) {
                        let mut m = aparelhos();
                        m.remove(&k);
                        while m.len() >= MAX_APARELHOS {
                            let Some(velho) = m.keys().next().cloned() else { break };
                            m.remove(&velho);
                        }
                        m.insert(k, novo.into());
                        let _ = cofre::guardar(APARELHOS, "Resenha", &Value::Object(m).to_string());
                    }
                }
                Err(e) => {
                    s.se_vale(v, |x| {
                        x.ocupado = false;
                        x.erro = Some(e.texto());
                    });
                }
            }
        });
    }

    pub fn abrir_qr(self: &Arc<Self>) {
        let v = self.nova_vez(|e| e.qr = Qr::Gerando);
        let s = self.clone();
        thread::spawn(move || {
            let parar = |m: &str| {
                if s.se_vale(v, |x| x.qr = Qr::Parou(m.into())) {
                    s.largar();
                }
            };
            let (publico, q) = match api::servidor().and_then(|p| Ok((p.publico, api::qr_novo()?))) {
                Ok(x) => x,
                Err(e) => return parar(&e.texto()),
            };
            if !s.segurar(v, Pedido::Qr(q.clone())) {
                return;
            }
            let Some(p) = pontos(&format!("{publico}/qr/{}", q.codigo)) else { return parar("Não deu para desenhar o QR Code.") };
            if !s.se_vale(v, |x| x.qr = Qr::Aberto(p)) {
                return;
            }
            let (t, mut nome) = (Instant::now(), None);
            loop {
                thread::sleep(PASSO);
                if s.st().vez != v {
                    return;
                }
                match api::qr_consultar(&q) {
                    Ok(QrEstado::Lido(n)) if nome.as_ref() != Some(&n) => {
                        nome = Some(n.clone());
                        s.se_vale(v, |x| x.qr = Qr::Lido(n));
                    }
                    Ok(QrEstado::Aprovado(token)) => {
                        s.concluir(v, token, nome.filter(|n| !n.is_empty()), true);
                        return;
                    }
                    Ok(QrEstado::Recusado) => return parar("O pedido foi recusado no celular."),
                    Ok(QrEstado::Expirou) => return parar("O QR Code expirou. Por segurança, ele vale só 2 minutos."),
                    _ if t.elapsed() > Duration::from_secs(180) => return parar("O QR Code expirou. Por segurança, ele vale só 2 minutos."),
                    _ => {}
                }
            }
        });
    }

    pub fn abrir_externo(self: &Arc<Self>, id: &str, nome: &str) {
        let v = self.nova_vez(|e| e.externo = Some(nome.into()));
        let (s, id, nome) = (self.clone(), id.to_string(), nome.to_string());
        thread::spawn(move || {
            let parar = |m: String| {
                let valia = s.se_vale(v, |x| {
                    x.externo = None;
                    x.erro = Some(m);
                });
                if valia {
                    s.largar();
                }
            };
            let x = match api::externo_novo(&id) {
                Ok(x) => x,
                Err(e) => return parar(e.texto()),
            };
            if !s.segurar(v, Pedido::Externo(x.clone())) {
                return;
            }
            (s.abrir_url)(&x.url);
            let t = Instant::now();
            loop {
                thread::sleep(PASSO);
                if s.st().vez != v {
                    return; // cancelou: quem cancelou já encerrou o pedido no servidor
                }
                match api::externo_consultar(&x) {
                    Ok(ExternoEstado::Entrou(token)) => {
                        s.concluir(v, token, None, true);
                        return;
                    }
                    Ok(ExternoEstado::SemConta) => return parar(format!("Esse {nome} ainda não tem conta no Resenha. Crie a conta no site e volte aqui.")),
                    Ok(ExternoEstado::Falhou(m)) | Err(Erro::Servidor(_, m)) => return parar(m),
                    _ if t.elapsed() > Duration::from_secs(900) => return parar("O pedido expirou. Tente de novo.".into()),
                    _ => {}
                }
            }
        });
    }

    /// Volta para a tela de usuário e senha.
    pub fn cancelar(&self) {
        self.nova_vez(|_| {});
    }

    /// Sai da conta: apaga do cofre e o histórico do PC na hora e encerra a sessão no servidor. Sem internet, o pedido
    /// fica guardado (antes de apagar a sessão: fechar o app logo depois não perde ele) e sai quando a internet voltar.
    pub fn sair(self: &Arc<Self>) {
        let token = self.sessao.lock().unwrap_or_else(|e| e.into_inner()).take().or_else(|| ler_sessao().map(|x| x.0));
        if let Some(t) = &token {
            mexer_pendentes(|v| {
                v.retain(|x| x != t);
                v.push(t.clone());
                if v.len() > MAX_PENDENTES {
                    v.remove(0);
                }
            });
        }
        cofre::apagar(SESSAO);
        crate::historico::apagar_tudo();
        self.mostrar_entrada(None);
        if let Some(t) = token {
            thread::spawn(move || {
                if encerrar(&t) {
                    mexer_pendentes(|v| v.retain(|x| x != &t));
                } else {
                    crate::log::line("sem internet para encerrar a sessão no servidor: fica para quando ela voltar");
                }
                encerrar_pendentes();
            });
        }
    }
}

impl Drop for Conta {
    fn drop(&mut self) {
        self.trocar_conexao(None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::conexao::Ligacao;

    #[test]
    fn qr_tem_os_tres_cantos() {
        let p = pontos("https://resenha.io/qr/abcdefghijklmnopqrstuvwxyz012345").unwrap();
        let em = |x: usize, y: usize| p.preto[y * p.lado + x];
        assert_eq!(p.preto.len(), p.lado * p.lado);
        for (x, y) in [(0, 0), (p.lado - 7, 0), (0, p.lado - 7)] {
            assert!(em(x, y) && em(x + 6, y + 6) && em(x + 3, y + 3) && !em(x + 1, y + 1));
        }
    }

    // Contra um servidor do Resenha de verdade, local e vazio (next/teste-entrar.mjs sobe e chama com --ignored).
    // Faz o papel do celular (aprova o QR Code) e do navegador (confirma o Discord de mentira).
    #[test]
    #[ignore]
    fn servidor_de_verdade() {
        let env = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("falta {k}"));
        assert!(crate::ident::server().starts_with("http://127.0.0.1:"), "só contra um servidor local");
        let (usuario, senha, celular) = (env("T_USUARIO"), env("T_SENHA"), env("T_TOKEN"));
        let urls = Arc::new(Mutex::new(Vec::<String>::new()));
        let nova = || {
            let u = urls.clone();
            Conta::nova(|| {}, move |x| u.lock().unwrap().push(x.to_string()))
        };
        let ate = |c: &Arc<Conta>, o_que: &str, f: &dyn Fn(&Estado) -> bool| {
            let t = Instant::now();
            while !f(&c.ver()) {
                let e = c.ver();
                assert!(t.elapsed() < Duration::from_secs(20), "esperando {o_que}: {:?} erro={:?} qr={:?}", e.tela, e.erro, matches!(e.qr, Qr::Aberto(_)));
                thread::sleep(Duration::from_millis(50));
            }
        };
        let dentro = |e: &Estado| matches!(e.tela, Tela::Dentro(_));
        let ligacao = |c: &Arc<Conta>| c.conexao().map(|x| x.ligacao());
        esquecer();

        let c = nova();
        c.abrir();
        ate(&c, "a tela de entrar, com o Discord", &|e| e.tela == Tela::Entrar && e.provedores.iter().any(|p| p.0 == "discord"));
        c.entrar(&usuario, "senha-errada".into());
        ate(&c, "a recusa da senha errada", &|e| e.erro.as_deref() == Some("Usuário ou senha inválidos"));
        assert!(ler_sessao().is_none() && c.token().is_none(), "senha errada não guarda nada");
        c.entrar(&usuario, senha.clone());
        ate(&c, "entrar com a senha", &dentro);
        let t1 = c.token().unwrap();
        assert_eq!(ler_sessao(), Some((t1.clone(), Some(usuario.clone()))), "a sessão está no cofre do Windows");
        let t = Instant::now();
        while aparelhos().is_empty() && t.elapsed() < Duration::from_secs(10) {
            thread::sleep(Duration::from_millis(50));
        }
        assert!(aparelhos().contains_key(&chave_do_usuario(&usuario)), "o código do aparelho também");

        // a conexão viva: a conta chega sozinha, um evento muda os dados e, caindo, ela volta
        ate(&c, "a conexão", &|_| ligacao(&c) == Some(Ligacao::Ligada));
        let eu = c.conexao().unwrap().ver(|d| (d.pessoas[&d.eu].usuario.clone(), d.servidores.len()));
        assert_eq!(eu, (usuario.to_lowercase(), 0));
        let g = api::pedir("POST", "/guilds", Some(&celular), None, Some(&json!({ "name": "Turma" }))).unwrap();
        ate(&c, "o servidor criado em outro aparelho", &|_| c.conexao().unwrap().ver(|d| d.servidores.iter().any(|x| x.nome == "Turma" && !x.canais.is_empty())));
        assert!(g["id"].is_string(), "o servidor responde só o id do servidor criado");
        c.conexao().unwrap().derrubar();
        ate(&c, "a queda", &|_| ligacao(&c) == Some(Ligacao::Caida));
        ate(&c, "a volta sozinha", &|_| ligacao(&c) == Some(Ligacao::Ligada));

        c.fechar(); // o app fechou
        let c = nova(); // abriu de novo
        c.abrir();
        ate(&c, "entrar sozinho com a sessão do cofre", &dentro);
        c.sair();
        assert_eq!(c.ver().tela, Tela::Entrar);
        assert!(ler_sessao().is_none(), "sair apaga do cofre");
        let t = Instant::now();
        while api::conferir(&t1).is_ok() && t.elapsed() < Duration::from_secs(10) {
            thread::sleep(Duration::from_millis(100));
        }
        assert!(matches!(api::conferir(&t1), Err(Erro::Servidor(401, _))), "sair encerra a sessão no servidor");

        // sair sem internet (#275): some do PC na hora e o pedido fica guardado; ao abrir de novo, já com internet, sai
        let internet = |sim: bool| api::SEM_REDE.store(!sim, Ordering::SeqCst);
        let espera = |o_que: &str, f: &dyn Fn() -> bool| {
            let t = Instant::now();
            while !f() {
                assert!(t.elapsed() < Duration::from_secs(20), "esperando {o_que}");
                thread::sleep(Duration::from_millis(100));
            }
        };
        let c = nova();
        c.abrir();
        ate(&c, "a tela de entrar", &|e| e.tela == Tela::Entrar);
        c.entrar(&usuario, senha.clone());
        ate(&c, "entrar de novo", &dentro);
        let t4 = c.token().unwrap();
        internet(false);
        c.sair();
        assert!(ler_sessao().is_none() && c.token().is_none(), "sem internet, sair apaga do PC na hora");
        assert_eq!(pendentes(), vec![t4.clone()], "o pedido de sair fica guardado no cofre");
        thread::sleep(Duration::from_secs(3)); // a 1ª tentativa falha: continua guardado (só sai da lista quando o servidor encerra)
        assert_eq!(pendentes(), vec![t4.clone()]);
        internet(true);
        c.fechar();
        let c = nova(); // abriu de novo, com internet
        c.abrir();
        ate(&c, "a tela de entrar", &|e| e.tela == Tela::Entrar);
        espera("a saída guardada chegar ao servidor", &|| matches!(api::conferir(&t4), Err(Erro::Servidor(401, _))) && pendentes().is_empty());

        // desinstalar encerra no servidor a sessão do cofre e as que saíram sem internet; sem internet, não trava
        let t5 = api::entrar(&usuario, &senha, None).unwrap();
        let t6 = api::entrar(&usuario, &senha, None).unwrap();
        cofre::guardar(SESSAO, "x", &json!({ "token": t5, "nome": "x" }).to_string()).unwrap();
        mexer_pendentes(|v| v.push(t6.clone()));
        esquecer();
        assert!(ler_sessao().is_none() && pendentes().is_empty() && aparelhos().is_empty(), "desinstalar não deixa nada da conta no PC");
        for t in [&t5, &t6] {
            assert!(matches!(api::conferir(t), Err(Erro::Servidor(401, _))), "desinstalar encerra a sessão no servidor");
        }
        let t7 = api::entrar(&usuario, &senha, None).unwrap();
        cofre::guardar(SESSAO, "x", &json!({ "token": t7, "nome": "x" }).to_string()).unwrap();
        internet(false);
        let t = Instant::now();
        esquecer();
        internet(true);
        assert!(t.elapsed() < Duration::from_secs(10) && ler_sessao().is_none(), "sem internet, desinstalar apaga do PC e não trava");
        api::sair(&t7).unwrap();

        // sessão encerrada em outro aparelho: pede para entrar de novo e limpa o cofre
        cofre::guardar(SESSAO, "x", &json!({ "token": t1, "nome": "x" }).to_string()).unwrap();
        let c = nova();
        c.abrir();
        ate(&c, "o aviso de sessão terminada", &|e| e.tela == Tela::Entrar && e.erro.is_some());
        assert!(ler_sessao().is_none());

        // QR Code: o celular lê e aprova
        let q = api::qr_novo().unwrap();
        assert_eq!(api::qr_consultar(&q).unwrap(), QrEstado::Esperando);
        let outro = api::QrNovo { codigo: q.codigo.clone(), segredo: "errado".into() };
        assert_eq!(api::qr_consultar(&outro).unwrap(), QrEstado::Expirou, "sem o segredo, não consulta");
        let lido = api::pedir("POST", &format!("/qr-login/{}/scan", q.codigo), Some(&celular), None, Some(&json!({}))).unwrap();
        assert_eq!(lido["agent"], "Resenha Next no Windows", "o celular vê qual aparelho pediu");
        assert!(matches!(api::qr_consultar(&q).unwrap(), QrEstado::Lido(_)));
        api::pedir("POST", &format!("/qr-login/{}/approve", q.codigo), Some(&celular), None, Some(&json!({}))).unwrap();
        let QrEstado::Aprovado(t2) = api::qr_consultar(&q).unwrap() else { panic!("QR não aprovado") };
        api::conferir(&t2).unwrap();
        // "Voltar" e fechar o app encerram o pedido no servidor: aprovar depois, no celular, não cria sessão nenhuma
        let sessoes = || api::pedir("GET", "/sessions", Some(&celular), None, None).unwrap().as_array().unwrap().len();
        let antes = sessoes();
        for fechar in [false, true] {
            c.abrir_qr();
            ate(&c, "o QR Code na tela", &|e| matches!(e.qr, Qr::Aberto(_)));
            let Some(Pedido::Qr(q)) = c.pedido.lock().unwrap().clone() else { panic!("sem pedido aberto") };
            api::pedir("POST", &format!("/qr-login/{}/scan", q.codigo), Some(&celular), None, Some(&json!({}))).unwrap();
            if fechar {
                c.fechar();
            } else {
                c.cancelar();
                assert_eq!(c.ver().qr, Qr::Fechado);
                let t = Instant::now();
                while api::qr_consultar(&q).unwrap() != QrEstado::Expirou && t.elapsed() < Duration::from_secs(10) {
                    thread::sleep(Duration::from_millis(50));
                }
            }
            let aprovar = api::pedir("POST", &format!("/qr-login/{}/approve", q.codigo), Some(&celular), None, Some(&json!({})));
            assert!(matches!(aprovar, Err(Erro::Servidor(410, _))), "aprovar depois de desistir: {aprovar:?}");
            assert!(c.soltar().is_none() && sessoes() == antes, "nenhuma sessão a mais");
        }
        let c = nova();
        c.abrir();
        ate(&c, "a tela de entrar", &|e| e.tela == Tela::Entrar);

        // Discord: 1ª vez sem conta; depois de criada, entra
        c.abrir_externo("discord", "Discord");
        ate(&c, "o endereço para o navegador", &|_| !urls.lock().unwrap().is_empty());
        navegador(&urls.lock().unwrap().remove(0));
        ate(&c, "o aviso de Discord sem conta", &|e| e.erro.as_deref().is_some_and(|m| m.contains("ainda não tem conta")) && e.externo.is_none());
        let x = api::externo_novo("discord").unwrap();
        navegador(&x.url);
        assert_eq!(api::externo_consultar(&x).unwrap(), ExternoEstado::SemConta);
        api::pedir("POST", "/oauth/signup", None, Some(("X-OAuth-Poll", &x.segredo)), Some(&json!({ "id": x.id, "username": "do_discord" }))).unwrap();
        c.abrir_externo("discord", "Discord");
        ate(&c, "o endereço para o navegador", &|_| !urls.lock().unwrap().is_empty());
        navegador(&urls.lock().unwrap().remove(0));
        ate(&c, "entrar com o Discord", &dentro);
        assert!(c.soltar().is_none());
        // cancelou no app com a página do navegador aberta: ela já não leva a lugar nenhum
        let c2 = nova();
        c2.abrir_externo("discord", "Discord");
        ate(&c2, "o endereço para o navegador", &|_| !urls.lock().unwrap().is_empty());
        let (u, Some(Pedido::Externo(x))) = (urls.lock().unwrap().remove(0), c2.pedido.lock().unwrap().clone()) else { panic!("sem pedido aberto") };
        c2.cancelar();
        let t = Instant::now();
        while api::externo_consultar(&x).is_ok() && t.elapsed() < Duration::from_secs(10) {
            thread::sleep(Duration::from_millis(50));
        }
        let st = ureq::Agent::new_with_config(ureq::config::Config::builder().http_status_as_error(false).build()).get(&u).call().unwrap().status();
        assert_eq!(st, 410, "a página do navegador morreu junto");
        // com o app aberto, a sessão é encerrada em outro aparelho: volta para a tela de entrar e limpa o cofre
        let t3 = c.token().unwrap();
        api::conferir(&t3).unwrap();
        ate(&c, "a conexão de quem entrou pelo Discord", &|_| ligacao(&c) == Some(Ligacao::Ligada));
        assert_eq!(c.conexao().unwrap().ver(|d| d.pessoas[&d.eu].usuario.clone()), "do_discord");
        api::sair(&t3).unwrap();
        c.conexao().unwrap().derrubar();
        ate(&c, "o aviso de sessão terminada com o app aberto", &|e| e.tela == Tela::Entrar && e.erro.as_deref() == Some(TERMINOU));
        assert!(ler_sessao().is_none() && c.token().is_none() && c.conexao().is_none());
        esquecer();
    }

    /// O navegador do sistema: abre a página do Resenha, confirma e volta do provedor (de mentira), levando os cookies.
    fn navegador(url: &str) {
        let a = ureq::Agent::new_with_config(ureq::config::Config::builder().max_redirects(0).max_redirects_will_error(false).http_status_as_error(false).build());
        let biscoito = |r: &ureq::http::Response<ureq::Body>, nome: &str| {
            r.headers().get_all("set-cookie").iter().filter_map(|v| v.to_str().ok()).find(|v| v.starts_with(nome)).map(|v| v.split(';').next().unwrap().to_string()).unwrap_or_else(|| panic!("sem {nome}"))
        };
        let ida = a.get(url).call().unwrap();
        assert_eq!(ida.status(), 200);
        let conf = a.post(url).header("Cookie", biscoito(&ida, "lc_oago=")).send_empty().unwrap();
        assert_eq!(conf.status(), 303);
        let prov = conf.headers()["location"].to_str().unwrap().to_string();
        let volta = a.get(&prov).call().unwrap(); // o provedor de mentira devolve direto para o callback
        assert_eq!(volta.status(), 302);
        let fim = a.get(volta.headers()["location"].to_str().unwrap()).header("Cookie", biscoito(&conf, "lc_oauth=")).call().unwrap();
        assert_eq!(fim.status(), 200);
    }
}
