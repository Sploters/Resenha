// Etapa 4: avisos do PC. Menção e mensagem direta viram notificação do Windows (clicar abre a conversa), tocam o som do
// site e fazem a barra de tarefas piscar; o número de não lidas aparece no ícone da bandeja e no da barra de tarefas.
// As regras são as do site (public/gateway.js e public/state.js), lidas dos ajustes da conta (/api/me/settings):
// servidor ou canal silenciado, "só menções", "nada", @everyone ignorado, modo foco, horário de silêncio, pessoa
// ignorada, prévia escondida e os sons. Status "Não perturbe": nada toca nem avisa, mas as não lidas continuam contando.
use std::sync::{Mutex, OnceLock};

use serde_json::Value;

use crate::dados::{Dados, Status};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Nivel {
    Tudo,
    Mencoes,
    Nada,
}

/// Como um canal avisa (public/state.js notifPolicy).
#[derive(Debug, PartialEq, Eq)]
pub struct Politica {
    pub nivel: Nivel,
    pub calado: bool,
    pub sem_todos: bool, // @everyone e @here não contam como menção
}

fn verdade(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64() != Some(0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// Silenciado: `true` até reativar; um número, até essa hora (ms).
fn calado(v: &Value, agora_ms: i64) -> bool {
    v.as_bool() == Some(true) || v.as_f64().is_some_and(|t| t > agora_ms as f64)
}

fn grupo_do_canal<'a>(d: &'a Dados, canal: &str) -> Option<(&'a crate::dados::Grupo, &'a crate::dados::Canal)> {
    d.servidores.iter().find_map(|g| g.canais.iter().find(|c| c.id == canal).map(|c| (g, c)))
}

static NADA: Value = Value::Null;

pub fn politica(d: &Dados, canal: &str, agora_ms: i64) -> Politica {
    let c = &d.ajustes["notifyCfg"];
    let (g, pai) = match grupo_do_canal(d, canal) {
        Some((g, ch)) => (&c[g.id.as_str()], ch.pai.clone()),
        None => (&NADA, None),
    };
    let nivel = match c["chLevel"][canal].as_str().or(g["level"].as_str()).unwrap_or("all") {
        "all" => Nivel::Tudo,
        "none" => Nivel::Nada,
        _ => Nivel::Mencoes,
    };
    let reativado = verdade(&c["chUnmute"][canal]) || pai.is_some_and(|p| verdade(&c["chUnmute"][p.as_str()]));
    Politica { nivel, calado: (calado(&g["muted"], agora_ms) && !reativado) || calado(&c["channels"][canal], agora_ms), sem_todos: verdade(&g["noEveryone"]) }
}

/// O que uma mensagem nova é para quem está neste PC.
#[derive(Debug, PartialEq, Eq)]
pub struct Classe {
    pub conta: bool,  // vira não lida
    pub mencao: bool, // conta como menção (número rosa) e avisa
    pub dm: bool,
    pub forum: bool, // comentário num post de fórum: só avisa se for menção
}

fn autor(m: &Value) -> &str {
    m["author"]["id"].as_str().or(m["author_id"].as_str()).unwrap_or("")
}

/// None: não conta nem avisa (a própria pessoa, bloqueada ou ignorada).
pub fn classe(d: &Dados, m: &Value, agora_ms: i64) -> Option<Classe> {
    let canal = m["channel_id"].as_str()?;
    let quem = autor(m);
    if quem == d.eu || d.relacoes.get(quem) == Some(&crate::dados::Relacao::Bloqueado) || verdade(&d.ajustes["ignored"][quem]) {
        return None;
    }
    let texto = m["content"].as_str().unwrap_or("");
    let meu = format!("<@{}>", d.eu);
    let chamou = m["mentions"].as_array().is_some_and(|l| l.iter().any(|x| x.as_str() == Some(d.eu.as_str()))) || texto.contains(&meu);
    if verdade(&m["forum_id"]) {
        return Some(Classe { conta: false, mencao: chamou, dm: false, forum: true });
    }
    let dm = d.conversas.contains_key(canal);
    let p = politica(d, canal, agora_ms);
    let meus_cargos = grupo_do_canal(d, canal).and_then(|(g, _)| g.membros.get(&d.eu)).map(|m| m.cargos.as_slice()).unwrap_or(&[]);
    let direto = texto.contains(&meu) || meus_cargos.iter().any(|r| texto.contains(&format!("<@&{r}>"))); // @cargo seu conta como direta
    let mencao = if dm { !p.calado && p.nivel != Nivel::Nada } else { chamou && (direto || !p.sem_todos) };
    let mencao = mencao && p.nivel != Nivel::Nada;
    Some(Classe { conta: dm || mencao || (!p.calado && p.nivel == Nivel::Tudo), mencao, dm, forum: false })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Toque {
    Mencao(f32),
    Mensagem(f32),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Aviso {
    pub titulo: String,
    pub corpo: String,
    pub servidor: Option<String>, // conversa direta: nenhum
    pub canal: String,
    pub notificar: bool, // notificação do Windows e a barra de tarefas piscando
    pub som: Option<Toque>,
}

pub struct Contexto {
    pub focado: bool, // a janela está na frente
    pub agora_ms: i64,
    pub minuto: u32, // do dia, na hora do PC
}

impl Contexto {
    pub fn agora(focado: bool) -> Contexto {
        let agora_ms = crate::chat::agora_ms();
        Contexto { focado, agora_ms, minuto: crate::chat::minuto_do_dia(agora_ms) }
    }
}

fn minutos(s: &Value) -> Option<u32> {
    let (h, m) = s.as_str()?.split_once(':')?;
    if !(1..=2).contains(&h.len()) || m.len() != 2 {
        return None;
    }
    Some(h.parse::<u32>().ok()?.min(23) * 60 + m.parse::<u32>().ok()?.min(59))
}

/// Horário de silêncio (public/quiet.js): de "from" a "to", também passando da meia-noite.
fn silencio(q: &Value, minuto: u32) -> bool {
    if q["on"].as_bool() != Some(true) {
        return false;
    }
    let (Some(a), Some(b)) = (minutos(&q["from"]), minutos(&q["to"])) else { return false };
    if a == b {
        return false;
    }
    if a < b { minuto >= a && minuto < b } else { minuto >= a || minuto < b }
}

/// Nada toca nem avisa agora (public/state.js alertAllowed).
fn quieto(d: &Dados, dm: bool, cx: &Contexto) -> bool {
    let a = &d.ajustes;
    if d.pessoas.get(&d.eu).is_some_and(|p| p.status == Status::Ocupado) {
        return true;
    }
    let s = silencio(&a["quiet"], cx.minuto);
    if dm { a["quiet"]["dms"].as_bool() == Some(false) && s } else { calado(&a["focusUntil"], cx.agora_ms) || s }
}

/// Volume do som (0 a 1), se ele está ligado (public/sounds.js playSound).
fn som(a: &Value, nome: &str) -> Option<f32> {
    if verdade(&a["soundsMuted"]) || a["notifSound"].as_bool() == Some(false) {
        return None;
    }
    let cfg = &a["soundCfg"][nome];
    if !cfg["on"].as_bool().unwrap_or(nome != "message") {
        return None;
    }
    let pct = |v: &Value, padrao: f64| v.as_f64().unwrap_or(padrao).clamp(0.0, 100.0) / 100.0;
    let v = pct(&a["soundVolume"], 80.0) * pct(&a["notifVolume"], 100.0) * pct(&cfg["vol"], 100.0);
    (v > 0.0).then_some(v as f32)
}

fn nome_de(d: &Dados, quem: &str, m: &Value, servidor: Option<&crate::dados::Grupo>) -> String {
    if let Some(a) = servidor.and_then(|g| g.membros.get(quem)).and_then(|x| x.apelido.clone()) {
        return a;
    }
    if let Some(p) = d.pessoas.get(quem).filter(|p| !p.nome.is_empty()) {
        return p.nome.clone();
    }
    m["author"]["display_name"].as_str().or(m["author"]["username"].as_str()).unwrap_or("Alguém").to_string()
}

/// Texto da mensagem para a notificação: menções com nome, emoji do servidor como :nome:.
pub fn texto(d: &Dados, t: &str, servidor: Option<&crate::dados::Grupo>) -> String {
    let mut s = String::new();
    let mut resto = t;
    while let Some(i) = resto.find('<') {
        s.push_str(&resto[..i]);
        let depois = &resto[i..];
        let Some(f) = depois.find('>') else {
            s.push_str(depois);
            resto = "";
            break;
        };
        let dentro = &depois[1..f];
        let trocado = if let Some(id) = dentro.strip_prefix("@&") {
            servidor.and_then(|g| g.cargos.iter().find(|c| c.id == id)).map(|c| format!("@{}", c.nome))
        } else if let Some(id) = dentro.strip_prefix('@') {
            Some(format!("@{}", nome_de(d, id, &Value::Null, servidor)))
        } else if let Some(id) = dentro.strip_prefix('#') {
            grupo_do_canal(d, id).map(|(_, c)| format!("#{}", c.nome))
        } else {
            let partes: Vec<&str> = dentro.trim_start_matches('a').split(':').collect();
            (partes.len() == 3 && partes[0].is_empty() && !partes[1].is_empty()).then(|| format!(":{}:", partes[1]))
        };
        match trocado {
            Some(x) => s.push_str(&x),
            None => s.push_str(&depois[..=f]),
        }
        resto = &depois[f + 1..];
    }
    s.push_str(resto);
    let s = s.trim();
    if s.chars().count() > 200 { format!("{}…", s.chars().take(199).collect::<String>()) } else { s.to_string() }
}

/// Mensagem nova: o que este PC faz (nada, só som, ou notificação com som). Canal na tela com a janela na frente: nada.
pub fn decidir(d: &Dados, m: &Value, cx: &Contexto) -> Option<Aviso> {
    let canal = m["channel_id"].as_str()?;
    if cx.focado && d.aberto.as_deref() == Some(canal) {
        return None;
    }
    let c = classe(d, m, cx.agora_ms)?;
    if quieto(d, c.dm, cx) {
        return None;
    }
    let g = grupo_do_canal(d, canal);
    let servidor = g.map(|(g, _)| g);
    if !c.mencao {
        // mensagem comum num canal de servidor: só o som "Mensagem em outro canal" (desligado por padrão)
        let v = (c.conta && !c.dm && !c.forum).then(|| som(&d.ajustes, "message")).flatten()?;
        return Some(Aviso { titulo: String::new(), corpo: String::new(), servidor: servidor.map(|g| g.id.clone()), canal: canal.into(), notificar: false, som: Some(Toque::Mensagem(v)) });
    }
    let quem = nome_de(d, autor(m), m, servidor);
    let titulo = match (c.forum, g) {
        (true, _) => format!("{quem} (comentário em um post)"),
        (false, Some((_, ch))) if !c.dm => format!("{quem} (#{})", ch.nome),
        _ => quem,
    };
    let corpo = if d.ajustes["notifPreview"].as_bool() == Some(false) {
        "Nova mensagem".to_string()
    } else {
        Some(texto(d, m["content"].as_str().unwrap_or(""), servidor)).filter(|t| !t.is_empty()).unwrap_or_else(|| "Anexo".into())
    };
    let servidor = if c.forum { m["guild_id"].as_str().map(str::to_string) } else { servidor.map(|g| g.id.clone()) };
    Some(Aviso { titulo, corpo, servidor, canal: canal.into(), notificar: true, som: som(&d.ajustes, "mention").map(Toque::Mencao) })
}

/// O número do ícone: menções nos servidores e mensagens não lidas nas conversas diretas.
pub fn total(d: &Dados) -> u32 {
    d.nao_lidas.iter().map(|(c, u)| if d.conversas.contains_key(c) { u.quantas } else { u.mencoes }).sum()
}

// ---- som ----

/// O som do site (public/sounds.js SYN), em WAV: notas (Hz, início, duração, ganho), com o mesmo envelope.
fn wav(notas: &[(f32, f32, f32, f32)], volume: f32) -> Vec<u8> {
    const TAXA: u32 = 44_100;
    let fim = notas.iter().map(|n| n.1 + n.2).fold(0.0, f32::max) + 0.05;
    let n = (fim * TAXA as f32) as usize;
    let mut pcm = vec![0f32; n];
    for &(hz, ini, dur, ganho) in notas {
        let (a, b) = ((ini * TAXA as f32) as usize, ((ini + dur) * TAXA as f32) as usize);
        for (i, s) in pcm.iter_mut().enumerate().take(b.min(n)).skip(a) {
            let t = (i - a) as f32 / TAXA as f32;
            let env = if t < 0.012 { 0.0001 * (ganho / 0.0001).powf(t / 0.012) } else { ganho * (0.0001 / ganho).powf((t - 0.012) / (dur - 0.012).max(0.001)) };
            *s += (2.0 * std::f32::consts::PI * hz * t).sin() * env;
        }
    }
    let dados: Vec<u8> = pcm.iter().flat_map(|s| (((s * volume * 0.35).clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()).collect();
    let mut w = Vec::with_capacity(44 + dados.len());
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + dados.len() as u32).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes()); // PCM
    w.extend_from_slice(&1u16.to_le_bytes()); // mono
    w.extend_from_slice(&TAXA.to_le_bytes());
    w.extend_from_slice(&(TAXA * 2).to_le_bytes());
    w.extend_from_slice(&2u16.to_le_bytes());
    w.extend_from_slice(&16u16.to_le_bytes());
    w.extend_from_slice(b"data");
    w.extend_from_slice(&(dados.len() as u32).to_le_bytes());
    w.extend_from_slice(&dados);
    w
}

fn onda(t: Toque) -> Vec<u8> {
    match t {
        Toque::Mencao(v) => wav(&[(988.0, 0.0, 0.1, 1.0), (1319.0, 0.1, 0.2, 1.0)], v),
        Toque::Mensagem(v) => wav(&[(880.0, 0.0, 0.09, 0.6)], v),
    }
}

static TOCANDO: Mutex<Vec<u8>> = Mutex::new(Vec::new());

/// Toca no alto-falante padrão do Windows, sem esperar.
pub fn tocar(t: Toque) {
    if cfg!(test) {
        return;
    }
    use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT};
    let mut b = TOCANDO.lock().unwrap_or_else(|e| e.into_inner());
    // SAFETY: para o som de antes (que lia o buffer) antes de trocar; o novo fica guardado até o próximo
    unsafe {
        PlaySoundW(std::ptr::null(), std::ptr::null_mut(), 0);
    }
    *b = onda(t);
    unsafe {
        PlaySoundW(b.as_ptr().cast(), std::ptr::null_mut(), SND_MEMORY | SND_ASYNC | SND_NODEFAULT);
    }
}

// ---- notificação do Windows ----

/// Registra o app para as notificações (nome e ícone que o Windows mostra), uma vez por abertura.
fn registrar() -> bool {
    static FEITO: OnceLock<bool> = OnceLock::new();
    *FEITO.get_or_init(|| {
        let icone = crate::ident::data_dir().join("icone-aviso.png");
        let _ = std::fs::create_dir_all(crate::ident::data_dir());
        let _ = std::fs::write(&icone, crate::ui::ICON_PNG);
        let r = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).create_subkey(format!("Software\\Classes\\AppUserModelId\\{}", crate::ident::APP_ID)).and_then(|(k, _)| {
            k.set_value("DisplayName", &crate::ident::NAME.to_string())?;
            k.set_value("IconUri", &icone.to_string_lossy().to_string())
        });
        if let Err(e) = &r {
            crate::log::line(&format!("avisos: registro: {e}"));
        }
        r.is_ok()
    })
}

/// Apaga o registro das notificações (desinstalar).
pub fn esquecer() {
    let _ = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).delete_subkey_all(format!("Software\\Classes\\AppUserModelId\\{}", crate::ident::APP_ID));
}

/// Mostra a notificação; `clicou` roda quando a pessoa clica nela.
pub fn notificar(a: &Aviso, clicou: impl Fn() + Send + 'static) {
    if cfg!(test) || !registrar() {
        return;
    }
    let r = tauri_winrt_notification::Toast::new(crate::ident::APP_ID)
        .title(&a.titulo)
        .text1(&a.corpo)
        .sound(None) // o som é o do app (tocar), como no site
        .on_activated(move |_| {
            clicou();
            Ok(())
        })
        .show();
    if let Err(e) = r {
        crate::log::line(&format!("avisos: notificação: {e:?}"));
    }
}

// ---- número no ícone ----

const FONTE: [[u8; 5]; 11] = [
    [7, 5, 5, 5, 7],
    [2, 6, 2, 2, 7],
    [7, 1, 7, 4, 7],
    [7, 1, 7, 1, 7],
    [5, 5, 7, 1, 1],
    [7, 4, 7, 1, 7],
    [7, 4, 7, 5, 7],
    [7, 1, 1, 1, 1],
    [7, 5, 7, 5, 7],
    [7, 5, 7, 1, 7],
    [0, 2, 7, 2, 0], // +
];

pub const VERMELHO: [u8; 3] = [0xed, 0x42, 0x45];

/// Bolinha vermelha com o número (até "9+") desenhada sobre uma imagem RGBA quadrada, no canto de baixo à direita.
pub fn selo(px: &mut [u8], lado: usize, n: u32, raio: f32) {
    let (cx, cy) = (lado as f32 - raio, lado as f32 - raio);
    for y in 0..lado {
        for x in 0..lado {
            let dist = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
            let a = (raio + 0.5 - dist).clamp(0.0, 1.0);
            if a > 0.0 {
                let p = &mut px[(y * lado + x) * 4..][..4];
                for (i, c) in VERMELHO.iter().enumerate() {
                    p[i] = (f32::from(*c) * a + f32::from(p[i]) * (1.0 - a)) as u8;
                }
                p[3] = p[3].max((a * 255.0) as u8);
            }
        }
    }
    let letras: Vec<usize> = if n > 9 { vec![9, 10] } else { vec![n as usize] };
    let esc = ((raio * 2.0 * 0.65) / 5.0).floor().max(1.0) as usize; // altura do número: uns dois terços da bolinha
    let largura = letras.len() * 3 * esc + (letras.len() - 1) * esc;
    let (x0, y0) = ((cx - largura as f32 / 2.0).round() as isize, (cy - (5 * esc) as f32 / 2.0).round() as isize);
    for (k, l) in letras.iter().enumerate() {
        for (linha, bits) in FONTE[*l].iter().enumerate() {
            for col in 0..3 {
                if bits & (4 >> col) == 0 {
                    continue;
                }
                for dy in 0..esc {
                    for dx in 0..esc {
                        let x = x0 + (k * 4 * esc + col * esc + dx) as isize;
                        let y = y0 + (linha * esc + dy) as isize;
                        if (0..lado as isize).contains(&x) && (0..lado as isize).contains(&y) {
                            px[(y as usize * lado + x as usize) * 4..][..4].copy_from_slice(&[255, 255, 255, 255]);
                        }
                    }
                }
            }
        }
    }
}

/// Ícone do Windows (HICON) a partir de RGBA quadrado.
fn icone(rgba: &[u8], lado: usize) -> windows_sys::Win32::UI::WindowsAndMessaging::HICON {
    use windows_sys::Win32::UI::WindowsAndMessaging::CreateIconFromResourceEx;
    let mascara = lado.div_ceil(32) * 4 * lado;
    let mut b = Vec::with_capacity(40 + lado * lado * 4 + mascara);
    for v in [40u32, lado as u32, 2 * lado as u32] {
        b.extend_from_slice(&v.to_le_bytes());
    }
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&32u16.to_le_bytes());
    b.extend_from_slice(&0u32.to_le_bytes());
    b.extend_from_slice(&((lado * lado * 4) as u32).to_le_bytes());
    b.extend_from_slice(&[0; 16]);
    for y in (0..lado).rev() {
        for x in 0..lado {
            let p = &rgba[(y * lado + x) * 4..][..4];
            b.extend_from_slice(&[p[2], p[1], p[0], p[3]]);
        }
    }
    b.resize(b.len() + mascara, 0);
    // SAFETY: o buffer tem o tamanho informado e só é lido durante a chamada
    unsafe { CreateIconFromResourceEx(b.as_ptr(), b.len() as u32, 1, 0x0003_0000, lado as i32, lado as i32, 0) }
}

/// O número no botão do app na barra de tarefas (ITaskbarList3::SetOverlayIcon).
pub struct Barra {
    lista: Option<windows::Win32::UI::Shell::ITaskbarList3>,
    janela: isize,
    pub mostrado: Option<u32>,
}

impl Barra {
    pub fn nova(janela: Option<isize>) -> Barra {
        use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx};
        use windows::Win32::UI::Shell::{ITaskbarList3, TaskbarList};
        let lista = janela.filter(|_| !cfg!(test)).and_then(|_| {
            // SAFETY: COM nesta linha (a da janela); já iniciado, só devolve S_FALSE
            unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let l: ITaskbarList3 = CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER).ok()?;
                l.HrInit().ok()?;
                Some(l)
            }
        });
        Barra { lista, janela: janela.unwrap_or(0), mostrado: None }
    }

    pub fn numero(&mut self, n: u32) {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::HICON;
        let Some(l) = &self.lista else { return };
        let hwnd = HWND(self.janela as *mut core::ffi::c_void);
        let r = if n == 0 {
            // SAFETY: tira o número; a janela é a do app
            unsafe { l.SetOverlayIcon(hwnd, HICON::default(), windows::core::PCWSTR::null()) }
        } else {
            let mut px = vec![0u8; 16 * 16 * 4];
            selo(&mut px, 16, n, 8.0);
            let h = icone(&px, 16);
            let texto = windows::core::HSTRING::from(if n == 1 { "1 mensagem não lida".to_string() } else { format!("{n} mensagens não lidas") });
            // SAFETY: a barra copia o ícone; depois ele é apagado
            unsafe {
                let r = l.SetOverlayIcon(hwnd, HICON(h), &texto);
                windows_sys::Win32::UI::WindowsAndMessaging::DestroyIcon(h);
                r
            }
        };
        // a barra ainda não criou o botão (janela acabou de aparecer): tenta de novo na próxima mudança
        self.mostrado = r.is_ok().then_some(n);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dados::{Canal, Conversa, Grupo, Membro, NaoLidas, Pessoa};
    use serde_json::json;
    use std::collections::HashMap;

    fn dados() -> Dados {
        let mut d = Dados { eu: "1".into(), ..Dados::default() };
        for (id, nome) in [("1", "Ana"), ("2", "Beto"), ("3", "Caio")] {
            d.pessoas.insert(id.into(), Pessoa { id: id.into(), nome: nome.into(), status: Status::Online, ..Pessoa::default() });
        }
        let canal = |id: &str, nome: &str| Canal { id: id.into(), nome: nome.into(), pai: Some("19".into()), ..Canal::default() };
        d.servidores.push(Grupo {
            id: "10".into(),
            nome: "Turma".into(),
            canais: vec![canal("20", "geral"), canal("22", "memes")],
            membros: HashMap::from([("1".to_string(), Membro { apelido: None, cargos: vec!["9".into()] }), ("2".to_string(), Membro { apelido: Some("Betinho".into()), cargos: vec![] })]),
            cargos: vec![crate::dados::Cargo { id: "9".into(), nome: "mods".into(), ..Default::default() }],
            ..Grupo::default()
        });
        d.conversas.insert("30".into(), Conversa { id: "30".into(), pessoas: vec!["3".into()] });
        d
    }

    fn msg(canal: &str, de: &str, t: &str) -> Value {
        json!({ "id": "1000", "channel_id": canal, "author": { "id": de, "display_name": "?" }, "content": t, "mentions": [] })
    }

    fn cx() -> Contexto {
        Contexto { focado: false, agora_ms: 1_000_000, minuto: 12 * 60 }
    }

    #[test]
    fn mensagem_direta_e_mencao_avisam() {
        let d = dados();
        let a = decidir(&d, &msg("30", "3", "bora jogar?"), &cx()).unwrap();
        assert_eq!((a.titulo.as_str(), a.corpo.as_str(), a.servidor, a.notificar), ("Caio", "bora jogar?", None, true));
        assert!(matches!(a.som, Some(Toque::Mencao(v)) if (v - 0.8).abs() < 1e-6), "som de menção no volume padrão: {:?}", a.som);
        let a = decidir(&d, &msg("20", "2", "<@1> viu o <#22>? <:kek:55>"), &cx()).unwrap();
        assert_eq!((a.titulo.as_str(), a.corpo.as_str(), a.servidor.as_deref()), ("Betinho (#geral)", "@Ana viu o #memes? :kek:", Some("10")));
        let cargo = json!({ "channel_id": "20", "author": { "id": "2" }, "content": "oi <@&9>", "mentions": ["1"] });
        assert!(decidir(&d, &cargo, &cx()).is_some_and(|a| a.notificar && a.corpo == "oi @mods"), "@cargo meu");
        assert_eq!(decidir(&d, &msg("20", "2", "oi gente"), &cx()), None, "mensagem comum: o som dela vem desligado");
        assert_eq!(decidir(&d, &msg("30", "1", "minha"), &cx()), None);
        assert_eq!(decidir(&d, &json!({ "channel_id": "30", "author": { "id": "3" }, "content": "" }), &cx()).map(|a| a.corpo), Some("Anexo".into()));
        let mut aberto = dados();
        aberto.aberto = Some("30".into());
        assert_eq!(decidir(&aberto, &msg("30", "3", "oi"), &Contexto { focado: true, ..cx() }), None, "conversa na tela, janela na frente");
        assert!(decidir(&aberto, &msg("30", "3", "oi"), &cx()).is_some(), "conversa aberta, mas a janela está atrás");
    }

    #[test]
    fn regras_da_conta() {
        let mut d = dados();
        let dm = msg("30", "3", "oi");
        let mencao = msg("20", "2", "<@1> oi");
        let todos = json!({ "channel_id": "20", "author": { "id": "2" }, "content": "@everyone oi", "mentions": ["1"] });
        d.pessoas.get_mut("1").unwrap().status = Status::Ocupado;
        assert_eq!((decidir(&d, &dm, &cx()), decidir(&d, &mencao, &cx())), (None, None), "Não perturbe");
        assert_eq!(classe(&d, &dm, 0).map(|c| c.conta), Some(true), "Não perturbe: continua contando");
        d.pessoas.get_mut("1").unwrap().status = Status::Online;

        d.ajustes = json!({ "focusUntil": true });
        assert!(decidir(&d, &dm, &cx()).is_some() && decidir(&d, &mencao, &cx()).is_none(), "modo foco: só conversa direta");
        d.ajustes = json!({ "quiet": { "on": true, "from": "23:00", "to": "08:00", "dms": true } });
        assert!(decidir(&d, &mencao, &cx()).is_some(), "fora do horário de silêncio");
        let noite = Contexto { minuto: 2 * 60, ..cx() };
        assert!(decidir(&d, &dm, &noite).is_some() && decidir(&d, &mencao, &noite).is_none(), "de madrugada: servidores calados");
        d.ajustes["quiet"]["dms"] = json!(false);
        assert!(decidir(&d, &dm, &noite).is_none(), "e conversas diretas também, se a pessoa escolheu");

        d.ajustes = json!({ "notifyCfg": { "10": { "muted": true, "noEveryone": true } } });
        assert!(decidir(&d, &mencao, &cx()).is_some(), "servidor silenciado: menção direta ainda avisa");
        assert_eq!(decidir(&d, &todos, &cx()), None, "@everyone ignorado");
        assert_eq!(classe(&d, &msg("20", "2", "oi"), 0).map(|c| c.conta), Some(false), "silenciado: comum nem conta");
        d.ajustes["notifyCfg"]["chUnmute"] = json!({ "19": true });
        assert_eq!(politica(&d, "20", 0).calado, false, "categoria reativada");
        d.ajustes = json!({ "notifyCfg": { "channels": { "30": 500 }, "chLevel": { "20": "none" } } });
        assert!(decidir(&d, &dm, &cx()).is_some(), "silêncio da conversa já passou");
        assert_eq!(decidir(&d, &mencao, &cx()), None, "canal em Nada");
        d.ajustes = json!({ "notifyCfg": { "channels": { "30": 5_000_000 } } });
        assert_eq!(decidir(&d, &dm, &cx()), None, "conversa silenciada por mais um tempo");

        d.ajustes = json!({ "notifPreview": false, "soundCfg": { "message": { "on": true, "vol": 50 } }, "soundVolume": 100, "ignored": { "3": true } });
        assert_eq!(decidir(&d, &mencao, &cx()).map(|a| a.corpo), Some("Nova mensagem".into()));
        assert_eq!(decidir(&d, &msg("20", "2", "oi"), &cx()).map(|a| (a.notificar, a.som)), Some((false, Some(Toque::Mensagem(0.5)))));
        assert_eq!(decidir(&d, &dm, &cx()), None, "pessoa ignorada");
        d.ajustes = json!({ "soundsMuted": true });
        assert_eq!(decidir(&d, &mencao, &cx()).map(|a| a.som), Some(None), "sons desligados: só a notificação");
    }

    #[test]
    fn numero_no_icone() {
        let mut d = dados();
        d.nao_lidas.insert("20".into(), NaoLidas { quantas: 7, mencoes: 2, ultima: String::new() });
        d.nao_lidas.insert("30".into(), NaoLidas { quantas: 3, mencoes: 0, ultima: String::new() });
        assert_eq!(total(&d), 5, "menções nos servidores e tudo das conversas diretas");
        let mut px = vec![0u8; 16 * 16 * 4];
        selo(&mut px, 16, 3, 8.0);
        let em = |x: usize, y: usize| px[(y * 16 + x) * 4..][..4].to_vec();
        assert_eq!(em(1, 8)[..3], VERMELHO, "a bolinha");
        assert_eq!(em(0, 0)[3], 0, "fora dela, transparente");
        assert!((0..16 * 16).any(|i| px[i * 4..][..4] == [255, 255, 255, 255]), "o número em branco");
        let mut px = vec![0u8; 32 * 32 * 4];
        selo(&mut px, 32, 12, 9.0);
        assert!((0..32 * 32).any(|i| px[i * 4..][..4] == [255, 255, 255, 255]));
        let w = onda(Toque::Mencao(1.0));
        assert_eq!((&w[..4], &w[8..12]), (&b"RIFF"[..], &b"WAVE"[..]));
        assert!(w.len() > 44 + 2 * 44_100 / 4, "0,3 s de som");
    }
}
