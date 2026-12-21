// Fotos das telas, sem abrir janela (o CI junta as imagens num artefato): para conferir o visual sem ocupar o PC de ninguém.
//   cargo test --release -- --ignored fotos      (grava em RESENHA_NEXT_FOTOS ou na pasta temporária)
use std::path::PathBuf;

use eframe::egui::{self, Vec2};

use crate::conexao::Ligacao;
use crate::conta::{Conta, Estado, Qr, Tela, pontos};
use crate::navegar::{self, Nav, Vista};
use crate::{entrar, ui};

fn foto(nome: &str, tam: Vec2, mut f: impl FnMut(&mut egui::Ui)) {
    let pasta = std::env::var_os("RESENHA_NEXT_FOTOS").map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("resenha-next-fotos"));
    std::fs::create_dir_all(&pasta).unwrap();
    let mut pronto = false;
    let mut h = egui_kittest::Harness::builder().with_size(tam).wgpu().build_ui(move |u| {
        if !pronto {
            pronto = true;
            ui::fonts(u.ctx());
            ui::theme(u.ctx());
            return u.ctx().request_repaint(); // as fontes valem no quadro seguinte
        }
        egui::CentralPanel::default().frame(egui::Frame::new().fill(ui::BG_TERT).inner_margin(16.0)).show(u, |u| f(u));
    });
    h.run_steps(6);
    let img = h.render().expect("desenhar");
    image::save_buffer(pasta.join(format!("{nome}.png")), img.as_raw(), img.width(), img.height(), image::ExtendedColorType::Rgba8).unwrap();
}

#[test]
#[ignore]
fn fotos() {
    let base = || Estado { provedores: vec![("discord".into(), "Discord".into()), ("google".into(), "Google".into())], ..Estado::novo(Tela::Entrar) };
    let qr = pontos("https://resenha.io/qr/abcdefghijklmnopqrstuvwxyz012345").unwrap();
    let grande = Vec2::new(960.0, 640.0);
    for (nome, tam, e) in [
        ("entrar", grande, base()),
        ("entrar-menor", Vec2::new(640.0, 440.0), base()),
        ("entrar-erro", grande, Estado { erro: Some("Usuário ou senha inválidos".into()), ..base() }),
        ("entrar-ocupado", grande, Estado { ocupado: true, ..base() }),
        ("entrar-qr", grande, Estado { qr: Qr::Aberto(qr), ..base() }),
        ("entrar-qr-lido", grande, Estado { qr: Qr::Lido("Ana".into()), ..base() }),
        ("entrar-qr-expirou", grande, Estado { qr: Qr::Parou("O QR Code expirou. Por segurança, ele vale só 2 minutos.".into()), ..base() }),
        ("entrar-navegador", grande, Estado { externo: Some("Discord".into()), ..base() }),
    ] {
        let (c, mut form) = (Conta::nova(|| {}, |_| {}), entrar::Form::default());
        foto(nome, tam, move |u| {
            egui::ScrollArea::vertical().show(u, |u| entrar::tela(u, &c, &e, &mut form));
        });
    }
    // N1c: servidores, canais, conversas e amigos, com a conta de exemplo dos testes de navegar.rs
    let d = crate::navegar::tests::exemplo();
    for (nome, tam, vista) in [
        ("inicio-amigos", grande, Vista::Amigos),
        ("inicio-conversa", grande, Vista::Conversa("30".into())),
        ("servidor-canais", grande, Vista::Servidor("10".into())),
        ("servidor-menor", Vec2::new(640.0, 440.0), Vista::Servidor("10".into())),
        ("servidor-sem-canais", grande, Vista::Servidor("11".into())),
        ("servidor-privado", grande, Vista::Servidor("12".into())),
        ("servidor-privado-menor", Vec2::new(640.0, 440.0), Vista::Servidor("12".into())),
        ("amigos-pendentes", grande, Vista::Amigos),
    ] {
        let (d, mut nav) = (d.clone(), Nav::default());
        nav.vista = vista;
        if nome == "amigos-pendentes" {
            nav.aba = navegar::Aba::Pendentes;
        }
        let mut pronta = false;
        foto(nome, tam, move |u| {
            if !std::mem::replace(&mut pronta, true) {
                nav.chat.imagens.por(u.ctx(), "/thumbs/0123456789abcdef01234567.png?s=400", [480, 270], egui::Color32::from_rgb(0x3d, 0x5b, 0xff));
            }
            navegar::tela(u, &d, &mut nav);
        });
    }
    foto("faixa-conexao", Vec2::new(960.0, 160.0), |u| {
        ui::faixa(u, Ligacao::Caida, false);
        ui::faixa(u, Ligacao::Caida, true);
        ui::faixa(u, Ligacao::Reiniciando, false);
    });
}
