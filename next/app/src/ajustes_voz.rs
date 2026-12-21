// Etapa 3b: ajustes da voz (o botão "Ajustes" do painel da chamada): microfone, alto-falante, como falar (pela voz ou
// apertando uma tecla, que vale dentro do jogo) e supressão de ruído. Ficam no PC (preferencias.rs) e valem na hora,
// também no meio da chamada. A lista de aparelhos é lida noutra linha de execução (o Windows demora para listar).
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use eframe::egui::{self, FontId, RichText};

use crate::chat::Acao;
use crate::preferencias::{self, Falar};
use crate::som::preso;
use crate::ui::{MUTED, POP_Y, bold};
use crate::voz::Pedido;

type Lista = Vec<(String, String)>;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Captura {
    #[default]
    Nao,
    /// esperando soltar o que está apertado (o próprio clique no botão)
    Soltando,
    Esperando,
}

#[derive(Default)]
pub struct Ajustes {
    pub aberto: bool,
    aparelhos: Arc<Mutex<Option<(Lista, Lista)>>>,
    capturar: Captura,
}

impl Ajustes {
    pub fn abrir(&mut self) {
        self.aberto = true;
        *preso(&self.aparelhos) = None;
        let a = self.aparelhos.clone();
        let corpo = move || {
            let l = if cfg!(test) { (Vec::new(), Vec::new()) } else { crate::som::listar() };
            *preso(&a) = Some(l);
        };
        if let Err(e) = thread::Builder::new().name("aparelhos".into()).spawn(corpo) {
            crate::log::line(&format!("voz: {e}"));
        }
    }
}

/// A janela, se aberta. O que muda vai para o arquivo e, por um pedido, para a chamada.
pub fn janela(ctx: &egui::Context, a: &mut Ajustes, acoes: &mut Vec<Acao>) {
    if !a.aberto {
        return;
    }
    let mut aberto = true;
    egui::Window::new("Ajustes de voz")
        .open(&mut aberto)
        .collapsible(false)
        .resizable(false)
        .default_width(380.0)
        .anchor(egui::Align2::CENTER_CENTER, [0.0, 0.0])
        .show(ctx, |ui| conteudo(ui, a, acoes));
    if !aberto {
        a.aberto = false;
        a.capturar = Captura::Nao;
    }
}

fn escolher(ui: &mut egui::Ui, id: &str, valor: &mut Option<String>, lista: Option<&Lista>) {
    let atual = match valor.as_deref() {
        None => "Padrão do Windows".to_string(),
        Some(v) => lista.and_then(|l| l.iter().find(|(i, _)| i == v).map(|(_, n)| n.clone())).unwrap_or_else(|| "O escolhido (desligado agora: usa o padrão)".into()),
    };
    egui::ComboBox::from_id_salt(id).width(ui.available_width()).selected_text(atual).show_ui(ui, |ui| {
        ui.selectable_value(valor, None, "Padrão do Windows");
        match lista {
            None => {
                ui.label(RichText::new("Procurando os aparelhos…").color(MUTED));
            }
            Some(l) => {
                for (i, n) in l {
                    ui.selectable_value(valor, Some(i.clone()), n.as_str());
                }
            }
        }
    });
}

fn titulo(ui: &mut egui::Ui, t: &str) {
    ui.add_space(6.0);
    ui.label(RichText::new(t).font(FontId::new(13.0, bold())));
}

fn conteudo(ui: &mut egui::Ui, a: &mut Ajustes, acoes: &mut Vec<Acao>) {
    let antes = preferencias::ler();
    let mut p = antes.clone();
    let lista = preso(&a.aparelhos).clone();
    titulo(ui, "Microfone");
    escolher(ui, "voz-microfone", &mut p.microfone, lista.as_ref().map(|l| &l.0));
    titulo(ui, "Alto-falante ou fone");
    escolher(ui, "voz-saida", &mut p.saida, lista.as_ref().map(|l| &l.1));

    titulo(ui, "Como falar");
    let mut com_tecla = matches!(p.falar, Falar::Tecla(_)) || a.capturar != Captura::Nao;
    let antes_tecla = com_tecla;
    ui.radio_value(&mut com_tecla, false, "Pela voz (o microfone fica aberto)");
    ui.radio_value(&mut com_tecla, true, "Apertando uma tecla (vale também dentro do jogo)");
    if com_tecla != antes_tecla {
        if com_tecla {
            a.capturar = Captura::Soltando; // ainda sem tecla: escolhe agora
        } else {
            a.capturar = Captura::Nao;
            p.falar = Falar::Voz;
        }
    }
    if com_tecla {
        match (a.capturar, p.falar) {
            (Captura::Nao, Falar::Tecla(vk)) => {
                ui.horizontal(|ui| {
                    ui.label(format!("Tecla: {}", crate::tecla::nome(vk)));
                    if ui.button("Trocar tecla").clicked() {
                        a.capturar = Captura::Soltando;
                    }
                });
            }
            _ => {
                ui.label(RichText::new("Aperte a tecla ou o botão do mouse para falar… (Esc cancela)").color(POP_Y));
                if !cfg!(test) {
                    capturar(a, &mut p);
                }
                ui.ctx().request_repaint_after(Duration::from_millis(16));
            }
        }
    }

    titulo(ui, "Barulho de fundo");
    ui.checkbox(&mut p.ruido, "Supressão de ruído (tira teclado, ventilador e barulho da rua)");
    ui.add_space(4.0);
    ui.label(RichText::new("O volume de cada pessoa: clique com o botão direito no nome dela na sala.").color(MUTED).size(12.0));
    if p != antes {
        preferencias::mudar(|x| *x = p);
        acoes.push(Acao::Voz(Pedido::Ajustes));
    }
}

/// Escolhendo a tecla de falar: espera soltar o clique, depois pega a primeira apertada. Esc cancela.
fn capturar(a: &mut Ajustes, p: &mut preferencias::Prefs) {
    if crate::tecla::esc() {
        a.capturar = Captura::Nao;
        return;
    }
    match a.capturar {
        Captura::Soltando if crate::tecla::alguma().is_none() => a.capturar = Captura::Esperando,
        Captura::Esperando => {
            if let Some(vk) = crate::tecla::alguma() {
                p.falar = Falar::Tecla(vk);
                a.capturar = Captura::Nao;
            }
        }
        _ => {}
    }
}
