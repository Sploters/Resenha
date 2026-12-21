// Janela do Resenha Next (egui sobre wgpu) com o tema Pop/HQ do site: base cinza e plana, amarelo só no destaque
// (borda preta grossa e sombra dura, sem desfoque), azul para ativo, rosa para ao vivo.
// A tela só é redesenhada quando algo acontece (mouse, teclado, bandeja, atualização): nada de animação parada.
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use eframe::egui_wgpu::{self, wgpu};
use eframe::egui::{self, Color32, FontData, FontDefinitions, FontFamily, FontId, RichText, Stroke, StrokeKind, Vec2};
use tray_icon::menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tray_icon::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};

use crate::conexao::Ligacao;
use crate::conta::{Conta, Estado, Tela};
use crate::dados::{Dados, Status};
use crate::{entrar, ident, navegar, update};

pub const POP_Y: Color32 = Color32::from_rgb(0xFF, 0xE4, 0x00);
pub const POP_PINK: Color32 = Color32::from_rgb(0xFF, 0x2E, 0x88);
const AVISO: Color32 = Color32::from_rgb(0xf0, 0xb2, 0x32); // a faixa de conexão do site
pub const POP_BLUE: Color32 = Color32::from_rgb(0x3D, 0x5B, 0xFF);
pub const BG_TERT: Color32 = Color32::from_rgb(0x0f, 0x10, 0x13);
pub const BG_SEC: Color32 = Color32::from_rgb(0x15, 0x16, 0x1a);
pub const BG_PRI: Color32 = Color32::from_rgb(0x1b, 0x1c, 0x21);
pub const BG_INPUT: Color32 = Color32::from_rgb(0x24, 0x26, 0x2c);
pub const TEXT: Color32 = Color32::from_rgb(0xf4, 0xf5, 0xf8);
pub const MUTED: Color32 = Color32::from_rgb(0x9a, 0x9e, 0xa8);
pub(crate) const ICON_PNG: &[u8] = include_bytes!("../icone.png");
const NOTICES: &str = include_str!("../avisos.txt");

#[derive(Clone)]
enum Upd {
    Idle,
    Checking,
    UpToDate,
    Downloading(String, u64, u64),
    Ready(String, PathBuf),
    Failed,
}

struct Shared {
    upd: Mutex<Upd>,
    show: AtomicBool,
    quit: AtomicBool,
    check: AtomicBool,
    dnd: AtomicBool, // clicou em "Não perturbe" na bandeja
}

pub fn run() -> Result<(), String> {
    let mut vp = egui::ViewportBuilder::default()
        .with_title(ident::NAME)
        .with_inner_size([960.0, 640.0])
        .with_min_inner_size([640.0, 440.0]);
    if let Ok(i) = eframe::icon_data::from_png_bytes(ICON_PNG) {
        vp = vp.with_icon(Arc::new(i));
    }
    let mut opts = eframe::NativeOptions { viewport: vp, ..Default::default() };
    // placa de vídeo econômica (num notebook, a integrada: não acorda a dedicada só para desenhar o app) e memória de
    // vídeo pequena. Medido numa janela parada: ~350 MB de memória privada no padrão (alto desempenho) contra o pedido aqui
    let mut setup = egui_wgpu::WgpuSetupCreateNew::without_display_handle();
    setup.power_preference = wgpu::PowerPreference::from_env().unwrap_or(wgpu::PowerPreference::LowPower);
    setup.device_descriptor = Arc::new(|adapter| {
        let base = if adapter.get_info().backend == wgpu::Backend::Gl { wgpu::Limits::downlevel_webgl2_defaults() } else { wgpu::Limits::default() };
        wgpu::DeviceDescriptor {
            label: Some("resenha-next"),
            required_limits: wgpu::Limits { max_texture_dimension_2d: 8192, ..base },
            memory_hints: wgpu::MemoryHints::MemoryUsage,
            ..Default::default()
        }
    });
    opts.wgpu_options.wgpu_setup = egui_wgpu::WgpuSetup::CreateNew(setup);
    eframe::run_native(ident::NAME, opts, Box::new(|cc| Ok(Box::new(App::new(cc))))).map_err(|e| e.to_string())
}

struct App {
    sh: Arc<Shared>,
    conta: Arc<Conta>,
    form: entrar::Form,
    tray: Option<(TrayIcon, CheckMenuItem)>,
    barra: crate::avisos::Barra,
    selo: Option<u32>,     // o número mostrado no ícone da bandeja
    ocupado: Option<bool>, // "Não perturbe" marcado na bandeja
    allow_close: bool,
    hidden_once: bool,
    notices: bool,
    nav: navegar::Nav,
    escondida: bool, // janela só na bandeja: o servidor não precisa mandar a presença de nenhum servidor
    teto: f32,       // maior lado da janela já pedido ao Windows, em pontos
}

/// Maior lado da janela, em pontos: a placa de vídeo não desenha uma tela maior que `lado` pixels (o wgpu fecharia o app).
pub fn teto_da_janela(lado: usize, pontos_por_pixel: f32) -> f32 {
    (lado as f32 / pontos_por_pixel.max(0.25)).floor()
}

pub fn bold() -> FontFamily {
    FontFamily::Name("bold".into())
}

pub fn fonts(ctx: &egui::Context) {
    let mut f = FontDefinitions::default();
    let dir = PathBuf::from(std::env::var_os("WINDIR").unwrap_or_else(|| "C:\\Windows".into())).join("Fonts");
    let mut bold_list = Vec::new();
    // Segoe UI do próprio Windows (lida do sistema, não vai junto no app); sem ela, a fonte padrão do egui
    if let Ok(b) = std::fs::read(dir.join("segoeui.ttf")) {
        f.font_data.insert("segoe".into(), Arc::new(FontData::from_owned(b)));
        f.families.entry(FontFamily::Proportional).or_default().insert(0, "segoe".into());
    }
    if let Ok(b) = std::fs::read(dir.join("segoeuib.ttf")) {
        f.font_data.insert("segoe-b".into(), Arc::new(FontData::from_owned(b)));
        bold_list.push("segoe-b".to_string());
    }
    if let Ok(b) = std::fs::read(dir.join("seguiemj.ttf")) {
        f.font_data.insert("emoji".into(), Arc::new(FontData::from_owned(b)));
        f.families.entry(FontFamily::Proportional).or_default().push("emoji".into());
    }
    bold_list.extend(f.families.get(&FontFamily::Proportional).cloned().unwrap_or_default());
    f.families.insert(bold(), bold_list);
    ctx.set_fonts(f);
}

pub fn theme(ctx: &egui::Context) {
    let mut v = egui::Visuals::dark();
    v.panel_fill = BG_PRI;
    v.window_fill = BG_SEC;
    v.extreme_bg_color = BG_INPUT;
    v.override_text_color = Some(TEXT);
    v.hyperlink_color = POP_Y;
    v.selection.bg_fill = POP_BLUE;
    v.widgets.inactive.bg_fill = BG_INPUT;
    v.widgets.inactive.weak_bg_fill = BG_INPUT;
    v.widgets.hovered.weak_bg_fill = Color32::from_rgb(0x2c, 0x2f, 0x36);
    v.widgets.active.weak_bg_fill = Color32::from_rgb(0x2c, 0x2f, 0x36);
    ctx.set_visuals(v);
    ctx.global_style_mut(|s| s.spacing.item_spacing = Vec2::new(8.0, 10.0));
}

/// O ícone da bandeja, com o número de não lidas (etapa 4) quando há.
fn tray_icon_rgba(n: u32) -> Option<tray_icon::Icon> {
    let img = image::load_from_memory_with_format(ICON_PNG, image::ImageFormat::Png).ok()?;
    let mut small = img.resize_exact(32, 32, image::imageops::FilterType::Lanczos3).to_rgba8().into_raw();
    if n > 0 {
        crate::avisos::selo(&mut small, 32, n, 9.0);
    }
    tray_icon::Icon::from_rgba(small, 32, 32).ok()
}

fn tray(sh: &Arc<Shared>, ctx: &egui::Context) -> Option<(TrayIcon, CheckMenuItem)> {
    let menu = Menu::new();
    let open = MenuItem::new("Abrir o Resenha Next", true, None);
    let dnd = CheckMenuItem::new("Não perturbe", true, false, None);
    let check = MenuItem::new("Procurar atualização", true, None);
    let quit = MenuItem::new("Sair", true, None);
    menu.append_items(&[&open, &dnd, &check, &PredefinedMenuItem::separator(), &quit]).ok()?;
    let (open_id, dnd_id, check_id, quit_id) = (open.id().clone(), dnd.id().clone(), check.id().clone(), quit.id().clone());
    let t = TrayIconBuilder::new()
        .with_menu(Box::new(menu))
        .with_tooltip(ident::NAME)
        .with_icon(tray_icon_rgba(0)?)
        .build()
        .ok()?;
    {
        let (sh, ctx) = (sh.clone(), ctx.clone());
        TrayIconEvent::set_event_handler(Some(move |e: TrayIconEvent| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                sh.show.store(true, Ordering::SeqCst);
                ctx.request_repaint();
            }
        }));
    }
    {
        let (sh, ctx) = (sh.clone(), ctx.clone());
        MenuEvent::set_event_handler(Some(Arc::new(move |e: MenuEvent| {
            if e.id == open_id {
                sh.show.store(true, Ordering::SeqCst);
            } else if e.id == dnd_id {
                sh.dnd.store(true, Ordering::SeqCst);
            } else if e.id == check_id {
                sh.show.store(true, Ordering::SeqCst);
                sh.check.store(true, Ordering::SeqCst);
            } else if e.id == quit_id {
                sh.quit.store(true, Ordering::SeqCst);
            }
            ctx.request_repaint();
        })));
    }
    Some((t, dnd))
}

// procura atualização 5 s depois de abrir, a cada 6 h e quando a pessoa pede; baixa e confere sozinha
fn updater(sh: Arc<Shared>, ctx: egui::Context) {
    std::thread::spawn(move || {
        let mut wait = Duration::from_secs(5);
        loop {
            let mut waited = Duration::ZERO;
            while waited < wait && !sh.check.swap(false, Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(500));
                waited += Duration::from_millis(500);
            }
            wait = Duration::from_secs(6 * 3600);
            if matches!(*sh.upd.lock().unwrap(), Upd::Ready(..) | Upd::Downloading(..)) {
                continue;
            }
            let set = |u: Upd| {
                *sh.upd.lock().unwrap() = u;
                ctx.request_repaint();
            };
            set(Upd::Checking);
            let r = update::check().and_then(|info| match info {
                None => Ok(None),
                Some(info) => {
                    set(Upd::Downloading(info.version.clone(), 0, info.size));
                    let last = std::cell::Cell::new(0u64);
                    let p = update::download(&info, &|n| {
                        if n - last.get() > info.size / 50 || n == info.size {
                            last.set(n);
                            *sh.upd.lock().unwrap() = Upd::Downloading(info.version.clone(), n, info.size);
                            ctx.request_repaint();
                        }
                    })?;
                    Ok(Some((info.version, p)))
                }
            });
            match r {
                Ok(None) => set(Upd::UpToDate),
                Ok(Some((v, p))) => {
                    crate::log::line(&format!("atualização {v} baixada e conferida"));
                    set(Upd::Ready(v, p));
                }
                Err(e) => {
                    crate::log::line(&format!("atualização: {e}"));
                    set(Upd::Failed);
                }
            }
        }
    });
}

impl App {
    fn new(cc: &eframe::CreationContext<'_>) -> Self {
        fonts(&cc.egui_ctx);
        theme(&cc.egui_ctx);
        let sh = Arc::new(Shared { upd: Mutex::new(Upd::Idle), show: AtomicBool::new(false), quit: AtomicBool::new(false), check: AtomicBool::new(false), dnd: AtomicBool::new(false) });
        let t = tray(&sh, &cc.egui_ctx);
        {
            let (a, b) = (sh.clone(), sh.clone());
            let (ca, cb) = (cc.egui_ctx.clone(), cc.egui_ctx.clone());
            crate::win::listen(
                move || {
                    a.show.store(true, Ordering::SeqCst);
                    ca.request_repaint();
                },
                move || {
                    b.quit.store(true, Ordering::SeqCst);
                    cb.request_repaint();
                },
            );
        }
        updater(sh.clone(), cc.egui_ctx.clone());
        let conta = {
            let (a, b) = (cc.egui_ctx.clone(), cc.egui_ctx.clone());
            Conta::nova(
                move || a.request_repaint(),
                move |u| {
                    b.open_url(egui::OpenUrl::new_tab(u));
                    b.request_repaint();
                },
            )
        };
        conta.abrir();
        // a janela do app, para o número no botão da barra de tarefas
        let janela = {
            use raw_window_handle::{HasWindowHandle, RawWindowHandle};
            cc.window_handle().ok().and_then(|h| match h.as_raw() {
                RawWindowHandle::Win32(w) => Some(w.hwnd.get()),
                _ => None,
            })
        };
        App { sh, conta, form: entrar::Form::default(), tray: t, barra: crate::avisos::Barra::nova(janela), selo: None, ocupado: None, allow_close: false, hidden_once: false, notices: false, nav: navegar::Nav::default(), escondida: false, teto: 0.0 }
    }

    fn restart_to_update(&mut self, ctx: &egui::Context, setup: &PathBuf) {
        match update::apply(setup, true) {
            Ok(()) => {
                self.allow_close = true;
                ctx.send_viewport_cmd(egui::ViewportCommand::Close);
            }
            Err(e) => {
                crate::log::line(&format!("atualização: {e}"));
                *self.sh.upd.lock().unwrap() = Upd::Failed;
            }
        }
    }
}

/// O botão de destaque do Pop: amarelo, texto preto, borda preta de 2 px e sombra dura de 4 px (no máximo 1 por tela).
/// `largura`: a mínima (0 = só o texto).
pub fn hero(ui: &mut egui::Ui, text: &str, enabled: bool, largura: f32) -> egui::Response {
    let galley = ui.painter().layout_no_wrap(text.to_owned(), FontId::new(15.0, bold()), Color32::BLACK);
    let size = (galley.size() + Vec2::new(36.0, 20.0)).max(Vec2::new(largura - 6.0, 0.0));
    let (rect, resp) = ui.allocate_exact_size(size + Vec2::splat(6.0), if enabled { egui::Sense::click() } else { egui::Sense::hover() });
    resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, enabled, text));
    let down = enabled && resp.is_pointer_button_down_on();
    let hover = enabled && resp.hovered();
    let (off, sh) = if down { (2.0, 2.0) } else if hover { (-1.0, 5.0) } else { (0.0, 4.0) };
    let r = egui::Rect::from_min_size(rect.min + Vec2::splat(1.0 + off), size);
    let p = ui.painter();
    p.rect_filled(r.translate(Vec2::splat(sh)), 0.0, Color32::BLACK);
    p.rect(r, 0.0, if enabled { POP_Y } else { Color32::from_rgb(0x8a, 0x86, 0x6a) }, Stroke::new(2.0, Color32::BLACK), StrokeKind::Inside);
    p.galley(r.center() - galley.size() / 2.0, galley, Color32::BLACK);
    entrar::foco(ui, &resp, r);
    if hover {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    resp
}

/// O botão comum: cinza e plano.
pub fn cinza(ui: &mut egui::Ui, text: &str, largura: f32, enabled: bool) -> egui::Response {
    ui.allocate_ui_with_layout(Vec2::new(largura, 40.0), egui::Layout::centered_and_justified(egui::Direction::TopDown), |ui| {
        ui.add_enabled(enabled, egui::Button::new(RichText::new(text).color(TEXT)).fill(BG_INPUT).corner_radius(8.0))
    })
    .inner
}

/// Pedido do chat que pode sair agora: "lido" só com a janela à vista e em foco; os outros saem sempre.
pub fn deixar_pedido(a: &crate::chat::Acao, em_foco: bool) -> bool {
    em_foco || !matches!(a, crate::chat::Acao::Lido(_))
}

/// Faixa no topo enquanto a conexão está caída (a mesma do site). `do_pc`: abriu sem internet, com o que ficou guardado
/// neste PC. Devolve se a pessoa pediu para tentar agora.
pub fn faixa(ui: &mut egui::Ui, l: Ligacao, do_pc: bool) -> bool {
    let t = match l {
        Ligacao::Caida if do_pc => "Sem conexão. Mostrando o que ficou guardado neste PC.",
        Ligacao::Caida => "Conexão perdida. Reconectando…",
        Ligacao::Reiniciando => "Servidor atualizando. Volta em alguns segundos…",
        Ligacao::Conectando | Ligacao::Ligada => return false,
    };
    let preto = |t: &str| RichText::new(t).font(FontId::new(14.0, bold())).color(Color32::BLACK);
    egui::Frame::new().fill(AVISO).inner_margin(egui::Margin::symmetric(12, 6)).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal_wrapped(|ui| {
            ui.label(preto(t));
            l == Ligacao::Caida && ui.link(preto("Tentar agora").underline()).clicked()
        })
        .inner
    })
    .inner
}

fn quantos(n: usize, um: &str, varios: &str) -> String {
    format!("{n} {}", if n == 1 { um } else { varios })
}

/// O que a conexão já trouxe da conta, numa linha.
fn resumo(d: &Dados) -> String {
    let online = d.amigos().filter(|p| p.status != Status::Offline).count();
    let novas: usize = d.nao_lidas.values().map(|u| u.quantas as usize).sum();
    [
        quantos(d.servidores.len(), "servidor", "servidores"),
        quantos(online, "amigo online", "amigos online"),
        quantos(novas, "mensagem não lida", "mensagens não lidas"),
        quantos(d.voz.len(), "pessoa em chamada", "pessoas em chamada"),
    ]
    .join(" · ")
}

fn mb(n: u64) -> String {
    format!("{:.1}", n as f64 / 1048576.0).replace('.', ",")
}

impl eframe::App for App {
    fn on_exit(&mut self) {
        self.conta.fechar(); // QR Code ou Discord esperando: encerra o pedido no servidor
    }

    fn logic(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        self.logica(ctx);
    }

    fn ui(&mut self, ui: &mut egui::Ui, frame: &mut eframe::Frame) {
        self.tela(ui, frame);
    }
}

impl App {
    /// Etapa 4: o número nos ícones, "Não perturbe" da bandeja, a barra de tarefas piscando e o clique na notificação.
    fn avisos(&mut self, ctx: &egui::Context) {
        let Some(c) = self.conta.conexao() else { return self.numero(0) };
        c.em_foco(ctx.input(|i| i.focused) && !self.escondida);
        let (n, ocupado) = c.ver(|d| (crate::avisos::total(d), d.pessoas.get(&d.eu).is_some_and(|p| p.status == Status::Ocupado)));
        self.numero(n);
        if self.ocupado != Some(ocupado) {
            self.ocupado = Some(ocupado);
            if let Some((_, item)) = &self.tray {
                item.set_checked(ocupado);
            }
        }
        if self.sh.dnd.swap(false, Ordering::SeqCst) {
            c.mudar_status(if ocupado { "online" } else { "dnd" });
            self.ocupado = None; // a marca volta ao status de verdade quando ele mudar
        }
        if c.atencao() {
            ctx.send_viewport_cmd(egui::ViewportCommand::RequestUserAttention(egui::viewport::UserAttentionType::Informational));
        }
        if let Some((g, canal)) = c.pedido_de_abrir() {
            self.nav.abrir(g.as_deref(), &canal);
            self.sh.show.store(true, Ordering::SeqCst);
        }
    }

    fn numero(&mut self, n: u32) {
        if self.selo != Some(n) {
            self.selo = Some(n);
            if let Some((t, _)) = &self.tray {
                let _ = t.set_icon(tray_icon_rgba(n));
                let _ = t.set_tooltip(Some(match n {
                    0 => ident::NAME.to_string(),
                    1 => format!("{}: 1 mensagem não lida", ident::NAME),
                    _ => format!("{}: {n} mensagens não lidas", ident::NAME),
                }));
            }
        }
        if self.barra.mostrado != Some(n) && !self.escondida {
            self.barra.numero(n);
        }
    }

    fn logica(&mut self, ctx: &egui::Context) {
        // janela muito alta ou larga (ou a escala da tela mudou): o Windows não deixa passar do que a placa desenha
        let teto = teto_da_janela(ctx.input(|i| i.max_texture_side), ctx.pixels_per_point());
        if teto != self.teto {
            self.teto = teto;
            ctx.send_viewport_cmd(egui::ViewportCommand::MaxInnerSize(egui::Vec2::splat(teto)));
        }
        self.avisos(ctx);
        if self.sh.show.swap(false, Ordering::SeqCst) {
            self.escondida = false;
            self.barra.mostrado = None; // o botão da barra de tarefas volta sem o número: põe de novo
            ctx.send_viewport_cmd(egui::ViewportCommand::Visible(true));
            ctx.send_viewport_cmd(egui::ViewportCommand::Minimized(false));
            ctx.send_viewport_cmd(egui::ViewportCommand::Focus);
        }
        if self.sh.quit.swap(false, Ordering::SeqCst) {
            self.allow_close = true;
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
        }
        // fechar a janela deixa o app na bandeja (como o app atual); sair é pela bandeja
        if ctx.input(|i| i.viewport().close_requested()) && !self.allow_close {
            ctx.send_viewport_cmd(egui::ViewportCommand::CancelClose);
            ctx.send_viewport_cmd(egui::ViewportCommand::Visible(false));
            self.escondida = true;
            if let Some(c) = self.conta.conexao() {
                c.olhar(None, None);
            }
            if !self.hidden_once {
                self.hidden_once = true;
                crate::log::line("janela fechada: o app continua na bandeja");
            }
        }
    }

    fn tela(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let e = self.conta.ver();
        if let Tela::Dentro(nome) = &e.tela {
            self.form.limpar(ui.ctx());
            return self.inicio(ui, &e, nome.as_deref());
        }
        egui::Panel::bottom("rodape").exact_size(44.0).show_separator_line(false).frame(egui::Frame::new().fill(BG_TERT).inner_margin(12.0)).show(ui, |ui| self.rodape(ui));
        egui::CentralPanel::default().frame(egui::Frame::new().fill(BG_TERT).inner_margin(16.0)).show(ui, |ui| {
            egui::ScrollArea::vertical().show(ui, |ui| match &e.tela {
                Tela::Entrar => entrar::tela(ui, &self.conta, &e, &mut self.form),
                Tela::SemConexao(m) => entrar::cartao(ui, |ui| {
                    ui.label(RichText::new("Sem conexão").font(FontId::new(26.0, bold())));
                    ui.label(RichText::new(m).color(MUTED));
                    ui.label(RichText::new("Você continua na sua conta. O app tenta de novo sozinho.").color(MUTED));
                    if hero(ui, "Tentar agora", true, 360.0).clicked() {
                        self.conta.tentar_agora();
                    }
                    if cinza(ui, "Sair da conta", 360.0, true).clicked() {
                        self.conta.sair();
                    }
                }),
                _ => entrar::cartao(ui, |ui| {
                    ui.label(RichText::new("Entrando…").color(MUTED));
                }),
            });
        });
    }
}

impl App {
    /// Versão e atualização, embaixo da tela de entrar.
    fn rodape(&mut self, ui: &mut egui::Ui) {
        let ctx = ui.ctx().clone();
        let u = self.sh.upd.lock().unwrap().clone();
        ui.horizontal(|ui| {
            ui.label(RichText::new(format!("{} · prévia {}", ident::NAME, ident::VERSION)).color(MUTED));
            ui.label(RichText::new("·").color(MUTED));
            match u {
                Upd::Ready(v, p) => {
                    if ui.link(format!("Reiniciar e atualizar para a {v}")).clicked() {
                        self.restart_to_update(&ctx, &p);
                    }
                }
                Upd::Checking => {
                    ui.label(RichText::new("Procurando atualização…").color(MUTED));
                }
                Upd::Downloading(v, n, t) => {
                    ui.label(RichText::new(format!("Baixando a {v}: {} de {} MB…", mb(n), mb(t))).color(MUTED));
                }
                _ => {
                    if ui.link("Procurar atualização").clicked() {
                        self.sh.check.store(true, Ordering::SeqCst);
                    }
                }
            }
        });
    }

    fn inicio(&mut self, ui: &mut egui::Ui, e: &Estado, nome: Option<&str>) {
        let ctx = ui.ctx().clone();
        let conexao = self.conta.conexao();
        let ligacao = conexao.as_ref().map_or(Ligacao::Caida, |c| c.ligacao());
        if matches!(ligacao, Ligacao::Caida | Ligacao::Reiniciando) {
            let tentar = egui::Panel::top("conexao").show_separator_line(false).frame(egui::Frame::new()).show(ui, |ui| faixa(ui, ligacao, conexao.as_ref().is_some_and(|c| c.ver(|d| d.do_pc)))).inner;
            if let (true, Some(c)) = (tentar, &conexao) {
                c.tentar_agora();
            }
        }
        if let Some(m) = &e.erro {
            egui::Panel::top("erro").show_separator_line(false).frame(egui::Frame::new().fill(BG_SEC).inner_margin(egui::Margin::symmetric(12, 6))).show(ui, |ui| {
                ui.label(RichText::new(m).color(POP_PINK));
            });
        }
        // servidores, canais, conversas, amigos e chat (navegar.rs); os dados ficam presos só enquanto desenha
        self.nav.voz = conexao.as_ref().map(|c| c.painel_voz()).unwrap_or_default();
        let nav = &mut self.nav;
        let (sobre, aberto) = match &conexao {
            Some(c) => c.ver(|d| (navegar::tela(ui, d, nav), nav.canal_aberto(d))),
            None => (navegar::tela(ui, &Dados::default(), nav), None),
        };
        match &conexao {
            Some(c) => {
                let visivel = !self.escondida;
                c.olhar(if visivel { self.nav.servidor() } else { None }, if visivel { aberto.as_deref() } else { None });
                // pedidos do chat; "lido" só com a janela à vista e em foco
                let em_foco = visivel && ctx.input(|i| i.viewport().focused.unwrap_or(true));
                for a in self.nav.acoes.drain(..) {
                    if deixar_pedido(&a, em_foco) {
                        c.fazer(a);
                    }
                }
            }
            None => self.nav.acoes.clear(),
        }
        if !sobre {
            return;
        }
        // o nome de verdade chega com a conexão (quem entrou pelo Discord ou Google não digitou nenhum)
        let vivo = conexao.as_ref().and_then(|c| c.ver(|d| d.pessoas.get(&d.eu).map(|p| (p.nome.clone(), resumo(d)))));
        let nome = vivo.as_ref().map(|v| v.0.as_str()).or(nome);
        egui::CentralPanel::default().frame(egui::Frame::new().fill(BG_PRI).inner_margin(32.0)).show(ui, |ui| {
            egui::ScrollArea::vertical().show(ui, |ui| {
                ui.set_max_width(620.0);
                ui.label(RichText::new(ident::NAME).font(FontId::new(32.0, bold())).color(TEXT));
                ui.horizontal(|ui| {
                    egui::Frame::new().fill(BG_INPUT).corner_radius(4.0).inner_margin(egui::Margin::symmetric(8, 2)).show(ui, |ui| {
                        ui.label(RichText::new("PRÉVIA").font(FontId::new(12.0, bold())).color(TEXT));
                    });
                    ui.label(RichText::new(format!("versão {}", ident::VERSION)).color(MUTED));
                });
                ui.add_space(4.0);
                ui.label(match nome {
                    Some(n) => format!("Você entrou como {n}."),
                    None => "Você entrou na sua conta.".into(),
                });
                ui.label(RichText::new(vivo.as_ref().map_or("Conectando…", |v| v.1.as_str())).color(MUTED));
                ui.label(
                    "Este é o app novo de PC do Resenha, feito em Rust, sem navegador por dentro. Os servidores, os canais, \
                     os amigos, o chat e a voz nas salas já funcionam; a transmissão de tela e os clipes chegam nas próximas versões, \
                     pela atualização automática.",
                );
                if cinza(ui, "Sair da conta", 160.0, true).clicked() {
                    self.conta.sair();
                }
                ui.label(RichText::new("O app atual do Resenha continua instalado e funcionando ao lado, sem mudar nada.").color(MUTED));
                ui.add_space(12.0);
                egui::Frame::new().fill(BG_SEC).corner_radius(10.0).inner_margin(20.0).show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    ui.label(RichText::new("Atualização").font(FontId::new(18.0, bold())));
                    let u = self.sh.upd.lock().unwrap().clone();
                    let status = match &u {
                        Upd::Idle => "Procura sozinha poucos segundos depois de abrir e a cada 6 horas.".to_string(),
                        Upd::Checking => "Procurando…".into(),
                        Upd::UpToDate => format!("Você está na versão mais nova ({}).", ident::VERSION),
                        Upd::Downloading(v, n, t) => format!("Baixando a versão {v}: {} de {} MB…", mb(*n), mb(*t)),
                        Upd::Ready(v, _) => format!("A versão {v} foi baixada e conferida. Reinicie para usar."),
                        // o detalhe técnico fica só no registro (app.log)
                        Upd::Failed => "Não deu para atualizar agora. Tento de novo mais tarde.".into(),
                    };
                    ui.label(RichText::new(status).color(if matches!(u, Upd::Failed) { POP_PINK } else { TEXT }));
                    ui.add_space(6.0);
                    match u {
                        Upd::Ready(_, p) => {
                            if hero(ui, "Reiniciar e atualizar", true, 0.0).clicked() {
                                self.restart_to_update(&ctx, &p);
                            }
                        }
                        Upd::Checking | Upd::Downloading(..) => {
                            hero(ui, "Procurar atualização", false, 0.0);
                        }
                        _ => {
                            if hero(ui, "Procurar atualização", true, 0.0).clicked() {
                                self.sh.check.store(true, Ordering::SeqCst);
                            }
                        }
                    }
                });
                ui.add_space(12.0);
                ui.label(RichText::new("Fechar a janela deixa o app na bandeja, perto do relógio. Para sair, clique com o botão direito no ícone e escolha Sair.").color(MUTED));
                ui.horizontal(|ui| {
                    ui.hyperlink_to("Abrir o resenha.io", "https://resenha.io");
                    ui.label(RichText::new("·").color(MUTED));
                    if ui.link(if self.notices { "Esconder as licenças" } else { "Licenças de código aberto" }).clicked() {
                        self.notices = !self.notices;
                    }
                });
                if self.notices {
                    egui::Frame::new().fill(BG_SEC).corner_radius(10.0).inner_margin(16.0).show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.label(RichText::new(NOTICES).font(FontId::monospace(12.0)).color(MUTED));
                    });
                }
            });
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resumo_da_conta() {
        assert_eq!(resumo(&Dados::default()), "0 servidores · 0 amigos online · 0 mensagens não lidas · 0 pessoas em chamada");
        assert_eq!(quantos(1, "servidor", "servidores"), "1 servidor");
    }

    #[test]
    fn janela_nao_passa_do_que_a_placa_desenha() {
        assert_eq!(teto_da_janela(8192, 1.0), 8192.0);
        assert_eq!(teto_da_janela(8192, 1.5), 5461.0);
        assert!(teto_da_janela(8192, 2.0) * 2.0 <= 8192.0);
    }
}
