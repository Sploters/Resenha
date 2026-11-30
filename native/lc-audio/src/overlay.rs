//! Painel "quem está falando" por cima do jogo (pedido "overlay" do --serve; ideia I1 do radar). Enquanto a pessoa está
//! numa chamada com a opção ligada (Configurações → Voz e vídeo → "Mostrar por cima do jogo") e a Resenha NÃO está na
//! frente, o app manda o estado da sala e este programa desenha uma janela pequena num canto do monitor do jogo:
//!   - os avatares de quem está na sala (até 8, depois "+N"), com o anel verde aceso em quem está falando; quem está
//!     calado fica apagado. Opção "só quem está falando": o painel some quando ninguém fala;
//!   - uma linha curta de aviso ("Fulano entrou", "Fulano começou a transmitir"), que o app tira depois de uns segundos.
//! A janela é do mesmo tipo do aviso de clipe (toast.rs): em camadas, sem roubar o foco (WS_EX_NOACTIVATE), sem receber
//! cliques (WS_EX_TRANSPARENT), por cima (WS_EX_TOPMOST, reafirmado a cada 2 s) e FORA da captura
//! (WDA_EXCLUDEFROMCAPTURE): não aparece na transmissão nem nos clipes. Se o Windows não aceitar ficar fora da captura,
//! responde erro e o painel não aparece (melhor nada do que vazar na transmissão).
//! Limite conhecido: jogo em tela cheia EXCLUSIVA (Direct3D) não deixa nenhuma janela por cima; em "janela sem borda"
//! funciona. É uma janela comum do Windows, não injeta nada no jogo (o anti-cheat não tem o que ver).
//!
//! Pedidos:
//!   overlay {on, corner: "tl"|"tr"|"bl"|"br", only, people: [{id, name, speaking, color: "#rrggbb"}], note}
//!   overlay_av {uid, png}  avatar da pessoa (uid: "id" já é o número do pedido no --serve) (PNG quadrado em base64, até 256 px), guardado para os próximos desenhos
//! Fora do Windows (testes): se LC_OVERLAY_TEST aponta para um arquivo, anota cada estado lá e responde como se tivesse
//! desenhado; --overlay-preview <saída.png> [escala] desenha um painel de exemplo (sem o texto, que é do GDI).

use crate::toast::{cov, rgb, Canvas};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;

pub const MAX_ROWS: usize = 8;
const MAX_AVATARS: usize = 64;

// ---------- estado ----------
#[derive(Clone, Debug, PartialEq)]
pub struct Row { pub id: String, pub name: String, pub speaking: bool, pub color: [f32; 3] }
#[derive(Clone, Debug, PartialEq)]
pub struct State { pub on: bool, pub corner: String, pub rows: Vec<Row>, pub note: String }

fn color_of(v: &Value) -> [f32; 3] {
    let s = v.as_str().unwrap_or("").trim_start_matches('#');
    u32::from_str_radix(s, 16).ok().filter(|_| s.len() == 6).map(rgb).unwrap_or_else(|| rgb(0x5865f2))
}
/// o pedido vira o que vai para a tela: "só quem fala" filtra; acima de 8 pessoas, o resto vira "+N" na linha de aviso
pub fn parse(req: &Value) -> State {
    let only = req["only"].as_bool().unwrap_or(false);
    let mut rows: Vec<Row> = req["people"].as_array().map(|a| a.iter().map(|p| Row {
        id: p["id"].as_str().unwrap_or("").chars().take(40).collect(),
        name: p["name"].as_str().unwrap_or("").chars().take(32).collect(),
        speaking: p["speaking"].as_bool().unwrap_or(false),
        color: color_of(&p["color"]),
    }).filter(|r| !only || r.speaking).collect()).unwrap_or_default();
    let more = rows.len().saturating_sub(MAX_ROWS);
    rows.truncate(MAX_ROWS);
    let mut note: String = req["note"].as_str().unwrap_or("").chars().take(60).collect();
    if more > 0 { note = if note.is_empty() { format!("+{more} na sala") } else { format!("{note} · +{more}") }; }
    let corner = match req["corner"].as_str().unwrap_or("tl") { c @ ("tl" | "tr" | "bl" | "br") => c.to_string(), _ => "tl".into() };
    State { on: req["on"].as_bool().unwrap_or(false), corner, rows, note }
}
/// nada para mostrar: painel escondido
pub fn empty(st: &State) -> bool { !st.on || (st.rows.is_empty() && st.note.is_empty()) }

// ---------- avatares ----------
pub struct Avatar { pub n: usize, pub px: Vec<[u8; 4]> }
static AVATARS: Mutex<Option<HashMap<String, Avatar>>> = Mutex::new(None);

/// PNG quadrado (8 bits, RGB/RGBA/cinza), até 256 px
pub fn decode_avatar(b64: &str) -> Result<Avatar, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim()).map_err(|e| format!("avatar: {e}"))?;
    if bytes.len() > 512 * 1024 { return Err("avatar grande demais".into()); }
    let mut r = png::Decoder::new(std::io::Cursor::new(bytes)).read_info().map_err(|e| format!("avatar: {e}"))?;
    let mut buf = vec![0u8; r.output_buffer_size()];
    let info = r.next_frame(&mut buf).map_err(|e| format!("avatar: {e}"))?;
    if info.bit_depth != png::BitDepth::Eight { return Err("avatar: só PNG de 8 bits".into()); }
    let (w, h) = (info.width as usize, info.height as usize);
    if w == 0 || w != h || w > 256 { return Err("avatar: quadrado, até 256 px".into()); }
    let ch = match info.color_type { png::ColorType::Rgba => 4, png::ColorType::Rgb => 3, png::ColorType::GrayscaleAlpha => 2, png::ColorType::Grayscale => 1, _ => return Err("avatar: formato de cor não suportado".into()) };
    let px = (0..w * h).map(|i| { let p = &buf[i * ch..i * ch + ch]; match ch { 4 => [p[0], p[1], p[2], p[3]], 3 => [p[0], p[1], p[2], 255], 2 => [p[0], p[0], p[0], p[1]], _ => [p[0], p[0], p[0], 255] } }).collect();
    Ok(Avatar { n: w, px })
}
pub fn set_avatar(req: &Value) -> Result<Value, String> {
    let id: String = req["uid"].as_str().unwrap_or("").chars().take(40).collect();
    if id.is_empty() { return Err("avatar sem id".into()); }
    let av = decode_avatar(req["png"].as_str().unwrap_or(""))?;
    let mut g = AVATARS.lock().unwrap(); let m = g.get_or_insert_with(HashMap::new);
    if m.len() >= MAX_AVATARS && !m.contains_key(&id) { m.clear(); } // o app manda de novo os que faltarem
    m.insert(id, av);
    Ok(json!(true))
}
/// cor do avatar no ponto (u, v) de 0..1 (vizinho mais próximo), já sem pré-multiplicar: (rgb, alfa)
fn sample(a: &Avatar, u: f32, v: f32) -> ([f32; 3], f32) {
    let (x, y) = (((u * a.n as f32) as usize).min(a.n - 1), ((v * a.n as f32) as usize).min(a.n - 1));
    let p = a.px[y * a.n + x];
    ([p[0] as f32 / 255.0, p[1] as f32 / 255.0, p[2] as f32 / 255.0], p[3] as f32 / 255.0)
}

// ---------- medidas e desenho (sem Windows: dá para testar) ----------
#[cfg_attr(not(windows), allow(dead_code))]
pub struct Layout { pub w: usize, pub h: usize, pub m: f32, pub pad: f32, pub row_h: f32, pub av: f32, pub text_x: f32, pub text_w: f32, pub note_h: f32 }
/// s = escala do monitor; text_w = largura do nome mais comprido já medido (px reais)
pub fn layout(s: f32, rows: usize, text_w: f32, note: bool) -> Layout {
    let px = |v: f32| (v * s).round();
    let (m, pad, row_h, av) = (px(8.0), px(6.0), px(28.0), px(20.0));
    let text_w = text_w.clamp(px(40.0), px(170.0));
    let text_x = m + pad + av + px(8.0);
    let note_h = if note { px(22.0) } else { 0.0 };
    let w = (text_x + text_w + pad + m).round() as usize;
    let h = (m * 2.0 + pad * 2.0 + row_h * rows as f32 + note_h).round() as usize;
    Layout { w, h, m, pad, row_h, av, text_x, text_w, note_h }
}
/// centro do avatar da linha i
pub fn row_center(l: &Layout, i: usize) -> (f32, f32) { (l.m + l.pad + l.av / 2.0, l.m + l.pad + l.row_h * i as f32 + l.row_h / 2.0) }

fn rrect(x: f32, y: f32, x0: f32, y0: f32, x1: f32, y1: f32, r: f32) -> f32 {
    let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
    let (hx, hy) = ((x1 - x0) / 2.0 - r, (y1 - y0) / 2.0 - r);
    let (qx, qy) = ((x - cx).abs() - hx, (y - cy).abs() - hy);
    (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt() + qx.max(qy).min(0.0) - r
}

/// o painel: fundo escuro translúcido, avatares (anel verde em quem fala, apagados os calados) e os textos.
/// masks: cobertura dos textos já desenhados pelo GDI — nomes de quem fala (claros), dos calados (apagados) e o aviso
pub fn paint(l: &Layout, s: f32, rows: &[Row], bright: &[f32], dim: &[f32], note: &[f32]) -> Canvas {
    let mut cv = Canvas::new(l.w, l.h);
    let (x0, y0, x1, y1) = (l.m, l.m, l.w as f32 - l.m, l.h as f32 - l.m);
    let r = l.av / 2.0;
    for j in 0..l.h { for i in 0..l.w {
        let (fx, fy) = (i as f32 + 0.5, j as f32 + 0.5); let k = j * l.w + i;
        let ds = rrect(fx, fy - 2.0 * s, x0, y0, x1, y1, 10.0 * s); // sombra
        cv.over(k, [0.0; 3], 0.30 / (1.0 + (ds / (4.0 * s)).exp()));
        let d = rrect(fx, fy, x0, y0, x1, y1, 10.0 * s);
        let inside = cov(d); if inside <= 0.0 { continue; }
        cv.over(k, rgb(0x111214), 0.78 * inside);
        cv.over(k, [1.0; 3], 0.08 * (cov(d) - cov(d + s)).max(0.0)); // borda de 1 px
        // linha do avatar mais perto (só ela pode cobrir este pixel)
        let row_f = (fy - l.m - l.pad) / l.row_h;
        if row_f >= 0.0 && (row_f as usize) < rows.len() {
            let ri = row_f as usize; let row = &rows[ri]; let (cx, cy) = row_center(l, ri);
            let dc = ((fx - cx).powi(2) + (fy - cy).powi(2)).sqrt() - r;
            if row.speaking { cv.over(k, rgb(0x23a55a), cov((dc - 2.0 * s).abs() - 1.0 * s)); } // anel de quem fala
            if dc < 1.0 {
                let a = if row.speaking { 1.0 } else { 0.5 };
                match avatar_px(&row.id, (fx - (cx - r)) / (2.0 * r), (fy - (cy - r)) / (2.0 * r)) {
                    Some((c, al)) => cv.over(k, c, al * a * cov(dc)),
                    None => cv.over(k, row.color, a * cov(dc)),
                }
            }
        }
        if let Some(&a) = bright.get(k) { cv.over(k, rgb(0xf2f3f5), a * inside); }
        if let Some(&a) = dim.get(k) { cv.over(k, rgb(0x949ba4), a * inside); }
        if let Some(&a) = note.get(k) { cv.over(k, rgb(0xb5bac1), a * inside); }
    } }
    cv
}
fn avatar_px(id: &str, u: f32, v: f32) -> Option<([f32; 3], f32)> {
    if !(0.0..=1.0).contains(&u) || !(0.0..=1.0).contains(&v) { return None; }
    let g = AVATARS.lock().unwrap();
    g.as_ref()?.get(id).map(|a| sample(a, u, v))
}

// ---------- fora do Windows ----------
#[cfg(not(windows))]
pub fn available() -> bool { std::env::var_os("LC_OVERLAY_TEST").is_some() }
#[cfg(not(windows))]
pub fn set(req: &Value) -> Result<Value, String> {
    use std::io::Write;
    let Some(p) = std::env::var_os("LC_OVERLAY_TEST") else { return Err("só no Windows".into()) };
    let st = parse(req);
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(p).map_err(|e| e.to_string())?;
    let rows: Vec<Value> = st.rows.iter().map(|r| json!({ "id": r.id, "name": r.name, "speaking": r.speaking, "avatar": avatar_px(&r.id, 0.5, 0.5).is_some() })).collect();
    let _ = writeln!(f, "{}", json!({ "on": st.on, "shown": !empty(&st), "corner": st.corner, "rows": rows, "note": st.note }));
    Ok(json!({ "shown": !empty(&st) }))
}
/// painel de exemplo: 4 pessoas (uma falando, uma com avatar de verdade) e o aviso, sobre fundo claro e escuro
#[cfg(not(windows))]
pub fn preview(out: &str, s: f32) -> Result<(), String> {
    let rows: Vec<Row> = [("a", true, 0x5865f2), ("b", false, 0xf23f43), ("c", true, 0x23a55a), ("d", false, 0xfaa61a)].iter()
        .map(|(id, sp, c)| Row { id: id.to_string(), name: id.to_string(), speaking: *sp, color: rgb(*c) }).collect();
    { // avatar "c": degradê, para ver a amostragem
        let n = 32; let px = (0..n * n).map(|i| [((i % n) * 8) as u8, ((i / n) * 8) as u8, 200, 255]).collect();
        AVATARS.lock().unwrap().get_or_insert_with(HashMap::new).insert("c".into(), Avatar { n, px });
    }
    let l = layout(s, rows.len(), 90.0 * s, true);
    let cv = paint(&l, s, &rows, &[], &[], &[]);
    let (w, h) = (l.w, l.h);
    let mut img = vec![0u8; w * 2 * h * 4];
    for col in 0..2 {
        let bg = if col == 0 { [235.0, 236.0, 240.0] } else { [70.0, 90.0, 60.0] };
        for j in 0..h { for i in 0..w {
            let p = cv.px[j * w + i]; let o = (j * w * 2 + col * w + i) * 4;
            for c in 0..3 { img[o + c] = (p[c] * 255.0 + bg[c] * (1.0 - p[3])).round().clamp(0.0, 255.0) as u8; }
            img[o + 3] = 255;
        } }
    }
    let f = std::fs::File::create(out).map_err(|e| e.to_string())?;
    let mut e = png::Encoder::new(std::io::BufWriter::new(f), (w * 2) as u32, h as u32);
    e.set_color(png::ColorType::Rgba); e.set_depth(png::BitDepth::Eight);
    e.write_header().and_then(|mut wr| wr.write_image_data(&img)).map_err(|e| e.to_string())
}

// ---------- Windows ----------
#[cfg(windows)]
pub fn available() -> bool { true }
#[cfg(windows)]
pub use win::set;

#[cfg(windows)]
mod win {
    use super::*;
    use crate::toast::Text;
    use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, MDT_EFFECTIVE_DPI};
    use windows::Win32::UI::WindowsAndMessaging::*;

    type Job = (State, Sender<Result<Value, String>>);
    static TX: OnceLock<Mutex<Sender<Job>>> = OnceLock::new();

    pub fn set(req: &Value) -> Result<Value, String> {
        let tx = TX.get_or_init(|| { let (tx, rx) = channel(); std::thread::spawn(move || ui(rx)); Mutex::new(tx) });
        let (rtx, rrx) = channel();
        tx.lock().unwrap().send((parse(req), rtx)).map_err(|_| "painel indisponível".to_string())?;
        rrx.recv_timeout(Duration::from_secs(3)).map_err(|_| "o painel não respondeu".to_string())?
    }

    unsafe extern "system" fn wndproc(h: HWND, m: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        if m == WM_NCHITTEST { return LRESULT(HTTRANSPARENT as isize); }
        if m == WM_MOUSEACTIVATE { return LRESULT(MA_NOACTIVATE as isize); }
        DefWindowProcW(h, m, wp, lp)
    }
    const CLASS: PCWSTR = w!("ResenhaPainelVoz");
    unsafe fn class() {
        static ONCE: OnceLock<()> = OnceLock::new();
        ONCE.get_or_init(|| {
            let hinst = GetModuleHandleW(None).unwrap_or_default();
            let wc = WNDCLASSEXW { cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32, lpfnWndProc: Some(wndproc), hInstance: hinst.into(), lpszClassName: CLASS, ..Default::default() };
            RegisterClassExW(&wc);
        });
    }

    struct Panel { hwnd: HWND, shown: bool }
    impl Drop for Panel { fn drop(&mut self) { unsafe { let _ = DestroyWindow(self.hwnd); } } }

    unsafe fn open() -> Result<Panel, String> {
        class();
        let hinst = GetModuleHandleW(None).unwrap_or_default();
        let hwnd = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, CLASS, w!("Resenha"), WS_POPUP,
            0, 0, 1, 1, None, None, Some(hinst.into()), None).map_err(|e| format!("CreateWindowExW: {e}"))?;
        // fora da captura; sem isso o painel apareceria na transmissão e nos clipes: não mostra
        if let Err(e) = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) { let _ = DestroyWindow(hwnd); return Err(format!("fora da captura: {e}")); }
        Ok(Panel { hwnd, shown: false })
    }

    /// desenha o estado no canto escolhido do monitor da janela da frente (o jogo)
    unsafe fn draw(p: &mut Panel, st: &State) -> Result<(), String> {
        let fg = GetForegroundWindow();
        let mon = MonitorFromWindow(fg, MONITOR_DEFAULTTOPRIMARY);
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if !GetMonitorInfoW(mon, &mut mi).as_bool() { return Err("monitor não encontrado".into()); }
        let (mut dx, mut dy) = (96u32, 96u32); let _ = GetDpiForMonitor(mon, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
        let s = dx.max(48) as f32 / 96.0;

        let names: Vec<Vec<u16>> = st.rows.iter().map(|r| r.name.encode_utf16().collect()).collect();
        let initials: Vec<Vec<u16>> = st.rows.iter().map(|r| r.name.chars().next().map(|c| c.to_uppercase().collect::<String>()).unwrap_or_default().encode_utf16().collect()).collect();
        let note: Vec<u16> = st.note.encode_utf16().collect();
        // mede com uma superfície pequena; desenha numa do tamanho do painel
        let probe = Text::new(4, 4)?;
        let (fname, fnote, fini) = (Text::font(13.0 * s, 600), Text::font(12.0 * s, 400), Text::font(10.0 * s, 700));
        let tw = names.iter().map(|n| probe.width(fname, n) as f32).fold(0.0, f32::max).max(if note.is_empty() { 0.0 } else { probe.width(fnote, &note) as f32 });
        drop(probe);
        let l = layout(s, st.rows.len(), tw + 2.0, !note.is_empty());
        let text = Text::new(l.w as i32, l.h as i32)?;
        let rect = |x: f32, y: f32, wd: f32, ht: f32| RECT { left: x as i32, top: y as i32, right: (x + wd).ceil() as i32, bottom: (y + ht).ceil() as i32 };
        let row_rect = |i: usize| { let (_, cy) = row_center(&l, i); rect(l.text_x, cy - l.row_h / 2.0, l.text_w, l.row_h) };
        let bright_items: Vec<(&[u16], RECT)> = st.rows.iter().enumerate().filter(|(_, r)| r.speaking).map(|(i, _)| (names[i].as_slice(), row_rect(i))).collect();
        let dim_items: Vec<(&[u16], RECT)> = st.rows.iter().enumerate().filter(|(_, r)| !r.speaking).map(|(i, _)| (names[i].as_slice(), row_rect(i))).collect();
        let mut bright = text.draw_many(fname, &bright_items);
        let dim = text.draw_many(fname, &dim_items);
        // inicial no círculo de quem não mandou avatar
        let ini_items: Vec<(&[u16], RECT)> = st.rows.iter().enumerate().filter(|(_, r)| avatar_px(&r.id, 0.5, 0.5).is_none()).map(|(i, _)| {
            let (cx, cy) = row_center(&l, i); let iw = text.width(fini, &initials[i]) as f32;
            (initials[i].as_slice(), rect(cx - iw / 2.0, cy - l.av / 2.0, iw + 1.0, l.av))
        }).collect();
        if !ini_items.is_empty() { let ini = text.draw_many(fini, &ini_items); for (b, a) in bright.iter_mut().zip(ini) { *b = b.max(a); } }
        let notem = if note.is_empty() { Vec::new() } else { text.draw(fnote, &note, rect(l.m + l.pad, l.h as f32 - l.m - l.pad - l.note_h, l.w as f32 - 2.0 * (l.m + l.pad), l.note_h)) };
        for f in [fname, fnote, fini] { let _ = DeleteObject(f.into()); }
        drop(text);
        let cv = paint(&l, s, &st.rows, &bright, &dim, &notem);

        // canto escolhido, a 16 px da borda da área útil do monitor
        let (mw, wr) = ((16.0 * s).round() as i32, mi.rcWork);
        let x = if st.corner.ends_with('r') { wr.right - l.w as i32 - mw } else { wr.left + mw };
        let y = if st.corner.starts_with('b') { wr.bottom - l.h as i32 - mw } else { wr.top + mw };

        let dc = CreateCompatibleDC(None);
        let mut bi = BITMAPINFO::default();
        bi.bmiHeader = BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: l.w as i32, biHeight: -(l.h as i32), biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() };
        let mut bits = std::ptr::null_mut();
        let bmp = match CreateDIBSection(Some(dc), &bi, DIB_RGB_COLORS, &mut bits, None, 0) { Ok(b) => b, Err(e) => { let _ = DeleteDC(dc); return Err(format!("CreateDIBSection: {e}")); } };
        let data = cv.bgra();
        std::ptr::copy_nonoverlapping(data.as_ptr(), bits as *mut u8, data.len());
        let old = SelectObject(dc, bmp.into());
        let (pt, sz, src) = (POINT { x, y }, SIZE { cx: l.w as i32, cy: l.h as i32 }, POINT { x: 0, y: 0 });
        let bf = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8 };
        let r = UpdateLayeredWindow(p.hwnd, None, Some(&pt), Some(&sz), Some(dc), Some(&src), COLORREF(0), Some(&bf), ULW_ALPHA);
        SelectObject(dc, old); let _ = DeleteObject(bmp.into()); let _ = DeleteDC(dc);
        r.map_err(|e| format!("UpdateLayeredWindow: {e}"))?;
        if !p.shown { p.shown = true; let _ = ShowWindow(p.hwnd, SW_SHOWNOACTIVATE); }
        let _ = SetWindowPos(p.hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        Ok(())
    }
    unsafe fn hide(p: &mut Panel) { if p.shown { p.shown = false; let _ = ShowWindow(p.hwnd, SW_HIDE); } }

    fn pump() {
        unsafe { let mut m = MSG::default(); while PeekMessageW(&mut m, None, 0, 0, PM_REMOVE).as_bool() { let _ = TranslateMessage(&m); DispatchMessageW(&m); } }
    }

    /// thread do painel: a janela nasce no primeiro pedido e vive até o programa fechar; a cada 2 s reafirma "por cima"
    /// (alguns jogos se põem por cima de tudo ao ganhar o foco) e acompanha o monitor do jogo
    fn ui(rx: Receiver<Job>) {
        unsafe { let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2); }
        let mut panel: Option<Panel> = None;
        let mut last: Option<State> = None;
        let mut tick = Instant::now();
        loop {
            match rx.recv_timeout(Duration::from_millis(500)) {
                Ok((st, reply)) => {
                    let r = (|| -> Result<Value, String> {
                        if empty(&st) { if let Some(p) = panel.as_mut() { unsafe { hide(p) } } return Ok(json!({ "shown": false })); }
                        if panel.is_none() { panel = Some(unsafe { open() }?); }
                        unsafe { draw(panel.as_mut().unwrap(), &st) }?;
                        Ok(json!({ "shown": true }))
                    })();
                    let _ = reply.send(r);
                    last = Some(st);
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
            pump();
            if tick.elapsed() >= Duration::from_secs(2) {
                tick = Instant::now();
                if let (Some(p), Some(st)) = (panel.as_mut(), last.as_ref()) { if p.shown && !empty(st) { let _ = unsafe { draw(p, st) }; } }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn req(n: usize, only: bool) -> Value {
        json!({ "on": true, "only": only, "corner": "br", "note": "ana entrou",
            "people": (0..n).map(|i| json!({ "id": format!("u{i}"), "name": format!("Pessoa {i}"), "speaking": i % 2 == 0, "color": "#23a55a" })).collect::<Vec<_>>() })
    }
    #[test] fn limita_e_soma_o_resto() { let s = parse(&req(11, false)); assert_eq!(s.rows.len(), MAX_ROWS); assert_eq!(s.note, "ana entrou · +3"); assert_eq!(s.corner, "br"); }
    #[test] fn so_quem_fala() { let s = parse(&req(4, true)); assert!(s.rows.iter().all(|r| r.speaking)); assert_eq!(s.rows.len(), 2); }
    #[test] fn desligado_ou_vazio_esconde() {
        assert!(empty(&parse(&json!({ "on": false, "people": [{ "id": "a", "name": "a" }] }))));
        assert!(empty(&parse(&json!({ "on": true, "only": true, "people": [{ "id": "a", "name": "a", "speaking": false }] }))));
        assert!(!empty(&parse(&json!({ "on": true, "people": [{ "id": "a", "name": "a" }] }))));
    }
    #[test] fn canto_invalido_vira_tl() { assert_eq!(parse(&json!({ "on": true, "corner": "meio" })).corner, "tl"); }
    #[test] fn anel_verde_so_em_quem_fala() {
        let rows = vec![Row { id: "x".into(), name: "x".into(), speaking: true, color: rgb(0x5865f2) }, Row { id: "y".into(), name: "y".into(), speaking: false, color: rgb(0x5865f2) }];
        let l = layout(1.0, 2, 60.0, false);
        let cv = paint(&l, 1.0, &rows, &[], &[], &[]);
        let ring = |i: usize| { let (cx, cy) = row_center(&l, i); let x = (cx + l.av / 2.0 + 2.0) as usize; cv.px[cy as usize * l.w + x] };
        let (a, b) = (ring(0), ring(1));
        assert!(a[1] > a[0] + 0.15, "verde no anel de quem fala: {a:?}");
        assert!(b[1] < b[0] + 0.05, "sem anel em quem está calado: {b:?}");
    }
    #[test] fn avatar_png() {
        use base64::Engine;
        let mut out = Vec::new();
        { let mut e = png::Encoder::new(&mut out, 4, 4); e.set_color(png::ColorType::Rgba); e.set_depth(png::BitDepth::Eight); e.write_header().unwrap().write_image_data(&[200u8; 64]).unwrap(); }
        let b64 = base64::engine::general_purpose::STANDARD.encode(&out);
        assert!(set_avatar(&json!({ "uid": "z", "png": b64 })).is_ok());
        assert!(avatar_px("z", 0.5, 0.5).is_some());
        assert!(set_avatar(&json!({ "uid": "w", "png": "nao-e-png" })).is_err());
    }
}
