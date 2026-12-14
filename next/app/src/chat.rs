// N1d: o chat dos canais de texto e das conversas diretas. As mensagens ficam só na memória (o histórico no PC é a N1e):
// vêm da API ao abrir o canal (/api/channels/:id/messages, a mesma do site) e depois pelos eventos MESSAGE_CREATE,
// MESSAGE_UPDATE, MESSAGE_DELETE e TYPING (public/gateway.js).
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::Value;

/// Mensagens por pedido (o servidor dá no máximo 100).
pub const POR_VEZ: usize = 50;
/// Por canal, na memória: as mais antigas voltam do servidor quando a pessoa pede.
const GUARDAR: usize = 400;
/// "Fulano está digitando…" some sozinho depois disso (o site repete o aviso enquanto a pessoa digita).
pub const DIGITANDO: Duration = Duration::from_secs(8);
/// Mensagem cifrada de ponta a ponta (server/e2ee.js): este app ainda não abre.
pub const CIFRADA: &str = "e2ee:1:";

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Anexo {
    pub nome: String,
    pub url: String,
    pub imagem: bool,
    pub alt: String,             // descrição escrita por quem mandou
    pub oculto: bool,            // marcado como spoiler no envio
    pub tam: Option<(f32, f32)>, // largura e altura, para guardar o lugar antes de chegar
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Resposta {
    pub id: String,
    pub autor: String,
    pub trecho: String,
    pub apagada: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Mensagem {
    pub id: String,
    pub autor: String,
    pub texto: String,
    pub quando: i64, // milissegundos desde 1970
    pub editada: bool,
    pub sistema: bool, // "entrou no servidor." e parecidas
    pub cifrada: bool,
    pub resposta: Option<Resposta>,
    pub anexos: Vec<Anexo>,
    pub reacoes: Vec<(String, Vec<String>)>, // emoji e quem reagiu
    pub oculta: bool,                         // a moderação marcou a mensagem inteira como spoiler
}

/// Mensagem que saiu deste app e o servidor ainda não confirmou (aparece apagadinha no fim da lista).
#[derive(Clone, Debug, PartialEq)]
pub struct Enviando {
    pub nonce: String,
    pub texto: String,
}

#[derive(Clone, Debug, Default)]
pub struct Historico {
    pub msgs: Vec<Mensagem>, // da mais velha para a mais nova
    pub carregado: bool,
    pub comeco: bool, // não há mensagens mais antigas
    pub pedindo: bool,
    pub erro: Option<String>,  // não deu para carregar
    pub aviso: Option<String>, // não deu para enviar, editar ou apagar
    pub enviando: Vec<Enviando>,
    pub devolver: Option<String>, // texto que não foi enviado: volta para a caixa
    pub lido: String,             // última que este app marcou como lida
}

/// Pedidos da tela do chat, feitos pela conexão depois de desenhar (os dados não ficam presos esperando a rede).
#[derive(Clone, Debug, PartialEq)]
pub enum Acao {
    Abrir(String),
    Antigas(String),
    Enviar { canal: String, texto: String, resposta: Option<String> },
    Editar { canal: String, id: String, texto: String },
    Apagar { canal: String, id: String },
    Canais(String), // servidor privado que voltou a deixar ver os canais
    Reagir { canal: String, id: String, emoji: String, por: bool }, // `por`: falso tira a própria reação
    AvisoVisto(String), // voltou a escrever depois de um envio que falhou
    Digitar(String),
    Lido(String),
    Devolvido(String),
}

#[derive(Clone, Debug, Default)]
pub struct Chat {
    pub canais: HashMap<String, Historico>,
    pub digitando: HashMap<String, HashMap<String, Instant>>, // canal -> pessoa -> quando avisou
}

fn txt(v: &Value) -> String {
    v.as_str().unwrap_or("").to_string()
}

/// Ordem das mensagens: os números são grandes e vêm como texto, então compara pelo tamanho e depois letra a letra.
fn ordem(id: &str) -> (usize, &str) {
    (id.len(), id)
}

pub fn mensagem(v: &Value) -> Option<Mensagem> {
    let id = v["id"].as_str().filter(|s| !s.is_empty())?.to_string();
    let texto = txt(&v["content"]);
    let r = &v["reply"];
    let resposta = r.is_object().then(|| Resposta { id: txt(&r["id"]), autor: txt(&r["author"]["id"]), trecho: txt(&r["content"]), apagada: r["deleted"].as_bool().unwrap_or(false) });
    let anexos = v["attachments"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| {
            let url = a["url"].as_str().filter(|s| !s.is_empty())?.to_string();
            let nome = a["name"].as_str().filter(|s| !s.is_empty()).map_or_else(|| url.rsplit('/').next().unwrap_or("arquivo").to_string(), str::to_string);
            let lado = |k: &str| a[k].as_f64().filter(|n| *n >= 1.0).map(|n| n as f32);
            Some(Anexo {
                imagem: a["type"].as_str().is_some_and(|t| t.starts_with("image/")),
                alt: txt(&a["alt"]),
                oculto: a["spoiler"].as_bool().unwrap_or(false),
                tam: lado("width").zip(lado("height")),
                nome,
                url,
            })
        })
        .collect();
    let reacoes = v["reactions"].as_array().into_iter().flatten().filter_map(|r| Some((r["emoji"].as_str()?.to_string(), r["users"].as_array()?.iter().filter_map(|u| u.as_str().map(str::to_string)).collect()))).collect();
    Some(Mensagem {
        cifrada: texto.starts_with(CIFRADA),
        autor: v["author"]["id"].as_str().or(v["author_id"].as_str()).unwrap_or("").to_string(),
        quando: v["created_at"].as_i64().unwrap_or(0),
        editada: !v["edited_at"].is_null(),
        sistema: v["type"].as_u64().unwrap_or(0) != 0,
        id,
        texto,
        resposta,
        anexos,
        reacoes,
        oculta: v["spoiler"].as_bool().unwrap_or(false),
    })
}

impl Historico {
    /// Junta mensagens sem repetir, na ordem do servidor. `aparar`: com muitas, solta as mais velhas.
    fn juntar(&mut self, novas: Vec<Mensagem>, aparar: bool) -> bool {
        let mut mudou = false;
        for m in novas {
            match self.msgs.binary_search_by(|x| ordem(&x.id).cmp(&ordem(&m.id))) {
                Ok(i) if self.msgs[i] == m => {}
                Ok(i) => {
                    self.msgs[i] = m;
                    mudou = true;
                }
                Err(i) => {
                    self.msgs.insert(i, m);
                    mudou = true;
                }
            }
        }
        if aparar && self.msgs.len() > GUARDAR {
            let sobra = self.msgs.len() - GUARDAR;
            self.msgs.drain(..sobra);
            self.comeco = false;
        }
        mudou
    }

    /// Conversa direta protegida (já tem mensagem cifrada): mandar daqui sairia sem a proteção.
    pub fn protegida(&self) -> bool {
        self.msgs.iter().any(|m| m.cifrada)
    }
}

impl Chat {
    pub fn h(&mut self, canal: &str) -> &mut Historico {
        self.canais.entry(canal.to_string()).or_default()
    }

    /// Mensagem nova (evento ou resposta do envio): entra se o canal já está aberto ou carregando.
    pub fn chegou(&mut self, d: &Value) -> bool {
        let Some(m) = mensagem(d) else { return false };
        let canal = txt(&d["channel_id"]);
        let parou = self.digitando.get_mut(&canal).is_some_and(|p| p.remove(&m.autor).is_some());
        let Some(h) = self.canais.get_mut(&canal).filter(|h| h.carregado || h.pedindo) else { return parou };
        h.juntar(vec![m], true) || parou
    }

    pub fn mudou(&mut self, d: &Value) -> bool {
        let Some(m) = mensagem(d) else { return false };
        let Some(h) = self.canais.get_mut(d["channel_id"].as_str().unwrap_or("")) else { return false };
        match h.msgs.iter_mut().find(|x| x.id == m.id) {
            Some(x) if *x != m => {
                *x = m;
                true
            }
            _ => false,
        }
    }

    pub fn apagou(&mut self, d: &Value) -> bool {
        let (Some(canal), Some(id)) = (d["channel_id"].as_str(), d["id"].as_str()) else { return false };
        let Some(h) = self.canais.get_mut(canal) else { return false };
        let antes = h.msgs.len();
        h.msgs.retain(|m| m.id != id);
        // quem respondeu a ela passa a mostrar que a original foi apagada
        for m in &mut h.msgs {
            if let Some(r) = &mut m.resposta
                && r.id == id
            {
                r.apagada = true;
            }
        }
        antes != h.msgs.len()
    }

    /// Resposta do pedido de mensagens (as últimas ou as de antes da mais velha).
    pub fn carregou(&mut self, canal: &str, lista: &Value) {
        let novas: Vec<Mensagem> = lista.as_array().into_iter().flatten().filter_map(mensagem).collect();
        let h = self.h(canal);
        if novas.len() < POR_VEZ {
            h.comeco = true;
        }
        h.juntar(novas, false);
        h.carregado = true;
        h.pedindo = false;
        h.erro = None;
    }

    pub fn digitou(&mut self, canal: &str, pessoa: &str) {
        self.digitando.entry(canal.to_string()).or_default().insert(pessoa.to_string(), Instant::now());
    }

    pub fn quem_digita(&self, canal: &str) -> Vec<&str> {
        let mut v: Vec<&str> = self.digitando.get(canal).into_iter().flatten().filter(|(_, t)| t.elapsed() < DIGITANDO).map(|(p, _)| p.as_str()).collect();
        v.sort_unstable();
        v
    }
}

pub fn digitando(nomes: &[String]) -> Option<String> {
    match nomes {
        [] => None,
        [a] => Some(format!("{a} está digitando…")),
        [a, b] => Some(format!("{a} e {b} estão digitando…")),
        _ => Some("Várias pessoas estão digitando…".into()),
    }
}

/// Pedaço de texto com o mesmo estilo (markdown básico do chat).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Pedaco {
    pub texto: String,
    pub negrito: bool,
    pub italico: bool,
    pub riscado: bool,
    pub codigo: bool,
    pub oculto: bool, // ||spoiler||
    pub mencao: bool,
    pub link: Option<String>,
    pub emoji: Option<String>, // emoji do servidor: o número dele (o texto fica :nome:)
}

fn fechar(v: &mut Vec<Pedaco>, atual: &mut String, est: &Pedaco) {
    if !atual.is_empty() {
        v.push(Pedaco { texto: std::mem::take(atual), ..est.clone() });
    }
}

/// A marca aparece de novo mais adiante, sem barra antes (\* não fecha)?
fn fecha(r: &str, m: &str) -> bool {
    r.match_indices(m).any(|(i, _)| !r[..i].ends_with('\\'))
}

/// <@id>, <@&cargo>, <#canal> e emoji do servidor <:nome:id>, no texto que aparece.
fn marca(dentro: &str, nome: &impl Fn(char, &str) -> Option<String>) -> Option<String> {
    let num = |s: &str| !s.is_empty() && s.len() <= 24 && s.bytes().all(|b| b.is_ascii_digit());
    if let Some(id) = dentro.strip_prefix("@&") {
        return num(id).then(|| format!("@{}", nome('&', id).unwrap_or_else(|| "cargo".into())));
    }
    if let Some(id) = dentro.strip_prefix('@') {
        let id = id.trim_start_matches('!');
        return num(id).then(|| format!("@{}", nome('@', id).unwrap_or_else(|| "alguém".into())));
    }
    if let Some(id) = dentro.strip_prefix('#') {
        return num(id).then(|| format!("#{}", nome('#', id).unwrap_or_else(|| "canal".into())));
    }
    let r = dentro.strip_prefix("a:").or_else(|| dentro.strip_prefix(':'))?;
    let (n, id) = r.split_once(':')?;
    (num(id) && !n.is_empty()).then(|| format!(":{n}:"))
}

/// O texto numa linha só e sem as marcas, para a prévia da resposta. O spoiler continua escondido.
pub fn previa(t: &str, nome: impl Fn(char, &str) -> Option<String>) -> String {
    let mut s = String::new();
    let mut escondido = false;
    for p in pedacos(t, nome) {
        if !p.oculto {
            s.push_str(&p.texto);
        } else if !escondido {
            s.push_str("(spoiler)");
        }
        escondido = p.oculto;
    }
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// O número do emoji do servidor numa reação (<:nome:id>).
pub fn emoji_da_reacao(e: &str) -> Option<&str> {
    let r = e.strip_prefix("<:").or_else(|| e.strip_prefix("<a:"))?.strip_suffix('>')?;
    r.split_once(':').map(|(_, id)| id)
}

/// Reação em texto: o emoji do servidor vem como <:nome:id> e vira :nome:.
pub fn rosto(e: &str) -> String {
    e.strip_prefix("<:").or_else(|| e.strip_prefix("<a:")).and_then(|r| r.split_once(':')).map_or_else(|| e.to_string(), |(n, _)| format!(":{n}:"))
}

/// Markdown básico (o mesmo subconjunto do site): **negrito**, *itálico*, ~~riscado~~, `código`, ```bloco```, ||spoiler||,
/// links e menções. Uma marca só liga se fecha mais adiante; dentro do código nada é marca. `nome`: tipo ('@', '&', '#') e id.
pub fn pedacos(t: &str, nome: impl Fn(char, &str) -> Option<String>) -> Vec<Pedaco> {
    let mut v = Vec::new();
    let mut est = Pedaco::default();
    let mut atual = String::new();
    let mut i = 0;
    'fora: while i < t.len() {
        let resto = &t[i..];
        // \* sai como está
        if let Some(r) = resto.strip_prefix('\\')
            && let Some(c) = r.chars().next().filter(|c| "*~|`_\\<".contains(*c))
        {
            atual.push(c);
            i += 1 + c.len_utf8();
            continue;
        }
        let cerca = if resto.starts_with("```") { "```" } else if resto.starts_with('`') { "`" } else { "" };
        if !cerca.is_empty()
            && let Some(fim) = resto[cerca.len()..].find(cerca)
            && fim > 0
        {
            fechar(&mut v, &mut atual, &est);
            let mut dentro = resto[cerca.len()..cerca.len() + fim].trim_matches('\n');
            // bloco: a primeira linha pode ser o nome da linguagem
            if cerca == "```"
                && let Some((l, r)) = dentro.split_once('\n')
                && !l.is_empty()
                && !l.contains(' ')
            {
                dentro = r;
            }
            v.push(Pedaco { texto: dentro.to_string(), codigo: true, link: None, ..est.clone() });
            i += cerca.len() * 2 + fim;
            continue;
        }
        for (m, k) in [("**", 0), ("~~", 1), ("||", 2), ("*", 3)] {
            let Some(r) = resto.strip_prefix(m) else { continue };
            if k == 3 && r.starts_with('*') {
                break; // "**" sem par não vira dois itálicos
            }
            let ligado = [est.negrito, est.riscado, est.oculto, est.italico][k];
            if ligado || (r.starts_with(|c: char| !c.is_whitespace()) && fecha(r, m)) {
                fechar(&mut v, &mut atual, &est);
                match k {
                    0 => est.negrito = !ligado,
                    1 => est.riscado = !ligado,
                    2 => est.oculto = !ligado,
                    _ => est.italico = !ligado,
                }
                i += m.len();
                continue 'fora;
            }
        }
        if (resto.starts_with("https://") || resto.starts_with("http://")) && atual.chars().last().is_none_or(|c| !c.is_alphanumeric()) {
            let fim = resto.find(|c: char| c.is_whitespace() || c == '<' || c == '>').unwrap_or(resto.len());
            let url = resto[..fim].trim_end_matches(['.', ',', ')', '!', '?', ';', ':', '"', '\'']);
            if url.len() > "https://".len() {
                fechar(&mut v, &mut atual, &est);
                v.push(Pedaco { texto: url.to_string(), link: Some(url.to_string()), ..est.clone() });
                i += url.len();
                continue;
            }
        }
        if resto.starts_with('<')
            && let Some(fim) = resto.find('>')
            && let Some(m) = marca(&resto[1..fim], &nome)
        {
            fechar(&mut v, &mut atual, &est);
            let emoji = if m.starts_with(':') { resto[1..fim].rsplit(':').next().map(str::to_string) } else { None };
            v.push(Pedaco { mencao: emoji.is_none(), emoji, texto: m, ..est.clone() });
            i += fim + 1;
            continue;
        }
        for todos in ["@everyone", "@here"] {
            if resto.starts_with(todos) {
                fechar(&mut v, &mut atual, &est);
                v.push(Pedaco { texto: todos.to_string(), mencao: true, ..est.clone() });
                i += todos.len();
                continue 'fora;
            }
        }
        let c = resto.chars().next().unwrap_or(' ');
        atual.push(c);
        i += c.len_utf8();
    }
    fechar(&mut v, &mut atual, &est);
    v
}

/// Palavra começando com @ no fim do que está sendo digitado (para sugerir quem marcar).
pub fn marcando(t: &str) -> Option<&str> {
    let p = t.rsplit(char::is_whitespace).next()?;
    p.strip_prefix('@').filter(|q| !q.contains('@') && q.chars().count() <= 32)
}

/// Troca "@Nome" pela marca que o servidor entende (<@id>), só das pessoas escolhidas na lista de sugestões.
pub fn com_marcas(t: &str, escolhidas: &[(String, String)]) -> String {
    let mut v: Vec<&(String, String)> = escolhidas.iter().collect();
    v.sort_by_key(|(n, _)| std::cmp::Reverse(n.len())); // "@Ana Paula" antes de "@Ana"
    let mut s = t.to_string();
    for (n, id) in v {
        s = s.replace(&format!("@{n}"), &format!("<@{id}>"));
    }
    s
}

/// O contrário, para editar: <@id> vira "@Nome" (e a pessoa entra na lista das escolhidas).
pub fn sem_marcas(t: &str, nome: impl Fn(&str) -> Option<String>) -> (String, Vec<(String, String)>) {
    let (mut s, mut v, mut resto) = (String::new(), Vec::new(), t);
    while let Some(i) = resto.find("<@") {
        s.push_str(&resto[..i]);
        let depois = &resto[i + 2..];
        let id = &depois[..depois.find('>').unwrap_or(0)];
        match (!id.is_empty() && id.bytes().all(|b| b.is_ascii_digit())).then(|| nome(id)).flatten() {
            Some(n) => {
                s.push('@');
                s.push_str(&n);
                v.push((n, id.to_string()));
                resto = &depois[id.len() + 1..];
            }
            None => {
                s.push_str("<@");
                resto = depois;
            }
        }
    }
    s.push_str(resto);
    (s, v)
}

/// Mensagem que continua a anterior (mesma pessoa, poucos minutos depois): sem nome nem foto de novo.
pub fn continua(antes: Option<&Mensagem>, m: &Mensagem) -> bool {
    antes.is_some_and(|a| a.autor == m.autor && !a.sistema && !m.sistema && m.resposta.is_none() && m.quando - a.quando < 7 * 60_000 && local(a.quando).0 == local(m.quando).0)
}

pub fn agora_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// Diferença do relógio do Windows para o UTC, em minutos (Brasília: -180).
fn fuso() -> i64 {
    static F: OnceLock<i64> = OnceLock::new();
    *F.get_or_init(|| {
        use windows_sys::Win32::System::Time::{GetTimeZoneInformation, TIME_ZONE_INFORMATION};
        // SAFETY: estrutura simples, sem ponteiros; o Windows só escreve nela
        let mut z: TIME_ZONE_INFORMATION = unsafe { std::mem::zeroed() };
        let modo = unsafe { GetTimeZoneInformation(&mut z) };
        -(z.Bias as i64 + if modo == 2 { z.DaylightBias as i64 } else { 0 })
    })
}

/// Dia (contado desde 1970) no relógio deste PC, hora e minuto.
fn local(ms: i64) -> (i64, u32, u32) {
    let s = ms.div_euclid(1000) + fuso() * 60;
    (s.div_euclid(86_400), (s.rem_euclid(86_400) / 3600) as u32, (s.rem_euclid(3600) / 60) as u32)
}

/// Ano, mês e dia de um dia contado desde 1970.
fn data(dia: i64) -> (i64, u32, u32) {
    let z = dia + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// "hoje às 14:03", "ontem às 09:10" ou "03/12/2026 14:03", como no site.
pub fn quando(ms: i64, agora: i64) -> String {
    let (dia, h, m) = local(ms);
    match local(agora).0 - dia {
        0 => format!("hoje às {h:02}:{m:02}"),
        1 => format!("ontem às {h:02}:{m:02}"),
        _ => {
            let (a, me, d) = data(dia);
            format!("{d:02}/{me:02}/{a} {h:02}:{m:02}")
        }
    }
}

pub fn hora(ms: i64) -> String {
    let (_, h, m) = local(ms);
    format!("{h:02}:{m:02}")
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::json;

    pub fn msg(id: &str, de: &str, t: &str, quando: i64) -> Value {
        json!({ "id": id, "channel_id": "20", "author": { "id": de }, "content": t, "created_at": quando, "type": 0, "attachments": [], "reactions": [] })
    }

    fn so_texto(v: &[Pedaco]) -> Vec<&str> {
        v.iter().map(|p| p.texto.as_str()).collect()
    }

    #[test]
    fn markdown() {
        let nome = |k: char, id: &str| (k == '@' && id == "2").then(|| "Beto".to_string());
        let v = pedacos("oi **Beto**, *olha* `x*y` ~~isso~~ ||segredo|| <@2> <@9> <:gato:123> https://resenha.io/a. 2 * 3 * 4", nome);
        assert_eq!(so_texto(&v), ["oi ", "Beto", ", ", "olha", " ", "x*y", " ", "isso", " ", "segredo", " ", "@Beto", " ", "@alguém", " ", ":gato:", " ", "https://resenha.io/a", ". 2 * 3 * 4"]);
        assert!(v[1].negrito && v[3].italico && v[5].codigo && v[7].riscado && v[9].oculto && v[11].mencao && !v[15].mencao);
        assert_eq!((v[15].emoji.as_deref(), v[11].emoji.as_deref()), (Some("123"), None));
        assert_eq!(v[17].link.as_deref(), Some("https://resenha.io/a"));
        assert!(!v[18].italico, "multiplicação não é itálico");
        let b = pedacos("```rust\nfn x() {}\n``` fim", |_, _| None);
        assert_eq!((b[0].texto.as_str(), b[0].codigo, b[1].texto.as_str()), ("fn x() {}", true, " fim"));
        assert_eq!(so_texto(&pedacos("**sem fim e \\*escapado\\* @everyone", |_, _| None)), ["**sem fim e *escapado* ", "@everyone"]);
        assert!(pedacos("", |_, _| None).is_empty());
        assert_eq!(so_texto(&pedacos("é <b>ç</b> ``", |_, _| None)), ["é <b>ç</b> ``"], "texto com acento e sinais sem marca fica igual");
    }

    #[test]
    fn previa_sem_marcas() {
        let nome = |k: char, id: &str| (k == '@' && id == "2").then(|| "Beto".to_string());
        assert_eq!(previa("**negrito** e *itálico*\n<@2> ||um **segredo**|| `x`", nome), "negrito e itálico @Beto (spoiler) x");
        assert_eq!((emoji_da_reacao("<:gato:123>"), emoji_da_reacao("<a:pulo:9>"), emoji_da_reacao("👍")), (Some("123"), Some("9"), None));
        assert_eq!((rosto("👍").as_str(), rosto("<:gato:123>").as_str(), rosto("<a:pulo:9>").as_str()), ("👍", ":gato:", ":pulo:"));
    }

    #[test]
    fn marcas_na_caixa() {
        assert_eq!(marcando("oi @be"), Some("be"));
        assert_eq!((marcando("oi @"), marcando("oi"), marcando("e-mail a@b")), (Some(""), None, None));
        let esc = [("Ana".to_string(), "1".to_string()), ("Ana Paula".to_string(), "2".to_string())];
        assert_eq!(com_marcas("@Ana Paula e @Ana", &esc), "<@2> e <@1>");
        let (t, v) = sem_marcas("oi <@1> e <@99> <@x", |id| (id == "1").then(|| "Ana".to_string()));
        assert_eq!((t.as_str(), v), ("oi @Ana e <@99> <@x", vec![("Ana".to_string(), "1".to_string())]));
    }

    #[test]
    fn mensagens_em_ordem() {
        let mut c = Chat::default();
        assert!(!c.chegou(&msg("5", "2", "antes de abrir", 0)), "canal fechado: não guarda");
        c.carregou("20", &json!([msg("998", "2", "a", 0), msg("999", "3", "b", 0)]));
        let h = &c.canais["20"];
        assert!(h.carregado && h.comeco, "menos que um pedido: é o começo do canal");
        c.digitou("20", "2");
        assert_eq!(c.quem_digita("20"), ["2"]);
        assert!(c.chegou(&msg("1000", "2", "c", 0)) && c.quem_digita("20").is_empty(), "mandou: parou de digitar");
        assert!(!c.chegou(&msg("1000", "2", "c", 0)), "repetida (evento e resposta do envio)");
        let mut r = msg("1001", "3", "resposta", 0);
        r["reply"] = json!({ "id": "999", "content": "b", "author": { "id": "3" } });
        r["edited_at"] = json!(5);
        assert!(c.chegou(&r));
        assert_eq!(c.canais["20"].msgs.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["998", "999", "1000", "1001"]);
        assert!(c.canais["20"].msgs[3].editada && !c.canais["20"].msgs[2].editada);
        assert!(c.mudou(&msg("998", "2", "a editada", 0)) && c.canais["20"].msgs[0].texto == "a editada");
        assert!(c.apagou(&json!({ "id": "999", "channel_id": "20" })));
        assert!(c.canais["20"].msgs[2].resposta.as_ref().unwrap().apagada, "a resposta mostra que a original sumiu");
        assert!(!c.canais["20"].protegida());
        assert!(c.chegou(&msg("1002", "3", "e2ee:1:abc", 0)) && c.canais["20"].protegida() && c.canais["20"].msgs.last().unwrap().cifrada);
        assert_eq!(digitando(&["Ana".into(), "Beto".into()]).unwrap(), "Ana e Beto estão digitando…");
    }

    #[test]
    fn datas() {
        assert_eq!((data(0), data(19_723), data(20_000), data(-1)), ((1970, 1, 1), (2024, 1, 1), (2024, 10, 4), (1969, 12, 31)));
        let agora = agora_ms();
        assert!(quando(agora, agora).starts_with("hoje às "));
        assert!(quando(agora - 86_400_000, agora).starts_with("ontem às "));
        assert_eq!(quando(agora - 40 * 86_400_000, agora).len(), "03/12/2026 14:03".len());
        let m = |q: i64| mensagem(&msg("1", "2", "x", q)).unwrap();
        assert!(continua(Some(&m(agora - 60_000)), &m(agora)) && !continua(Some(&m(agora - 10 * 60_000)), &m(agora)) && !continua(None, &m(agora)));
    }
}
