//! Áudio da transmissão como o Discord faz no Windows: em vez do "loopback" do PC inteiro (que pega música, navegador,
//! a voz dos amigos na call...), captura só o áudio de UM programa (o jogo) com o loopback por processo do WASAPI
//! (Windows 10 2004 / build 19041 ou mais novo). Também lista as janelas, inclusive as minimizadas (jogo em tela cheia
//! some da lista do Chromium depois do alt+tab).
//!
//! Modos:
//!   --probe     {"ok":bool,"build":n}  (o loopback por processo existe neste Windows?)
//!   --fse [s]   uma linha JSON por segundo, por `s` segundos: {"t","state","code","fg":{hwnd,pid,title,exe,fullscreen}}
//!               (SHQueryUserNotificationState e a janela da frente; kit de testes de tela cheia exclusiva)
//!   --windows   [{"hwnd","pid","title","exe","minimized","fullscreen","nearFull","mon":[l,t,r,b],"anc":[pid...]}...] (uma linha JSON;
//!               mon = monitor da janela em pixels reais e anc = pai, avô... do processo, para o áudio "só desta tela")
//!   --front <hwnd> [ms]  vigia a janela da frente a cada `ms` (padrão 1000): uma linha JSON quando muda,
//!               {"covered":bool,"pid"?,"exe"?}. covered = outra janela (de outro programa) está em primeiro plano cobrindo
//!               o monitor inteiro onde está a janela `hwnd` (jogo em tela cheia ou sem bordas por cima da Resenha).
//!               Encerra quando a entrada padrão fecha ou recebe "stop".
//!   --icon <exe> {"png": base64, "w", "h"} — ícone grande do programa (256 px quando existe, senão 48), sem a margem vazia
//!   --capture   lê a configuração (JSON, 1 linha) da entrada padrão: {"pid":n,"mode":"include"|"exclude"}
//!               include = só esse processo e os filhos dele (o jogo); exclude = tudo menos ele e os filhos (a Resenha).
//!               Saída padrão: PCM float32 little-endian, 48 kHz, estéreo, intercalado (binário, sem cabeçalho).
//!               Erro padrão: eventos JSON por linha: {"t":"started"} | {"t":"error","error":"..."}.
//!               Encerra quando a entrada padrão fecha ou recebe "stop".
//!   --serve     fica aberto respondendo pedidos e avisando mudanças (lista de janelas, janela da frente, aviso do clipe):
//!               ver src/serve.rs. É o que o app usa; os modos acima ficam para o caso de o --serve falhar.
//! Fora do Windows (testes): --capture gera um tom de 440 Hz, --windows devolve uma lista fixa (ou o JSON do arquivo em
//! LC_WINDOWS_TEST) e --front lê o estado do arquivo em LC_FRONT_TEST ("1" = coberta).

use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

mod events;
mod serve;
mod toast;
mod overlay;

pub const RATE: u32 = 48000;
pub const CH: u16 = 2;

fn emit_err(v: serde_json::Value) { let mut e = std::io::stderr().lock(); let _ = writeln!(e, "{v}"); let _ = e.flush(); }

/// fecha quando a entrada padrão acaba (o app fechou) ou chega "stop"
fn watch_stdin(stop: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        let stdin = std::io::stdin();
        for line in stdin.lock().lines() { match line { Ok(l) if l.trim() == "stop" => break, Ok(_) => {}, Err(_) => break } }
        stop.store(true, Ordering::SeqCst);
    });
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let has = |f: &str| args.iter().any(|a| a == f);
    if has("--serve") { serve::run(); return; }
    #[cfg(not(windows))]
    if let Some(i) = args.iter().position(|a| a == "--toast-preview") {
        let s = args.get(i + 2).and_then(|v| v.parse().ok()).unwrap_or(2.0);
        if let Err(e) = toast::preview(args.get(i + 1).map(|s| s.as_str()).unwrap_or("toast.png"), s) { eprintln!("{e}"); std::process::exit(1); }
        return;
    }
    #[cfg(not(windows))]
    if let Some(i) = args.iter().position(|a| a == "--overlay-preview") {
        let s = args.get(i + 2).and_then(|v| v.parse().ok()).unwrap_or(2.0);
        if let Err(e) = overlay::preview(args.get(i + 1).map(|s| s.as_str()).unwrap_or("overlay.png"), s) { eprintln!("{e}"); std::process::exit(1); }
        return;
    }
    if has("--probe") { println!("{}", sys::probe()); return; }
    // kit de testes do Windows (native/pacote-captura): o que o Windows diz sobre tela cheia exclusiva, 1 linha por segundo
    if let Some(i) = args.iter().position(|a| a == "--fse") {
        sys::dpi_aware();
        let secs: u64 = args.get(i + 1).and_then(|s| s.parse().ok()).unwrap_or(1).max(1);
        let t0 = std::time::Instant::now();
        for k in 0..secs {
            let mut v = sys::fse();
            // título e programa da janela da frente: só nesta saída de teste (o app não precisa deles)
            if let Some(h) = v["fg"]["hwnd"].as_i64() { if let Some(w) = sys::windows().as_array().and_then(|a| a.iter().find(|w| w["hwnd"].as_i64() == Some(h)).cloned()) { v["fg"]["title"] = w["title"].clone(); v["fg"]["exe"] = w["exe"].clone(); v["fg"]["fullscreen"] = w["fullscreen"].clone(); } }
            v["t"] = serde_json::json!(t0.elapsed().as_secs());
            println!("{v}");
            if k + 1 < secs { std::thread::sleep(std::time::Duration::from_secs(1)); }
        }
        return;
    }
    if has("--windows") { sys::dpi_aware(); println!("{}", sys::windows()); return; } // pixels reais, como no --serve
    if let Some(i) = args.iter().position(|a| a == "--front") {
        let hwnd: isize = args.get(i + 1).and_then(|s| s.parse().ok()).unwrap_or(0);
        let ms: u64 = args.get(i + 2).and_then(|s| s.parse().ok()).unwrap_or(1000).clamp(200, 10_000);
        let stop = Arc::new(AtomicBool::new(false));
        watch_stdin(stop.clone());
        sys::dpi_aware();
        let mut last = String::new();
        while !stop.load(Ordering::SeqCst) {
            let v = sys::front(hwnd).to_string();
            if v != last {
                let mut o = std::io::stdout().lock();
                if writeln!(o, "{v}").and_then(|_| o.flush()).is_err() { break; }
                last = v;
            }
            // dorme em passos curtos para sair logo quando a entrada fecha
            let mut left = ms; while left > 0 && !stop.load(Ordering::SeqCst) { let d = left.min(100); std::thread::sleep(std::time::Duration::from_millis(d)); left -= d; }
        }
        return;
    }
    if let Some(i) = args.iter().position(|a| a == "--icon") {
        let out = match args.get(i + 1).map(|p| sys::icon_rgba(p)) {
            Some(Ok((w, h, px))) => serde_json::json!({ "png": png_b64(w, h, &px), "w": w, "h": h }),
            Some(Err(e)) => serde_json::json!({ "error": e }),
            None => serde_json::json!({ "error": "faltou o caminho do programa" }),
        };
        println!("{out}"); return;
    }
    if has("--capture") {
        let mut line = String::new();
        if std::io::stdin().lock().read_line(&mut line).is_err() { emit_err(serde_json::json!({ "t": "error", "error": "sem configuração" })); std::process::exit(2); }
        let cfg: serde_json::Value = serde_json::from_str(line.trim()).unwrap_or(serde_json::Value::Null);
        let pid = cfg["pid"].as_u64().unwrap_or(0) as u32;
        let include = cfg["mode"].as_str() != Some("exclude");
        if pid == 0 { emit_err(serde_json::json!({ "t": "error", "error": "processo inválido" })); std::process::exit(2); }
        let stop = Arc::new(AtomicBool::new(false));
        watch_stdin(stop.clone());
        if let Err(e) = sys::capture(pid, include, stop) { emit_err(serde_json::json!({ "t": "error", "error": e })); std::process::exit(1); }
        return;
    }
    eprintln!("uso: lc-audio --serve | --probe | --windows | --front <hwnd> | --capture  (ver o cabeçalho de src/main.rs)");
    std::process::exit(2);
}

// ---------- ícone: recorte + PNG (comum aos dois sistemas) ----------
/// recorta a área com conteúdo (alfa > 0) num quadrado — ícones antigos vêm pequenos no canto de uma tela de 256 px
pub fn crop_square(w: u32, h: u32, px: &[u8]) -> (u32, u32, Vec<u8>) {
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0u32, 0u32);
    for y in 0..h { for x in 0..w { if px[((y * w + x) * 4 + 3) as usize] > 8 { x0 = x0.min(x); y0 = y0.min(y); x1 = x1.max(x); y1 = y1.max(y); } } }
    if x1 < x0 { return (w, h, px.to_vec()); }
    let side = (x1 - x0 + 1).max(y1 - y0 + 1);
    let (cx, cy) = ((x0 + x1 + 1) / 2, (y0 + y1 + 1) / 2);
    let (sx, sy) = (cx as i64 - side as i64 / 2, cy as i64 - side as i64 / 2);
    let mut out = vec![0u8; (side * side * 4) as usize];
    for y in 0..side { for x in 0..side {
        let (ox, oy) = (sx + x as i64, sy + y as i64);
        if ox < 0 || oy < 0 || ox >= w as i64 || oy >= h as i64 { continue; }
        let s = ((oy as u32 * w + ox as u32) * 4) as usize; let d = ((y * side + x) * 4) as usize;
        out[d..d + 4].copy_from_slice(&px[s..s + 4]);
    } }
    (side, side, out)
}
pub fn png_b64(w: u32, h: u32, rgba: &[u8]) -> String {
    use base64::Engine;
    let mut buf = Vec::new();
    { let mut e = png::Encoder::new(&mut buf, w, h); e.set_color(png::ColorType::Rgba); e.set_depth(png::BitDepth::Eight);
      if let Ok(mut wr) = e.write_header() { let _ = wr.write_image_data(rgba); } }
    base64::engine::general_purpose::STANDARD.encode(buf)
}

#[cfg(not(windows))]
mod sys {
    use super::*;
    pub fn probe() -> serde_json::Value { serde_json::json!({ "ok": false, "build": 0, "error": "só no Windows" }) }
    /// ícone de teste: círculo vermelho de 40 px numa tela de 64 (o recorte deixa só o círculo)
    pub fn icon_rgba(_path: &str) -> Result<(u32, u32, Vec<u8>), String> {
        let n = 64u32; let mut px = vec![0u8; (n * n * 4) as usize];
        for y in 0..n { for x in 0..n { let d = ((x as f32 - 32.0).powi(2) + (y as f32 - 32.0).powi(2)).sqrt(); if d < 20.0 { let i = ((y * n + x) * 4) as usize; px[i..i + 4].copy_from_slice(&[230, 60, 60, 255]); } } }
        Ok(crop_square(n, n, &px))
    }
    pub fn windows() -> serde_json::Value {
        if let Some(t) = std::env::var_os("LC_WINDOWS_TEST").and_then(|p| std::fs::read_to_string(p).ok()) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&t) { return v; }
        }
        serde_json::json!([{ "hwnd": 1234, "pid": 42, "title": "Jogo de Teste", "exe": "C:\\Games\\Teste\\teste.exe", "minimized": true, "fullscreen": true, "nearFull": false, "mon": [0, 0, 1920, 1080], "anc": [] }])
    }
    pub fn dpi_aware() {}
    /// teste: o conteúdo de LC_FSE_TEST (JSON) ou "nada em tela cheia"
    pub fn fse() -> serde_json::Value {
        std::env::var_os("LC_FSE_TEST").and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_else(|| serde_json::json!({ "state": "normal", "code": 5, "fg": null }))
    }
    pub fn front(_hwnd: isize) -> serde_json::Value {
        let on = std::env::var_os("LC_FRONT_TEST").and_then(|p| std::fs::read_to_string(p).ok()).map(|t| t.trim() == "1").unwrap_or(false);
        if on { serde_json::json!({ "covered": true, "pid": 42, "exe": "C:\\Games\\Teste\\teste.exe" }) } else { serde_json::json!({ "covered": false }) }
    }
    /// teste: LC_OVER_TEST com "min" (jogo minimizado), "1" (outra janela por cima) ou outra coisa (jogo na tela)
    pub fn over(_hwnd: isize) -> serde_json::Value {
        match std::env::var_os("LC_OVER_TEST").and_then(|p| std::fs::read_to_string(p).ok()).as_deref().map(str::trim) {
            Some("min") => serde_json::json!({ "covered": true, "why": "min" }),
            Some("1") => serde_json::json!({ "covered": true, "why": "front", "pid": 7 }),
            _ => serde_json::json!({ "covered": false }),
        }
    }
    /// tom de teste (440 Hz, -12 dB) no mesmo formato da captura real, em tempo real
    pub fn capture(_pid: u32, _include: bool, stop: Arc<AtomicBool>) -> Result<(), String> {
        emit_err(serde_json::json!({ "t": "started", "rate": RATE, "channels": CH }));
        let mut out = std::io::stdout().lock();
        let (frames, mut n) = (480usize, 0u64);
        let t0 = std::time::Instant::now();
        while !stop.load(Ordering::SeqCst) {
            let mut buf = Vec::with_capacity(frames * 8);
            for _ in 0..frames { let v = (n as f32 * 440.0 * std::f32::consts::TAU / RATE as f32).sin() * 0.25; n += 1; for _ in 0..CH { buf.extend_from_slice(&v.to_le_bytes()); } }
            if out.write_all(&buf).and_then(|_| out.flush()).is_err() { break; }
            let due = std::time::Duration::from_secs_f64(n as f64 / RATE as f64);
            if let Some(w) = due.checked_sub(t0.elapsed()) { std::thread::sleep(w); }
        }
        Ok(())
    }
}

#[cfg(windows)]
mod sys {
    use super::*;
    use windows::core::{implement, Interface, BOOL, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, LPARAM, RECT, WAIT_OBJECT_0};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows::Win32::Media::Audio::*;
    use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
    use windows::Win32::System::Com::{CoInitializeEx, BLOB, COINIT_APARTMENTTHREADED, COINIT_MULTITHREADED};
    use windows::core::PCWSTR;
    use windows::Win32::Graphics::Gdi::{DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP};
    use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
    use windows::Win32::UI::Controls::{IImageList, ILD_TRANSPARENT};
    use windows::Win32::UI::Shell::{SHGetFileInfoW, SHGetImageList, SHFILEINFOW, SHGFI_SYSICONINDEX, SHIL_EXTRALARGE, SHIL_JUMBO};
    use windows::Win32::System::Threading::{CreateEventW, OpenProcess, QueryFullProcessImageNameW, SetEvent, WaitForSingleObject, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::System::Variant::VT_BLOB;
    use windows::Win32::UI::WindowsAndMessaging::*;
    use windows::Win32::UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};

    // ---------- versão do Windows (RtlGetVersion não mente como GetVersionEx) ----------
    #[repr(C)]
    struct OsVer { size: u32, major: u32, minor: u32, build: u32, platform: u32, csd: [u16; 128] }
    #[link(name = "ntdll")]
    extern "system" { fn RtlGetVersion(v: *mut OsVer) -> i32; }
    fn build() -> u32 { let mut v = OsVer { size: std::mem::size_of::<OsVer>() as u32, major: 0, minor: 0, build: 0, platform: 0, csd: [0; 128] }; unsafe { RtlGetVersion(&mut v) }; if v.major >= 10 { v.build } else { 0 } }
    pub fn probe() -> serde_json::Value { let b = build(); serde_json::json!({ "ok": b >= 19041, "build": b }) }

    // ---------- janelas ----------
    fn exe_of(pid: u32) -> String {
        unsafe {
            let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return String::new() };
            let mut buf = [0u16; 1024]; let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
            let _ = CloseHandle(h);
            if ok { String::from_utf16_lossy(&buf[..len as usize]) } else { String::new() }
        }
    }
    // pai de cada processo (uma foto da lista de processos por enumeração de janelas)
    fn parents() -> std::collections::HashMap<u32, u32> {
        use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
        let mut m = std::collections::HashMap::new();
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return m };
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            if Process32FirstW(snap, &mut e).is_ok() { loop { m.insert(e.th32ProcessID, e.th32ParentProcessID); if Process32NextW(snap, &mut e).is_err() { break; } } }
            let _ = CloseHandle(snap);
        }
        m
    }
    // ancestrais do processo (pai, avô...): o loopback "processo e filhos" de um ancestral também pega o som desta janela.
    // O app usa isso no áudio "só desta tela" para não abrir o loopback de um programa cujo filho está no outro monitor.
    fn ancestors(pid: u32, par: &std::collections::HashMap<u32, u32>) -> Vec<u32> {
        let mut out = Vec::new(); let mut p = pid;
        while let Some(&pp) = par.get(&p) {
            if pp == 0 || pp == 4 || pp == pid || out.contains(&pp) || out.len() >= 16 { break; }
            out.push(pp); p = pp;
        }
        out
    }
    struct Enum { out: Vec<serde_json::Value>, par: std::collections::HashMap<u32, u32> }
    unsafe extern "system" fn each(hwnd: HWND, lp: LPARAM) -> BOOL {
        let en = &mut *(lp.0 as *mut Enum);
        let out = &mut en.out;
        // janelas de verdade: visíveis (minimizada continua "visível"), sem dono, sem ser ferramenta, não escondidas pelo DWM
        if !IsWindowVisible(hwnd).as_bool() { return true.into(); }
        if GetWindow(hwnd, GW_OWNER).map(|o| !o.is_invalid()).unwrap_or(false) { return true.into(); }
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if ex & WS_EX_TOOLWINDOW.0 != 0 { return true.into(); }
        let mut cloaked = 0u32;
        if DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut _, 4).is_ok() && cloaked != 0 { return true.into(); }
        let n = GetWindowTextLengthW(hwnd); if n <= 0 { return true.into(); }
        let mut t = vec![0u16; n as usize + 1]; let got = GetWindowTextW(hwnd, &mut t);
        let title = String::from_utf16_lossy(&t[..got.max(0) as usize]);
        let mut pid = 0u32; GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let minimized = IsIconic(hwnd).as_bool();
        // tela cheia: o tamanho "normal" da janela cobre o monitor inteiro (vale também quando está minimizada)
        let mut wp = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
        let mut r = RECT::default();
        if minimized { if GetWindowPlacement(hwnd, &mut wp).is_ok() { r = wp.rcNormalPosition; } } else { let _ = GetWindowRect(hwnd, &mut r); }
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        // (compara o tamanho, não a posição: a posição "normal" vem em coordenadas da área de trabalho, deslocada pela barra de tarefas)
        let fullscreen = GetMonitorInfoW(mon, &mut mi).as_bool() && r.right - r.left >= mi.rcMonitor.right - mi.rcMonitor.left && r.bottom - r.top >= mi.rcMonitor.bottom - mi.rcMonitor.top;
        // quase tela cheia: janela sem bordas que cobre o monitor com alguns pixels a menos (visto 1914x1080 num monitor de
        // 1920) — no máximo 32 px de cada lado de fora, a mesma regra do recorte do DXGI no lc-stream. Só da janela na tela
        // (minimizada não conta). O app usa, em jogo, para o Chromium capturar o monitor em vez da janela.
        let near_full = !minimized && GetMonitorInfoW(mon, &mut mi).as_bool() && {
            let m = mi.rcMonitor;
            r.left - m.left <= 32 && r.top - m.top <= 32 && m.right - r.right <= 32 && m.bottom - r.bottom <= 32 && r.right > r.left && r.bottom > r.top
        };
        if std::env::var_os("LC_DEBUG").is_some() { eprintln!("{title}: rect {:?} monitor {:?}", (r.left, r.top, r.right, r.bottom), (mi.rcMonitor.left, mi.rcMonitor.top, mi.rcMonitor.right, mi.rcMonitor.bottom)); }
        // monitor da janela (o da maior parte dela), em pixels reais: o app junta os programas de uma tela para o áudio "só desta tela"
        let m = mi.rcMonitor;
        out.push(serde_json::json!({ "hwnd": hwnd.0 as isize, "pid": pid, "title": title, "exe": exe_of(pid), "minimized": minimized, "fullscreen": fullscreen, "nearFull": near_full, "mon": [m.left, m.top, m.right, m.bottom], "anc": ancestors(pid, &en.par) }));
        true.into()
    }
    pub fn windows() -> serde_json::Value {
        let mut en = Enum { out: Vec::new(), par: parents() };
        unsafe { let _ = EnumWindows(Some(each), LPARAM(&mut en as *mut _ as isize)); }
        serde_json::Value::Array(en.out)
    }

    // ---------- tela cheia exclusiva (aviso da transmissão, M12) ----------
    // SHQueryUserNotificationState é o mesmo critério que o Discord usa para decidir se um jogo está em tela cheia
    // exclusiva. Só pergunta ao shell do Windows: não abre, não injeta e não toca no jogo. NÃO é uma confirmação: o próprio
    // Discord diz que dá falso positivo; o app cruza com a captura (quadros chegando, tela preta) antes de avisar alguém.
    // Junto vai a janela da frente (hwnd, pid), para o app saber se é a janela que está sendo transmitida.
    pub fn fse() -> serde_json::Value {
        use windows::Win32::UI::Shell::SHQueryUserNotificationState;
        let (state, code) = match unsafe { SHQueryUserNotificationState() } {
            Ok(q) => (match q.0 { 1 => "not_present", 2 => "busy", 3 => "d3d_fullscreen", 4 => "presentation", 5 => "normal", 6 => "quiet_time", 7 => "app", _ => "other" }, q.0),
            Err(_) => ("error", 0),
        };
        let fg = unsafe {
            let w = GetForegroundWindow();
            if w.is_invalid() { serde_json::Value::Null } else { let mut pid = 0u32; GetWindowThreadProcessId(w, Some(&mut pid)); serde_json::json!({ "hwnd": w.0 as isize, "pid": pid, "minimized": IsIconic(w).as_bool() }) }
        };
        serde_json::json!({ "state": state, "code": code, "fg": fg })
    }

    // ---------- a janela da frente cobre a da Resenha? ----------
    // coordenadas reais (sem a virtualização de DPI): retângulo da janela e do monitor na mesma escala
    pub fn dpi_aware() { unsafe { let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2); } }
    pub fn front(ours: isize) -> serde_json::Value {
        let no = serde_json::json!({ "covered": false });
        if ours == 0 { return no; }
        unsafe {
            let me = HWND(ours as *mut core::ffi::c_void);
            if !IsWindow(Some(me)).as_bool() { return no; }
            let fg = GetForegroundWindow();
            if fg.is_invalid() || fg == me || GetAncestor(fg, GA_ROOTOWNER) == me { return no; }
            let (mut pf, mut pm) = (0u32, 0u32);
            GetWindowThreadProcessId(fg, Some(&mut pf)); GetWindowThreadProcessId(me, Some(&mut pm));
            if pf == 0 || pf == pm || pf == std::process::id() { return no; } // janela da própria Resenha (outra janela, aviso do clipe)
            if IsIconic(fg).as_bool() || !IsWindowVisible(fg).as_bool() { return no; }
            // área de trabalho e barra de tarefas também têm o tamanho do monitor
            let mut c = [0u16; 64]; let n = GetClassNameW(fg, &mut c); let cls = String::from_utf16_lossy(&c[..n.max(0) as usize]);
            if matches!(cls.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") { return no; }
            let mut cloaked = 0u32;
            if DwmGetWindowAttribute(fg, DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut _, 4).is_ok() && cloaked != 0 { return no; }
            // mesmo monitor (o da maior parte da janela) e cobrindo ele inteiro
            let mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
            if mon != MonitorFromWindow(me, MONITOR_DEFAULTTONEAREST) { return no; }
            let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            let mut r = RECT::default();
            if !GetMonitorInfoW(mon, &mut mi).as_bool() || GetWindowRect(fg, &mut r).is_err() { return no; }
            let m = mi.rcMonitor;
            if r.left > m.left || r.top > m.top || r.right < m.right || r.bottom < m.bottom { return no; }
            serde_json::json!({ "covered": true, "pid": pf, "exe": exe_of(pf) })
        }
    }

    // ---------- o jogo sumiu do monitor dele? ----------
    // Para a transmissão que captura o MONITOR do jogo (modo reserva do Windows 10, jogo em tela cheia): no Alt+Tab quem
    // assiste veria a janela da frente. Mesma regra do DXGI do lc-stream (covered em native/lc-stream/src/capture.rs): a
    // janela da frente é de outro programa, está ACIMA do jogo na ordem das janelas e aparece no monitor dele. Jogo
    // minimizado (tela cheia exclusiva no Alt+Tab) também. Fora da conta: área de trabalho, barra de tarefas e janelas do
    // próprio jogo (mesmo processo).
    pub fn over(game: isize) -> serde_json::Value {
        let no = serde_json::json!({ "covered": false });
        if game == 0 { return no; }
        unsafe {
            let h = HWND(game as *mut core::ffi::c_void);
            if !IsWindow(Some(h)).as_bool() { return no; }
            if IsIconic(h).as_bool() { return serde_json::json!({ "covered": true, "why": "min" }); }
            let fg = GetForegroundWindow();
            if fg.is_invalid() || fg == h { return no; }
            let fg = { let r = GetAncestor(fg, GA_ROOT); if r.is_invalid() { fg } else { r } };
            if fg == h || IsIconic(fg).as_bool() || !IsWindowVisible(fg).as_bool() { return no; }
            let (mut pf, mut pg) = (0u32, 0u32);
            GetWindowThreadProcessId(fg, Some(&mut pf)); GetWindowThreadProcessId(h, Some(&mut pg));
            if pf == 0 || pf == pg { return no; }
            let mut c = [0u16; 64]; let n = GetClassNameW(fg, &mut c); let cls = String::from_utf16_lossy(&c[..n.max(0) as usize]);
            if matches!(cls.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") { return no; }
            let mut cloaked = 0u32;
            if DwmGetWindowAttribute(fg, DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut _, 4).is_ok() && cloaked != 0 { return no; }
            // acima do jogo? (sobe a partir dele na ordem das janelas; jogo "sempre por cima" continua visível)
            let mut w = h; let mut above = false;
            for _ in 0..4096 { w = match GetWindow(w, GW_HWNDPREV) { Ok(x) if !x.is_invalid() => x, _ => break }; if w == fg { above = true; break; } }
            if !above { return no; }
            // aparece no monitor do jogo (o que é transmitido)
            let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            let mut r = RECT::default();
            if !GetMonitorInfoW(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST), &mut mi).as_bool() || GetWindowRect(fg, &mut r).is_err() { return no; }
            let m = mi.rcMonitor;
            if r.left < m.right && m.left < r.right && r.top < m.bottom && m.top < r.bottom { serde_json::json!({ "covered": true, "why": "front", "pid": pf }) } else { no }
        }
    }

    // ---------- ícone grande do programa ----------
    unsafe fn rgba_of(hicon: HICON) -> Result<(u32, u32, Vec<u8>), String> {
        let mut ii = ICONINFO::default();
        GetIconInfo(hicon, &mut ii).map_err(|e| format!("GetIconInfo: {e}"))?;
        let read = |bmp: HBITMAP| -> Option<(u32, u32, Vec<u8>)> {
            if bmp.is_invalid() { return None; }
            let mut bm = BITMAP::default();
            if GetObjectW(bmp.into(), std::mem::size_of::<BITMAP>() as i32, Some(&mut bm as *mut _ as *mut _)) == 0 { return None; }
            let (w, h) = (bm.bmWidth.max(0) as u32, bm.bmHeight.unsigned_abs());
            if w == 0 || h == 0 || w > 1024 || h > 1024 { return None; }
            let mut bi = BITMAPINFO::default();
            bi.bmiHeader = BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: w as i32, biHeight: -(h as i32), biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() };
            let mut buf = vec![0u8; (w * h * 4) as usize];
            let dc = GetDC(None);
            let n = GetDIBits(dc, bmp, 0, h, Some(buf.as_mut_ptr() as *mut _), &mut bi, DIB_RGB_COLORS);
            ReleaseDC(None, dc);
            if n == 0 { None } else { Some((w, h, buf)) }
        };
        let color = read(ii.hbmColor); let mask = read(ii.hbmMask);
        if !ii.hbmColor.is_invalid() { let _ = DeleteObject(ii.hbmColor.into()); }
        if !ii.hbmMask.is_invalid() { let _ = DeleteObject(ii.hbmMask.into()); }
        let (w, h, mut px) = color.ok_or("ícone sem imagem colorida")?;
        for p in px.chunks_exact_mut(4) { p.swap(0, 2); } // BGRA -> RGBA
        if px.chunks_exact(4).all(|p| p[3] == 0) { // ícone antigo sem alfa: a máscara diz o que é transparente (branco = fundo)
            if let Some((mw, _, m)) = mask { if mw == w { for (i, p) in px.chunks_exact_mut(4).enumerate() { p[3] = if m.get(i * 4).copied().unwrap_or(0) == 0 { 255 } else { 0 }; } } }
            else { for p in px.chunks_exact_mut(4) { p[3] = 255; } }
        }
        Ok((w, h, px))
    }
    pub fn icon_rgba(path: &str) -> Result<(u32, u32, Vec<u8>), String> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
            let mut sfi = SHFILEINFOW::default();
            if SHGetFileInfoW(PCWSTR(wide.as_ptr()), FILE_FLAGS_AND_ATTRIBUTES(0), Some(&mut sfi), std::mem::size_of::<SHFILEINFOW>() as u32, SHGFI_SYSICONINDEX) == 0 {
                return Err("o Windows não achou o ícone deste programa".into());
            }
            let mut last = String::from("sem ícone");
            for (list, min) in [(SHIL_JUMBO, 49u32), (SHIL_EXTRALARGE, 1)] {
                let il: IImageList = match SHGetImageList(list as i32) { Ok(x) => x, Err(e) => { last = e.to_string(); continue; } };
                let hicon = match il.GetIcon(sfi.iIcon, ILD_TRANSPARENT.0) { Ok(x) => x, Err(e) => { last = e.to_string(); continue; } };
                let r = rgba_of(hicon); let _ = DestroyIcon(hicon);
                match r {
                    Ok((w, h, px)) => { let (cw, ch, c) = crate::crop_square(w, h, &px); if cw >= min { return Ok((cw, ch, c)); } } // 256 só com o ícone pequeno no canto: usa o de 48
                    Err(e) => last = e,
                }
            }
            Err(last)
        }
    }

    // ---------- captura por processo ----------
    #[implement(IActivateAudioInterfaceCompletionHandler)]
    struct Done(HANDLE);
    impl IActivateAudioInterfaceCompletionHandler_Impl for Done_Impl {
        fn ActivateCompleted(&self, _op: windows_core::Ref<'_, IActivateAudioInterfaceAsyncOperation>) -> windows::core::Result<()> {
            unsafe { let _ = SetEvent(self.0); }
            Ok(())
        }
    }

    fn activate(pid: u32, include: bool) -> Result<IAudioClient, String> {
        unsafe {
            let params = AUDIOCLIENT_ACTIVATION_PARAMS {
                ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
                Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
                    ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                        TargetProcessId: pid,
                        ProcessLoopbackMode: if include { PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE } else { PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE },
                    },
                },
            };
            let mut pv = PROPVARIANT::default();
            {
                let inner = &mut *pv.Anonymous.Anonymous;
                inner.vt = VT_BLOB;
                inner.Anonymous.blob = BLOB { cbSize: std::mem::size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() as u32, pBlobData: &params as *const _ as *mut u8 };
            }
            let ev = CreateEventW(None, false, false, None).map_err(|e| e.to_string())?;
            let handler: IActivateAudioInterfaceCompletionHandler = Done(ev).into();
            let op = ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, &IAudioClient::IID, Some(&pv), &handler)
                .map_err(|e| format!("ActivateAudioInterfaceAsync: {e}"))?;
            // o PROPVARIANT aponta para `params` (na pilha): não pode ser liberado pelo Drop como se fosse do COM
            std::mem::forget(pv);
            if WaitForSingleObject(ev, 5000) != WAIT_OBJECT_0 { let _ = CloseHandle(ev); return Err("o Windows não respondeu à ativação do áudio".into()); }
            let _ = CloseHandle(ev);
            let mut hr = windows::core::HRESULT(0);
            let mut unk: Option<windows::core::IUnknown> = None;
            op.GetActivateResult(&mut hr, &mut unk).map_err(|e| format!("GetActivateResult: {e}"))?;
            hr.ok().map_err(|e| format!("ativação: {e}"))?;
            unk.ok_or("ativação sem resultado")?.cast::<IAudioClient>().map_err(|e| e.to_string())
        }
    }

    /// Prioridade da captura: a thread entra no MMCSS como "Audio" (o agendador de multimídia do Windows, o mesmo que os
    /// programas de áudio usam; ela passa a maior parte do tempo esperando o evento do WASAPI) e o processo sai do EcoQoS do
    /// Windows 11 (sem janela, ele é tratado como tarefa de fundo e pode ir para núcleos de economia). Sem MMCSS (serviço
    /// desligado), a thread fica acima do normal. Devolve o identificador do MMCSS para desfazer no fim e o resumo.
    fn tune() -> (Option<HANDLE>, serde_json::Value) {
        use windows::Win32::System::Threading::*;
        let eco = unsafe {
            let st = PROCESS_POWER_THROTTLING_STATE { Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION, ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED | PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION, StateMask: 0 };
            SetProcessInformation(GetCurrentProcess(), ProcessPowerThrottling, &st as *const _ as *const core::ffi::c_void, std::mem::size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32).is_ok()
        };
        let mut idx = 0u32;
        let mm = unsafe { AvSetMmThreadCharacteristicsW(windows::core::w!("Audio"), &mut idx) }.ok();
        let thread = mm.is_some() || unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL).is_ok() };
        (mm, serde_json::json!({ "noEcoQos": eco, "mmcss": mm.is_some(), "thread": thread }))
    }

    pub fn capture(pid: u32, include: bool, stop: Arc<AtomicBool>) -> Result<(), String> {
        if build() < 19041 { return Err("Windows 10 versão 2004 ou mais novo é necessário para o áudio só do jogo".into()); }
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let client = activate(pid, include)?;
            // o loopback por processo não informa o formato (GetMixFormat falha): pede float 48 kHz estéreo e o Windows converte
            let block = CH as u32 * 4;
            let fmt = WAVEFORMATEX { wFormatTag: 3 /* WAVE_FORMAT_IEEE_FLOAT */, nChannels: CH, nSamplesPerSec: RATE, nAvgBytesPerSec: RATE * block, nBlockAlign: block as u16, wBitsPerSample: 32, cbSize: 0 };
            client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                2_000_000 /* 200 ms */, 0, &fmt, None).map_err(|e| format!("Initialize: {e}"))?;
            let ev = CreateEventW(None, false, false, None).map_err(|e| e.to_string())?;
            client.SetEventHandle(ev).map_err(|e| format!("SetEventHandle: {e}"))?;
            let cap: IAudioCaptureClient = client.GetService().map_err(|e| format!("GetService: {e}"))?;
            client.Start().map_err(|e| format!("Start: {e}"))?;
            let (mm, prio) = tune();
            emit_err(serde_json::json!({ "t": "started", "rate": RATE, "channels": CH, "prio": prio }));
            let mut out = std::io::stdout().lock();
            let mut zeros: Vec<u8> = Vec::new();
            'run: while !stop.load(Ordering::SeqCst) {
                // sem som no jogo, o Windows não manda nada: o tempo limite só serve para olhar o "stop"
                if WaitForSingleObject(ev, 200) != WAIT_OBJECT_0 { continue; }
                loop {
                    let n = cap.GetNextPacketSize().map_err(|e| format!("GetNextPacketSize: {e}"))?;
                    if n == 0 { break; }
                    let mut data: *mut u8 = std::ptr::null_mut();
                    let (mut frames, mut flags) = (0u32, 0u32);
                    cap.GetBuffer(&mut data, &mut frames, &mut flags, None, None).map_err(|e| format!("GetBuffer: {e}"))?;
                    let bytes = frames as usize * block as usize;
                    let res = if flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0 || data.is_null() {
                        zeros.resize(bytes, 0); out.write_all(&zeros)
                    } else { out.write_all(std::slice::from_raw_parts(data, bytes)) };
                    let _ = cap.ReleaseBuffer(frames);
                    if res.and_then(|_| out.flush()).is_err() { break 'run; } // o app fechou a leitura
                }
            }
            let _ = client.Stop();
            let _ = CloseHandle(ev);
            if let Some(h) = mm { let _ = windows::Win32::System::Threading::AvRevertMmThreadCharacteristics(h); }
        }
        Ok(())
    }
}
