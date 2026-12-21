// Conversa com o servidor do Resenha (as mesmas rotas do site: server/routes/auth.js, qrlogin.js e oauth.js).
// A sessão vai só no cabeçalho Authorization, nunca no endereço nem no registro do app, e nunca segue redirecionamento.
use std::time::Duration;

use serde_json::{Value, json};

use crate::ident;

#[derive(Debug, Clone, PartialEq)]
pub enum Erro {
    /// sem resposta do servidor (sem internet, servidor fora do ar): vale tentar de novo
    Rede(String),
    /// o servidor respondeu que não: código HTTP e a mensagem dele, já em português
    Servidor(u16, String),
}

impl Erro {
    pub fn texto(&self) -> String {
        match self {
            Erro::Rede(_) => "Não deu para falar com o Resenha. Confira a internet e tente de novo.".into(),
            Erro::Servidor(_, m) => m.clone(),
        }
    }
}

pub type Res<T> = Result<T, Erro>;

/// O sistema vai no nome para quem aprova pelo celular ver "Resenha Next no Windows" (server/qrlogin.js, deviceName).
pub fn user_agent() -> String {
    format!("ResenhaNext/{} (Windows NT 10.0; Win64; x64)", ident::VERSION)
}

/// Só HTTPS (ou este próprio PC, nos testes): senha e sessão nunca saem sem cifra.
pub fn seguro(url: &str) -> bool {
    if url.starts_with("https://") {
        return true;
    }
    let Some(r) = url.strip_prefix("http://") else { return false };
    let host = r.split(['/', '?', '#']).next().unwrap_or("");
    let (nome, porta) = host.split_once(':').unwrap_or((host, "80"));
    (nome == "127.0.0.1" || nome == "localhost") && !porta.is_empty() && porta.bytes().all(|b| b.is_ascii_digit())
}

fn agente() -> ureq::Agent {
    ureq::Agent::new_with_config(
        ureq::config::Config::builder()
            .timeout_connect(Some(Duration::from_secs(10)))
            .timeout_global(Some(Duration::from_secs(25)))
            .http_status_as_error(false) // a mensagem do servidor vem no corpo do erro
            .max_redirects(0)
            .user_agent(user_agent())
            .build(),
    )
}

/// Testes: finge que está sem internet (o endereço do servidor não muda: o cofre do Windows guarda por servidor).
#[cfg(test)]
pub static SEM_REDE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Pedido em JSON. `extra`: um cabeçalho a mais (segredo da consulta do QR Code ou do Discord/Google).
pub fn pedir(metodo: &str, caminho: &str, token: Option<&str>, extra: Option<(&str, &str)>, corpo: Option<&Value>) -> Res<Value> {
    #[cfg(test)]
    if SEM_REDE.load(std::sync::atomic::Ordering::SeqCst) {
        return Err(Erro::Rede("sem internet (teste)".into()));
    }
    let base = ident::server();
    if !seguro(&base) {
        return Err(Erro::Rede("servidor sem HTTPS".into()));
    }
    let mut r = ureq::http::Request::builder().method(metodo).uri(format!("{base}/api{caminho}")).header("Accept", "application/json");
    if let Some(t) = token {
        r = r.header("Authorization", format!("Bearer {t}"));
    }
    if let Some((k, v)) = extra {
        r = r.header(k, v);
    }
    let a = agente();
    let rede = |e: ureq::Error| Erro::Rede(e.to_string());
    let mut resp = match corpo {
        Some(c) => {
            let r = r.header("Content-Type", "application/json").body(c.to_string()).map_err(|e| Erro::Rede(e.to_string()))?;
            a.run(r).map_err(rede)?
        }
        None => a.run(r.body(()).map_err(|e| Erro::Rede(e.to_string()))?).map_err(rede)?,
    };
    let st = resp.status().as_u16();
    let txt = resp.body_mut().read_to_string().map_err(rede)?;
    interpretar(st, &txt)
}

/// Miniatura de uma imagem enviada: pública como no site, então vai sem a sessão. Só do servidor do Resenha.
pub fn baixar(caminho: &str) -> Result<Vec<u8>, String> {
    let base = ident::server();
    if !seguro(&base) || !caminho.starts_with("/thumbs/") {
        return Err("endereço recusado".into());
    }
    let mut r = agente().get(format!("{base}{caminho}")).call().map_err(|e| e.to_string())?;
    match r.status().as_u16() {
        200 => r.body_mut().with_config().limit(30 << 20).read_to_vec().map_err(|e| e.to_string()),
        st => Err(format!("resposta {st}")),
    }
}

/// Texto dentro do endereço (o emoji de uma reação).
pub fn escapar(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { char::from(b).to_string() } else { format!("%{b:02X}") }).collect()
}

fn interpretar(st: u16, txt: &str) -> Res<Value> {
    let j: Option<Value> = serde_json::from_str(txt).ok();
    match st {
        204 => Ok(Value::Null),
        200..=299 => j.ok_or_else(|| Erro::Rede("resposta inválida".into())),
        _ => {
            let m = j.as_ref().and_then(|j| j["error"].as_str()).filter(|s| !s.is_empty()).map(|s| s.chars().take(300).collect::<String>());
            Err(Erro::Servidor(st, m.unwrap_or_else(|| format!("O Resenha respondeu com um erro ({st}). Tente de novo daqui a pouco."))))
        }
    }
}

fn texto(j: &Value, k: &str) -> Res<String> {
    j[k].as_str().filter(|s| !s.is_empty()).map(str::to_string).ok_or_else(|| Erro::Rede(format!("resposta sem {k}")))
}

/// Usuário e senha. `aparelho`: o código deste PC nesta conta (evita o bloqueio por erros feitos por outra pessoa).
pub fn entrar(usuario: &str, senha: &str, aparelho: Option<&str>) -> Res<String> {
    let mut c = json!({ "username": usuario, "password": senha });
    if let Some(d) = aparelho {
        c["device"] = d.into();
    }
    texto(&pedir("POST", "/login", None, None, Some(&c))?, "token")
}

pub fn codigo_do_aparelho(token: &str, atual: Option<&str>) -> Res<String> {
    texto(&pedir("POST", "/login-device", Some(token), None, Some(&json!({ "device": atual })))?, "device")
}

pub fn conferir(token: &str) -> Res<()> {
    pedir("GET", "/auth/check", Some(token), None, None).map(|_| ())
}

/// Bilhete de uso único da conexão viva (server/wsticket.js): vai no endereço do WebSocket no lugar da sessão.
pub fn bilhete(token: &str) -> Res<String> {
    let b = texto(&pedir("POST", "/ws-ticket", Some(token), None, Some(&json!({})))?, "ticket")?;
    if !b.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err(Erro::Rede("bilhete inválido".into()));
    }
    Ok(b)
}

pub fn sair(token: &str) -> Res<()> {
    pedir("POST", "/logout", Some(token), None, Some(&json!({}))).map(|_| ())
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Servidor {
    /// endereço oficial (o celular abre o QR Code por ele)
    pub publico: String,
    /// Discord e Google, só os que o servidor ligou: (id, nome)
    pub provedores: Vec<(String, String)>,
}

pub fn servidor() -> Res<Servidor> {
    Ok(ler_servidor(&pedir("GET", "/server-info", None, None, None)?))
}

fn ler_servidor(j: &Value) -> Servidor {
    let publico = j["public_url"].as_str().filter(|u| seguro(u)).map(|u| u.trim_end_matches('/').to_string()).unwrap_or_else(ident::server);
    let provedores = j["oauth"].as_array().into_iter().flatten()
        .filter_map(|p| Some((p["id"].as_str()?.to_string(), p["name"].as_str()?.to_string())))
        .filter(|(id, _)| !id.is_empty() && id.bytes().all(|b| b.is_ascii_lowercase()))
        .collect();
    Servidor { publico, provedores }
}

#[derive(Clone)]
pub struct QrNovo {
    pub codigo: String,
    pub segredo: String,
}

#[derive(Debug, PartialEq)]
pub enum QrEstado {
    Esperando,
    Lido(String),
    Aprovado(String),
    Recusado,
    Expirou,
}

pub fn qr_novo() -> Res<QrNovo> {
    let j = pedir("POST", "/qr-login", None, None, Some(&json!({})))?;
    let codigo = texto(&j, "code")?;
    if !codigo.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err(Erro::Rede("código inválido".into()));
    }
    Ok(QrNovo { codigo, segredo: texto(&j, "poll")? })
}

pub fn qr_consultar(q: &QrNovo) -> Res<QrEstado> {
    match pedir("GET", &format!("/qr-login/{}", q.codigo), None, Some(("X-QR-Poll", &q.segredo)), None) {
        Ok(j) => Ok(ler_qr(&j)),
        Err(Erro::Servidor(401 | 403, _)) => Ok(QrEstado::Expirou), // o servidor não conhece mais o código
        Err(e) => Err(e),
    }
}

/// Desistiu do QR Code: ele deixa de valer no celular (e a sessão que ele já tiver criado é encerrada).
pub fn qr_largar(q: &QrNovo) -> Res<()> {
    pedir("DELETE", &format!("/qr-login/{}", q.codigo), None, Some(("X-QR-Poll", &q.segredo)), None).map(|_| ())
}

fn ler_qr(j: &Value) -> QrEstado {
    match j["state"].as_str() {
        Some("approved") => j["token"].as_str().filter(|t| !t.is_empty()).map_or(QrEstado::Expirou, |t| QrEstado::Aprovado(t.into())),
        Some("scanned") => QrEstado::Lido(j["user"]["display_name"].as_str().unwrap_or("").into()),
        Some("canceled") => QrEstado::Recusado,
        Some("expired") => QrEstado::Expirou,
        _ => QrEstado::Esperando,
    }
}

#[derive(Clone)]
pub struct Externo {
    pub id: String,
    pub segredo: String,
    /// página do Resenha que pede a confirmação e segue para o Discord ou o Google
    pub url: String,
}

#[derive(Debug, PartialEq)]
pub enum ExternoEstado {
    Esperando,
    Entrou(String),
    SemConta,
    Falhou(String),
}

pub fn externo_novo(provedor: &str) -> Res<Externo> {
    let j = pedir("POST", &format!("/oauth/{provedor}/start"), None, None, Some(&json!({ "client": "app", "mode": "login" })))?;
    let x = Externo { id: texto(&j, "id")?, segredo: texto(&j, "poll")?, url: texto(&j, "url")? };
    if !seguro(&x.url) || !x.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err(Erro::Rede("endereço de entrada inválido".into()));
    }
    Ok(x)
}

pub fn externo_consultar(x: &Externo) -> Res<ExternoEstado> {
    Ok(ler_externo(&pedir("GET", &format!("/oauth/poll/{}", x.id), None, Some(("X-OAuth-Poll", &x.segredo)), None)?))
}

/// Desistiu do Discord ou do Google: terminar no navegador não cria mais sessão.
pub fn externo_largar(x: &Externo) -> Res<()> {
    pedir("DELETE", &format!("/oauth/poll/{}", x.id), None, Some(("X-OAuth-Poll", &x.segredo)), None).map(|_| ())
}

fn ler_externo(j: &Value) -> ExternoEstado {
    if j["state"] != "done" {
        return ExternoEstado::Esperando;
    }
    match (j["kind"].as_str(), j["token"].as_str()) {
        (Some("login"), Some(t)) if !t.is_empty() => ExternoEstado::Entrou(t.into()),
        (Some("signup"), _) => ExternoEstado::SemConta,
        _ => ExternoEstado::Falhou(j["error"].as_str().unwrap_or("Não deu certo. Tente de novo.").into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emoji_no_endereco() {
        assert_eq!((escapar("👍").as_str(), escapar("<:a_b:1>").as_str()), ("%F0%9F%91%8D", "%3C%3Aa_b%3A1%3E"));
    }

    #[test]
    fn so_https_ou_este_pc() {
        for u in ["https://resenha.io", "http://127.0.0.1:3000", "http://localhost:3000/x"] {
            assert!(seguro(u), "{u}");
        }
        for u in ["http://resenha.io", "http://127.0.0.1.evil.com", "http://localhost@evil.com", "http://localhost:1@evil.com", "ftp://x", "javascript:alert(1)", ""] {
            assert!(!seguro(u), "{u}");
        }
    }

    #[test]
    fn respostas() {
        assert_eq!(interpretar(204, ""), Ok(Value::Null));
        assert_eq!(interpretar(401, r#"{"error":"Usuário ou senha inválidos"}"#), Err(Erro::Servidor(401, "Usuário ou senha inválidos".into())));
        assert!(matches!(interpretar(502, "<html>"), Err(Erro::Servidor(502, _))));
        assert!(matches!(interpretar(200, "<html>"), Err(Erro::Rede(_)))); // rede com página de login no meio
    }

    #[test]
    fn estados() {
        assert_eq!(ler_qr(&json!({ "state": "pending" })), QrEstado::Esperando);
        assert_eq!(ler_qr(&json!({ "state": "scanned", "user": { "display_name": "Ana" } })), QrEstado::Lido("Ana".into()));
        assert_eq!(ler_qr(&json!({ "state": "approved", "token": "t" })), QrEstado::Aprovado("t".into()));
        assert_eq!(ler_qr(&json!({ "state": "approved" })), QrEstado::Expirou);
        assert_eq!(ler_externo(&json!({ "state": "pending" })), ExternoEstado::Esperando);
        assert_eq!(ler_externo(&json!({ "state": "done", "kind": "login", "token": "t" })), ExternoEstado::Entrou("t".into()));
        assert_eq!(ler_externo(&json!({ "state": "done", "kind": "signup" })), ExternoEstado::SemConta);
        assert_eq!(ler_externo(&json!({ "state": "done", "kind": "error", "error": "x" })), ExternoEstado::Falhou("x".into()));
        let s = ler_servidor(&json!({ "public_url": "https://resenha.io/", "oauth": [{ "id": "discord", "name": "Discord" }, { "id": "../x", "name": "X" }] }));
        assert_eq!(s, Servidor { publico: "https://resenha.io".into(), provedores: vec![("discord".into(), "Discord".into())] });
    }
}
