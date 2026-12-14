// Tela de entrar: usuário e senha, celular (QR Code), Discord ou Google. Os textos são os do site (public/auth.js).
use std::sync::Arc;

use eframe::egui::{self, Align, Color32, FontId, Layout, RichText, Stroke, StrokeKind, Vec2};

use crate::conta::{Conta, Estado, Pontos, Qr};
use crate::ui::{BG_INPUT, BG_SEC, MUTED, POP_PINK, TEXT, bold, cinza, hero};

const LARGURA: f32 = 360.0;

#[derive(Default)]
pub struct Form {
    usuario: String,
    senha: String,
    mostrar: bool,
    focado: bool,
}

impl Form {
    /// Depois de entrar (ou sair), a senha digitada não fica na memória da tela nem no "desfazer" do campo.
    pub fn limpar(&mut self, ctx: &egui::Context) {
        if !self.senha.is_empty() || self.focado {
            std::mem::take(&mut self.senha).into_bytes().fill(0);
            egui::text_edit::TextEditState::default().store(ctx, egui::Id::new("entrar-senha"));
            self.mostrar = false;
            self.focado = false;
        }
    }
}

fn campo(ui: &mut egui::Ui, nome: &str, id: &str, valor: &mut String, senha: bool, ligado: bool) -> egui::Response {
    let l = ui.label(RichText::new(nome).font(FontId::new(13.0, bold())).color(TEXT));
    ui.add_enabled(
        ligado,
        egui::TextEdit::singleline(valor).id(egui::Id::new(id)).password(senha).margin(egui::Margin::symmetric(12, 10)).desired_width(f32::INFINITY).background_color(BG_INPUT),
    )
    .labelled_by(l.id)
}

fn desenhar_qr(ui: &mut egui::Ui, p: &Pontos) {
    let lado = 228.0;
    let (r, resp) = ui.allocate_exact_size(Vec2::splat(lado), egui::Sense::hover());
    resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Image, true, "QR Code para entrar"));
    let g = ui.painter();
    g.rect_filled(r, 8.0, Color32::WHITE);
    let borda = 4.0; // em quadrinhos: a margem branca que a câmera precisa
    let q = lado / (p.lado as f32 + borda * 2.0);
    for y in 0..p.lado {
        let mut x = 0;
        while x < p.lado {
            let ini = x;
            while x < p.lado && p.preto[y * p.lado + x] {
                x += 1;
            }
            if x > ini {
                let min = r.min + Vec2::new((ini as f32 + borda) * q, (y as f32 + borda) * q);
                g.rect_filled(egui::Rect::from_min_size(min, Vec2::new((x - ini) as f32 * q, q + 0.3)), 0.0, Color32::BLACK);
            }
            x += 1;
        }
    }
}

fn titulo(ui: &mut egui::Ui, t: &str, sub: &str) {
    ui.label(RichText::new(t).font(FontId::new(26.0, bold())).color(TEXT));
    ui.label(RichText::new(sub).color(MUTED));
    ui.add_space(6.0);
}

/// O cartão do meio da janela.
pub fn cartao(ui: &mut egui::Ui, dentro: impl FnOnce(&mut egui::Ui)) {
    // no meio da altura: usa a altura que o cartão teve no quadro anterior
    let id = egui::Id::new("cartao-altura");
    let antes = ui.data(|d| d.get_temp::<f32>(id)).unwrap_or(500.0);
    ui.vertical_centered(|ui| {
        ui.add_space(((ui.available_height() - antes) / 2.0).max(0.0));
        let r = egui::Frame::new().fill(BG_SEC).stroke(Stroke::new(1.0, BG_INPUT)).corner_radius(12.0).inner_margin(egui::Margin::symmetric(28, 22)).show(ui, |ui| {
            ui.set_width(LARGURA);
            ui.with_layout(Layout::top_down(Align::Min), dentro);
        });
        let agora = r.response.rect.height();
        if (agora - antes).abs() > 0.5 {
            ui.data_mut(|d| d.insert_temp(id, agora));
            ui.ctx().request_repaint();
        }
    });
}

pub fn tela(ui: &mut egui::Ui, c: &Arc<Conta>, e: &Estado, f: &mut Form) {
    cartao(ui, |ui| match (&e.qr, &e.externo) {
        (Qr::Fechado, None) => senha(ui, c, e, f),
        (Qr::Fechado, Some(nome)) => {
            titulo(ui, "Continue no navegador", &format!("Entre com o {nome} no navegador que abriu e depois volte para cá."));
            ui.add_space(8.0);
            if cinza(ui, "Cancelar", LARGURA, true).clicked() {
                c.cancelar();
            }
        }
        _ => qr(ui, c, e),
    });
}

fn senha(ui: &mut egui::Ui, c: &Arc<Conta>, e: &Estado, f: &mut Form) {
    titulo(ui, "Entrar no Resenha", "Sua turma está te esperando.");
    if let Some(m) = &e.erro {
        ui.label(RichText::new(m).color(POP_PINK));
    }
    let ligado = !e.ocupado;
    let u = campo(ui, "Nome de usuário", "entrar-usuario", &mut f.usuario, false, ligado);
    if !f.focado {
        f.focado = true;
        u.request_focus();
    }
    let p = campo(ui, "Senha", "entrar-senha", &mut f.senha, !f.mostrar, ligado);
    ui.checkbox(&mut f.mostrar, RichText::new("Mostrar senha").color(MUTED));
    let enter = (u.lost_focus() || p.lost_focus()) && ui.input(|i| i.key_pressed(egui::Key::Enter));
    ui.add_space(4.0);
    if (hero(ui, if e.ocupado { "Entrando…" } else { "Entrar" }, ligado, LARGURA).clicked() || enter) && ligado {
        c.entrar(&f.usuario, f.senha.clone());
    }
    ui.add_space(4.0);
    if cinza(ui, "Entrar com o celular (QR Code)", LARGURA, ligado).clicked() {
        c.abrir_qr();
    }
    ui.horizontal(|ui| {
        let n = e.provedores.len().max(1) as f32;
        let larg = (LARGURA - ui.spacing().item_spacing.x * (n - 1.0)) / n;
        for (id, nome) in &e.provedores {
            if cinza(ui, &format!("Entrar com {nome}"), larg, ligado).clicked() {
                c.abrir_externo(id, nome);
            }
        }
    });
    ui.add_space(4.0);
    ui.horizontal(|ui| {
        ui.hyperlink_to("Criar uma conta", crate::ident::server());
        ui.label(RichText::new("·").color(MUTED));
        ui.hyperlink_to("Esqueceu sua senha?", crate::ident::server());
    });
}

fn qr(ui: &mut egui::Ui, c: &Arc<Conta>, e: &Estado) {
    match &e.qr {
        Qr::Lido(nome) => {
            let ola = if nome.is_empty() { "Código lido!".to_string() } else { format!("Olá, {nome}!") };
            titulo(ui, &ola, "Confirme no celular para entrar.");
        }
        Qr::Parou(m) => {
            titulo(ui, "Entrar com QR Code", m);
            if hero(ui, "Gerar outro QR Code", true, LARGURA).clicked() {
                c.abrir_qr();
            }
        }
        Qr::Aberto(p) => {
            titulo(ui, "Entrar com QR Code", "No celular em que você já entrou no Resenha, abra Você › Entrar no PC com QR Code (ou a câmera) e leia este código.");
            ui.vertical_centered(|ui| desenhar_qr(ui, p));
        }
        _ => titulo(ui, "Entrar com QR Code", "Gerando o código…"),
    }
    ui.add_space(8.0);
    if cinza(ui, "Voltar", LARGURA, true).clicked() {
        c.cancelar();
    }
}

/// O contorno azul de quem navega pelo teclado.
pub fn foco(ui: &egui::Ui, resp: &egui::Response, r: egui::Rect) {
    if resp.has_focus() {
        ui.painter().rect_stroke(r.expand(2.0), 4.0, Stroke::new(2.0, crate::ui::POP_BLUE), StrokeKind::Outside);
    }
}
