// N1d: a tela do chat (lista de mensagens e caixa de escrever), desenhada com o que a conexão guarda (chat.rs).
// A lista só desenha as mensagens à vista; as outras ocupam a altura medida da última vez que apareceram.
// O que precisa da rede vira um pedido (chat::Acao), feito pela conexão depois de desenhar.
use std::collections::{HashMap, HashSet};
use std::time::Duration;

use eframe::egui::{self, Color32, FontId, RichText, Sense, Vec2, pos2};

use crate::chat::{self, Acao, Anexo, Enviando, Historico, Mensagem, Pedaco, Resposta};
use crate::dados::{self, Dados, Grupo};
use crate::imagens::{Imagens, Vista, miniatura};
use crate::navegar::{avatar, nome_de, texto_cortado};
use crate::ui::{BG_INPUT, BG_PRI, BG_SEC, MUTED, POP_BLUE, POP_PINK, TEXT, bold};

const FUNDO_HOVER: Color32 = Color32::from_rgb(0x22, 0x24, 0x2a);
const LINK: Color32 = Color32::from_rgb(0x00, 0xa8, 0xfc); // a cor de link do site

/// Imagem sozinha e várias na mesma mensagem, no máximo; altura do emoji do servidor no texto.
const SOZINHA: Vec2 = Vec2::new(400.0, 300.0);
const VARIAS: Vec2 = Vec2::new(200.0, 200.0);
const EMOJI: f32 = 22.0;

/// Emojis à mão, para reagir e para escrever (os outros: tecla do Windows + ponto).
const EMOJIS: [&str; 20] = ["👍", "😂", "🔥", "👎", "🤣", "😍", "😭", "😎", "🤔", "😱", "😡", "😴", "🙏", "👏", "💪", "🎉", "💯", "👀", "💀", "🍻"];

/// O que a tela do chat lembra entre um quadro e outro.
#[derive(Default)]
pub struct Caixa {
    rascunho: HashMap<String, String>,
    marcados: HashMap<String, Vec<(String, String)>>, // por canal: (nome, id) escolhidos nas sugestões de @
    respondendo: Option<(String, String)>,            // canal e mensagem
    editando: Option<(String, String)>,               // canal e mensagem
    texto_edicao: String,
    marcados_edicao: Vec<(String, String)>,
    apagar: Option<String>,   // mensagem esperando a confirmação
    reagindo: Option<String>, // mensagem com a escolha de emoji aberta
    emojis: Option<String>,   // canal com os emojis da caixa de escrever abertos
    pub imagens: Imagens,
    reveladas: HashSet<(String, usize)>, // imagens com spoiler que a pessoa já abriu (mensagem e posição)
    alturas: HashMap<String, f32>,
    largura: f32,
    // "Carregar mensagens anteriores": a mensagem que estava no topo (canal, id e altura na vista) fica no mesmo lugar
    ancora: Option<(String, String, f32)>,
    rolar: Option<f32>,
}

/// Nome das marcas do texto: pessoa (@), cargo (&) e canal (#).
fn marcas<'a>(d: &'a Dados, g: Option<&'a Grupo>) -> impl Fn(char, &str) -> Option<String> + 'a {
    move |k, id| match k {
        '@' => d.pessoas.contains_key(id).then(|| nome_de(d, g, id)),
        '&' => g?.cargos.iter().find(|c| c.id == id).map(|c| c.nome.clone()),
        '#' => g?.canais.iter().find(|c| c.id == id).map(|c| c.nome.clone()),
        _ => None,
    }
}

/// Numa conversa direta pode sempre; no servidor, conforme os cargos.
fn pode(d: &Dados, g: Option<&Grupo>, canal: &str, bit: u32) -> bool {
    g.is_none_or(|g| d.pode(g, canal, bit))
}

/// Chat de um canal de texto ou de uma conversa direta. `titulo`: "#geral" ou "@Caio".
pub fn chat(ui: &mut egui::Ui, d: &Dados, g: Option<&Grupo>, cx: &mut Caixa, acoes: &mut Vec<Acao>, canal: &str, titulo: &str) {
    let vazio = Historico::default();
    let h = d.chat.canais.get(canal).unwrap_or(&vazio);
    if !h.carregado && !h.pedindo && h.erro.is_none() {
        acoes.push(Acao::Abrir(canal.to_string()));
    }
    // na tela: lido (a própria mensagem o servidor já marca)
    if h.carregado && (d.nao_lidas.contains_key(canal) || h.msgs.last().is_some_and(|m| m.id != h.lido && m.autor != d.eu)) {
        acoes.push(Acao::Lido(canal.to_string()));
    }
    if let Some(t) = &h.devolver {
        let r = cx.rascunho.entry(canal.to_string()).or_default();
        if r.trim().is_empty() {
            *r = t.clone();
        }
        acoes.push(Acao::Devolvido(canal.to_string()));
    }
    let protegida = d.conversas.contains_key(canal) && h.protegida();
    let margem = egui::Margin { left: 16, right: 16, top: 0, bottom: 16 };
    egui::Panel::bottom("chat-compor").resizable(false).show_separator_line(false).frame(egui::Frame::new().fill(BG_PRI).inner_margin(margem)).show(ui, |ui| {
        compor(ui, d, g, cx, acoes, canal, titulo, h, protegida);
    });
    egui::CentralPanel::default().frame(egui::Frame::new().fill(BG_PRI)).show(ui, |ui| lista(ui, d, g, cx, acoes, canal, titulo, h));
}

#[allow(clippy::too_many_arguments)]
fn lista(ui: &mut egui::Ui, d: &Dados, g: Option<&Grupo>, cx: &mut Caixa, acoes: &mut Vec<Acao>, canal: &str, titulo: &str, h: &Historico) {
    if let Some(e) = h.erro.as_ref().filter(|_| h.msgs.is_empty()) {
        ui.add_space(32.0);
        ui.vertical_centered(|ui| {
            ui.label(RichText::new(format!("Não deu para carregar as mensagens. {e}")).color(POP_PINK));
            if ui.button("Tentar de novo").clicked() {
                acoes.push(Acao::Abrir(canal.to_string()));
            }
        });
        return;
    }
    // sem nada guardado no PC: espera o servidor
    if !h.carregado && h.msgs.is_empty() {
        ui.add_space(32.0);
        ui.vertical_centered(|ui| {
            ui.spinner();
            ui.label(RichText::new("Carregando as mensagens…").color(MUTED));
        });
        return;
    }
    let agora = chat::agora_ms();
    if cx.ancora.as_ref().is_some_and(|(c, id, _)| c != canal || (h.msgs.first().is_some_and(|m| m.id == *id) && (h.comeco || h.erro.is_some()))) {
        cx.ancora = None; // outro canal, ou não veio nada mais antigo
    }
    let mut area = egui::ScrollArea::vertical().id_salt(("chat", canal)).stick_to_bottom(true).auto_shrink([false, false]);
    if let Some(y) = cx.rolar.take() {
        area = area.vertical_scroll_offset(y);
    }
    area.show_viewport(ui, |ui, vista| {
        ui.spacing_mut().item_spacing.y = 0.0;
        ui.visuals_mut().hyperlink_color = LINK; // o sublinhado com o mouse em cima
        let origem = ui.max_rect().top();
        let largura = ui.available_width();
        if (largura - cx.largura).abs() > 0.5 {
            cx.alturas.clear();
            cx.largura = largura;
        }
        if comeco(ui, h, canal, titulo, acoes)
            && let Some(m) = h.msgs.first()
        {
            cx.ancora = Some((canal.to_string(), m.id.clone(), ui.cursor().top() - origem - vista.top()));
        }
        for (i, m) in h.msgs.iter().enumerate() {
            let y = ui.cursor().top() - origem;
            if i > 0 && cx.ancora.as_ref().is_some_and(|(_, id, _)| *id == m.id) {
                // chegaram as anteriores: no próximo quadro, a vista desce o tanto que elas ocupam
                let (_, _, na_vista) = cx.ancora.take().unwrap_or_default();
                cx.rolar = Some(y - na_vista);
                ui.ctx().request_repaint();
            }
            let medida = cx.alturas.get(&m.id).copied();
            match medida {
                // fora da vista: só a altura
                Some(a) if y + a < vista.top() - 400.0 || y > vista.bottom() + 400.0 => {
                    let _ = ui.allocate_space(Vec2::new(largura, a));
                }
                _ => {
                    let continua = chat::continua(i.checked_sub(1).map(|j| &h.msgs[j]), m);
                    let a = linha(ui, d, g, cx, acoes, canal, m, continua, agora);
                    cx.alturas.insert(m.id.clone(), a);
                }
            }
        }
        for e in &h.enviando {
            pendente(ui, e);
        }
        ui.add_space(12.0);
    });
}

/// Topo da lista: o começo do canal ou o botão das mensagens anteriores. Devolve se a pessoa pediu as anteriores.
fn comeco(ui: &mut egui::Ui, h: &Historico, canal: &str, titulo: &str, acoes: &mut Vec<Acao>) -> bool {
    let mut pediu = false;
    egui::Frame::new().inner_margin(egui::Margin::symmetric(16, 16)).show(ui, |ui| {
        ui.set_width(ui.available_width());
        if let Some(e) = &h.erro {
            ui.label(RichText::new(format!("Não deu para carregar as mensagens. {e}")).color(POP_PINK));
            if ui.button("Tentar de novo").clicked() {
                acoes.push(if h.carregado { Acao::Antigas(canal.to_string()) } else { Acao::Abrir(canal.to_string()) });
            }
        } else if !h.carregado {
            // as do PC na tela, conferindo com o servidor
            ui.horizontal(|ui| {
                ui.spinner();
                ui.label(RichText::new("Atualizando as mensagens…").color(MUTED));
            });
        } else if h.comeco {
            ui.label(RichText::new(format!("Este é o começo de {titulo}")).font(FontId::new(22.0, bold())).color(TEXT));
            ui.label(RichText::new("Daqui para baixo, todas as mensagens.").color(MUTED));
        } else if h.pedindo {
            ui.horizontal(|ui| {
                ui.spinner();
                ui.label(RichText::new("Carregando mensagens anteriores…").color(MUTED));
            });
        } else if ui.button("Carregar mensagens anteriores").clicked() {
            acoes.push(Acao::Antigas(canal.to_string()));
            pediu = true;
        }
    });
    pediu
}

/// Uma mensagem. Devolve a altura que ocupou.
#[allow(clippy::too_many_arguments)]
fn linha(ui: &mut egui::Ui, d: &Dados, g: Option<&Grupo>, cx: &mut Caixa, acoes: &mut Vec<Acao>, canal: &str, m: &Mensagem, continua: bool, agora: i64) -> f32 {
    let fundo = ui.painter().add(egui::Shape::Noop);
    let editando = cx.editando.as_ref().is_some_and(|(c, id)| c == canal && *id == m.id);
    let apagando = cx.apagar.as_deref() == Some(m.id.as_str());
    let margem = egui::Margin { left: 16, right: 16, top: if continua { 1 } else { 12 }, bottom: 1 };
    let r = egui::Frame::new()
        .inner_margin(margem)
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            if let Some(rp) = &m.resposta {
                resposta(ui, d, g, rp);
            }
            ui.horizontal_top(|ui| {
                let (r, _) = ui.allocate_exact_size(Vec2::new(40.0, if continua { 18.0 } else { 40.0 }), Sense::hover());
                if !continua {
                    avatar(ui, r.center(), 20.0, &nome_de(d, g, &m.autor), None, BG_PRI);
                }
                ui.add_space(8.0);
                ui.vertical(|ui| {
                    if !continua {
                        ui.horizontal(|ui| {
                            ui.label(RichText::new(nome_de(d, g, &m.autor)).font(FontId::new(15.0, bold())).color(TEXT));
                            ui.label(RichText::new(chat::quando(m.quando, agora)).size(12.0).color(MUTED));
                        });
                    }
                    if editando {
                        edicao(ui, cx, acoes, canal, m);
                    } else {
                        corpo(ui, d, g, cx, m);
                    }
                    reacoes(ui, d, g, &cx.imagens, acoes, canal, m);
                    if cx.reagindo.as_deref() == Some(m.id.as_str()) {
                        escolher_reacao(ui, d, cx, acoes, canal, m);
                    }
                    if apagando {
                        confirmar(ui, cx, acoes, canal, m);
                    }
                });
            });
        })
        .response
        .rect;
    if ui.rect_contains_pointer(r) && !editando {
        ui.painter().set(fundo, egui::Shape::rect_filled(r, 0.0, FUNDO_HOVER));
        if continua {
            ui.painter().text(pos2(r.left() + 36.0, r.top() + 10.0), egui::Align2::CENTER_CENTER, chat::hora(m.quando), FontId::proportional(11.0), MUTED);
        }
        if !m.sistema {
            botoes(ui, d, g, cx, canal, m, r);
        }
    }
    r.height()
}

/// Ações da mensagem, no canto dela enquanto o mouse está em cima.
fn botoes(ui: &mut egui::Ui, d: &Dados, g: Option<&Grupo>, cx: &mut Caixa, canal: &str, m: &Mensagem, r: egui::Rect) {
    let meu = m.autor == d.eu;
    let mut opcoes = Vec::new();
    if pode(d, g, canal, dados::REAGIR) {
        opcoes.push("Reagir");
    }
    if !m.cifrada && pode(d, g, canal, dados::ENVIAR) {
        opcoes.push("Responder");
    }
    if meu && !m.cifrada {
        opcoes.push("Editar");
    }
    if meu {
        opcoes.push("Apagar");
    }
    // num Ui à parte: posto direto na lista, o botão puxaria a mensagem de baixo para cima desta
    let mut por_cima = ui.new_child(egui::UiBuilder::new().max_rect(r));
    let mut x = r.right() - 12.0;
    for rot in opcoes.into_iter().rev() {
        let w = ui.painter().layout_no_wrap(rot.to_string(), FontId::proportional(12.0), TEXT).size().x + 16.0;
        let caixa = egui::Rect::from_min_size(pos2(x - w, r.top() + 2.0), Vec2::new(w, 22.0));
        x -= w + 4.0;
        let b = por_cima.put(caixa, egui::Button::new(RichText::new(rot).size(12.0).color(TEXT)).fill(BG_SEC).corner_radius(6.0));
        if !b.clicked() {
            continue;
        }
        match rot {
            "Reagir" => cx.reagindo = Some(m.id.clone()),
            "Responder" => {
                cx.respondendo = Some((canal.to_string(), m.id.clone()));
                ui.memory_mut(|mm| mm.request_focus(egui::Id::new(("compor", canal))));
            }
            "Editar" => {
                let (t, v) = chat::sem_marcas(&m.texto, |id| d.pessoas.contains_key(id).then(|| nome_de(d, g, id)));
                cx.texto_edicao = t;
                cx.marcados_edicao = v;
                cx.editando = Some((canal.to_string(), m.id.clone()));
                cx.apagar = None;
                ui.memory_mut(|mm| mm.request_focus(egui::Id::new(("editar", canal))));
            }
            _ => cx.apagar = Some(m.id.clone()),
        }
    }
}

fn edicao(ui: &mut egui::Ui, cx: &mut Caixa, acoes: &mut Vec<Acao>, canal: &str, m: &Mensagem) {
    let id = egui::Id::new(("editar", canal));
    let enter = ui.memory(|mm| mm.has_focus(id)) && ui.input_mut(|i| !i.modifiers.shift && i.consume_key(egui::Modifiers::NONE, egui::Key::Enter));
    let esc = ui.input(|i| i.key_pressed(egui::Key::Escape));
    ui.add(egui::TextEdit::multiline(&mut cx.texto_edicao).id(id).desired_rows(1).desired_width(f32::INFINITY).margin(egui::Margin::symmetric(10, 8)).background_color(BG_INPUT));
    ui.label(RichText::new("Enter para salvar, Esc para cancelar").size(11.0).color(MUTED));
    if esc {
        cx.editando = None;
    } else if enter {
        let t = chat::com_marcas(cx.texto_edicao.trim(), &cx.marcados_edicao);
        if t.is_empty() {
            cx.apagar = Some(m.id.clone()); // apagou o texto todo: pergunta se quer apagar a mensagem
        } else if t != m.texto {
            acoes.push(Acao::Editar { canal: canal.to_string(), id: m.id.clone(), texto: t });
        }
        cx.editando = None;
    }
}

fn confirmar(ui: &mut egui::Ui, cx: &mut Caixa, acoes: &mut Vec<Acao>, canal: &str, m: &Mensagem) {
    ui.horizontal_wrapped(|ui| {
        ui.label(RichText::new("Apagar esta mensagem? Não dá para desfazer.").color(POP_PINK));
        if ui.add(egui::Button::new(RichText::new("Apagar").color(Color32::WHITE)).fill(POP_PINK)).clicked() {
            acoes.push(Acao::Apagar { canal: canal.to_string(), id: m.id.clone() });
            cx.apagar = None;
        }
        if ui.button("Cancelar").clicked() {
            cx.apagar = None;
        }
    });
}

/// Linha de cima de uma resposta: a quem e o começo da original.
fn resposta(ui: &mut egui::Ui, d: &Dados, g: Option<&Grupo>, r: &Resposta) {
    let t = if r.apagada {
        "A mensagem original foi apagada".to_string()
    } else if r.trecho.starts_with(chat::CIFRADA) {
        format!("@{}: mensagem protegida", nome_de(d, g, &r.autor))
    } else {
        format!("@{}: {}", nome_de(d, g, &r.autor), chat::previa(&r.trecho, marcas(d, g)))
    };
    ui.horizontal(|ui| {
        ui.add_space(48.0);
        let gal = texto_cortado(ui, &format!("↪ {t}"), FontId::proportional(13.0), MUTED, ui.available_width());
        ui.label(gal);
    });
}

fn corpo(ui: &mut egui::Ui, d: &Dados, g: Option<&Grupo>, cx: &mut Caixa, m: &Mensagem) {
    if m.cifrada {
        ui.label(RichText::new("🔒 Mensagem protegida com criptografia de ponta a ponta. Por enquanto, leia no app atual ou no resenha.io.").italics().color(MUTED));
        return;
    }
    if m.sistema {
        ui.label(RichText::new(&m.texto).italics().color(MUTED));
        return;
    }
    if !m.texto.is_empty() {
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = 0.0;
            for mut p in chat::pedacos(&m.texto, marcas(d, g)) {
                p.oculto |= m.oculta;
                pedaco(ui, d, &cx.imagens, &p);
            }
            if m.editada {
                ui.label(RichText::new(" (editada)").size(11.0).color(MUTED));
            }
        });
    }
    // anexos: imagem do Resenha aparece na tela; o resto é um link
    let (figuras, outros): (Vec<_>, Vec<_>) = m.anexos.iter().enumerate().partition(|(_, a)| a.imagem && miniatura(&a.url, 1.0).is_some());
    if !figuras.is_empty() {
        let caixa = if figuras.len() > 1 { VARIAS } else { SOZINHA };
        ui.horizontal_wrapped(|ui| {
            for (i, a) in figuras {
                figura(ui, cx, m, i, a, caixa);
            }
        });
    }
    for (_, a) in outros {
        link_do_anexo(ui, a);
    }
}

fn endereco(a: &Anexo) -> Option<String> {
    if a.url.starts_with("https://") || a.url.starts_with("http://") {
        Some(a.url.clone())
    } else {
        a.url.starts_with('/').then(|| format!("{}{}", crate::ident::server(), a.url))
    }
}

fn link_do_anexo(ui: &mut egui::Ui, a: &Anexo) {
    if let Some(u) = endereco(a) {
        ui.hyperlink_to(RichText::new(format!("📎 {}", a.nome)).size(14.0).color(LINK), u);
    }
}

/// Lado da miniatura a pedir, em pontos da tela de verdade (tela com escala de 150% pede uma maior).
fn lado(ui: &egui::Ui, pontos: f32) -> f32 {
    pontos * ui.ctx().pixels_per_point().clamp(1.0, 2.0)
}

/// Maior tamanho que cabe na caixa sem esticar nem deformar.
fn caber(m: Vec2, caixa: Vec2) -> Vec2 {
    let m = m.max(Vec2::splat(1.0));
    m * (caixa.x / m.x).min(caixa.y / m.y).min(1.0)
}

/// Pedaço do meio da imagem que enche um quadrado, como frações dela: várias imagens juntas ficam do mesmo tamanho.
fn recorte(m: Vec2) -> egui::Rect {
    let m = m.max(Vec2::splat(1.0));
    let lado = Vec2::new((m.y / m.x).min(1.0), (m.x / m.y).min(1.0));
    egui::Rect::from_center_size(egui::pos2(0.5, 0.5), lado)
}

/// Uma imagem da mensagem. Um clique abre a original no navegador; com spoiler, só aparece depois de um clique.
fn figura(ui: &mut egui::Ui, cx: &mut Caixa, m: &Mensagem, i: usize, a: &Anexo, caixa: Vec2) {
    let chave = (m.id.clone(), i);
    if (a.oculto || m.oculta) && !cx.reveladas.contains(&chave) {
        if ui.add(egui::Button::new(RichText::new("Imagem com spoiler. Clique para ver.").color(MUTED)).fill(BG_SEC).corner_radius(8.0)).clicked() {
            cx.reveladas.insert(chave);
        }
        return;
    }
    let Some(caminho) = miniatura(&a.url, lado(ui, caixa.x)) else { return };
    let vista = cx.imagens.ver(ui.ctx(), &caminho);
    let medida = match (&vista, a.tam) {
        (Vista::Pronta(t), _) => t.resolution_vec2(),
        (_, Some((x, y))) => Vec2::new(x, y),
        _ => Vec2::new(240.0, 160.0),
    };
    // janela estreita: cabe na largura que há. Várias juntas: quadrados do mesmo tamanho, com o meio de cada imagem
    let largura = caixa.x.min(ui.max_rect().width()).max(40.0);
    let varias = caixa == VARIAS;
    let tam = if varias { Vec2::splat(largura.min(caixa.y)) } else { caber(medida, Vec2::new(largura, caixa.y)) };
    match vista {
        Vista::Pronta(t) => {
            let nome = if a.alt.is_empty() { a.nome.as_str() } else { a.alt.as_str() };
            let mut img = egui::Image::from_texture(&t).fit_to_exact_size(tam);
            if varias {
                img = img.uv(recorte(medida)).maintain_aspect_ratio(false);
            }
            let r = ui.add(img.corner_radius(8.0).sense(Sense::click()).alt_text(nome));
            if r.on_hover_cursor(egui::CursorIcon::PointingHand).on_hover_text(nome).clicked()
                && let Some(u) = endereco(a)
            {
                ui.ctx().open_url(egui::OpenUrl::new_tab(u));
            }
        }
        Vista::Buscando => {
            let (r, _) = ui.allocate_exact_size(tam, Sense::hover());
            ui.painter().rect_filled(r, 8.0, BG_SEC);
        }
        Vista::Falhou => link_do_anexo(ui, a),
    }
}

/// Figura de um emoji do servidor, se a pessoa está nele. Vazio: emoji desconhecido.
fn emoji_do_servidor(ui: &egui::Ui, d: &Dados, imagens: &Imagens, id: &str) -> Option<Vista> {
    let c = miniatura(d.emoji(id)?, lado(ui, EMOJI * 2.0))?;
    Some(imagens.ver(ui.ctx(), &c))
}

/// Reações da mensagem: um clique soma ou tira a minha. Com o mouse em cima, quem reagiu.
fn reacoes(ui: &mut egui::Ui, d: &Dados, g: Option<&Grupo>, imagens: &Imagens, acoes: &mut Vec<Acao>, canal: &str, m: &Mensagem) {
    if m.reacoes.is_empty() {
        return;
    }
    ui.horizontal_wrapped(|ui| {
        for (e, quem) in &m.reacoes {
            let minha = quem.contains(&d.eu);
            let (fundo, borda) = if minha { (POP_BLUE.gamma_multiply(0.35), POP_BLUE) } else { (BG_SEC, BG_SEC) };
            let texto = |t: String| RichText::new(t).size(13.0).color(TEXT);
            let b = match chat::emoji_da_reacao(e).and_then(|id| emoji_do_servidor(ui, d, imagens, id)) {
                Some(Vista::Pronta(t)) => egui::Button::image_and_text(egui::Image::from_texture(&t).fit_to_exact_size(Vec2::splat(16.0)).alt_text(chat::rosto(e)), texto(quem.len().to_string())),
                _ => egui::Button::new(texto(format!("{} {}", chat::rosto(e), quem.len()))),
            };
            let b = b.fill(fundo).stroke(egui::Stroke::new(1.0, borda)).corner_radius(8.0);
            let mut nomes = quem.iter().take(10).map(|id| nome_de(d, g, id)).collect::<Vec<_>>().join(", ");
            if quem.len() > 10 {
                nomes.push_str(&format!(" e mais {}", quem.len() - 10));
            }
            if ui.add(b).on_hover_text(nomes).clicked() {
                acoes.push(Acao::Reagir { canal: canal.to_string(), id: m.id.clone(), emoji: e.clone(), por: !minha });
            }
        }
    });
}

/// Fileira de emojis. Devolve o escolhido.
fn emojis(ui: &mut egui::Ui) -> Option<&'static str> {
    let mut escolhido = None;
    for e in EMOJIS {
        if ui.add(egui::Button::new(RichText::new(e).size(18.0)).fill(BG_SEC).corner_radius(6.0)).clicked() {
            escolhido = Some(e);
        }
    }
    escolhido
}

fn escolher_reacao(ui: &mut egui::Ui, d: &Dados, cx: &mut Caixa, acoes: &mut Vec<Acao>, canal: &str, m: &Mensagem) {
    ui.horizontal_wrapped(|ui| {
        if let Some(e) = emojis(ui) {
            // já reagi com ele: escolher de novo não tira
            if !m.reacoes.iter().any(|(x, quem)| x == e && quem.contains(&d.eu)) {
                acoes.push(Acao::Reagir { canal: canal.to_string(), id: m.id.clone(), emoji: e.to_string(), por: true });
            }
            cx.reagindo = None;
        }
        if ui.button("Fechar").clicked() {
            cx.reagindo = None;
        }
    });
}

fn pedaco(ui: &mut egui::Ui, d: &Dados, imagens: &Imagens, p: &Pedaco) {
    if let (Some(id), false) = (&p.emoji, p.oculto) {
        match emoji_do_servidor(ui, d, imagens, id) {
            Some(Vista::Pronta(t)) => {
                let s = t.resolution_vec2();
                let largura = (s.x * EMOJI / s.y.max(1.0)).min(EMOJI * 3.0);
                ui.add(egui::Image::from_texture(&t).fit_to_exact_size(Vec2::new(largura, EMOJI)).alt_text(p.texto.as_str())).on_hover_text(p.texto.as_str());
                return;
            }
            Some(Vista::Buscando) => {
                ui.allocate_exact_size(Vec2::splat(EMOJI), Sense::hover());
                return;
            }
            _ => {} // desconhecido ou falhou: fica :nome:
        }
    }
    let mut t = RichText::new(&p.texto).size(15.0).color(if p.link.is_some() { LINK } else { TEXT });
    if p.negrito {
        t = t.family(bold());
    }
    if p.italico {
        t = t.italics();
    }
    if p.riscado {
        t = t.strikethrough();
    }
    if p.codigo {
        t = t.code();
    }
    if p.mencao {
        t = t.color(Color32::from_rgb(0xc9, 0xd0, 0xff)).background_color(POP_BLUE.gamma_multiply(0.35));
    }
    if p.oculto {
        t = t.color(BG_INPUT).background_color(BG_INPUT); // spoiler: aparece com o mouse em cima
    }
    match &p.link {
        Some(u) if !p.oculto => {
            ui.hyperlink_to(t, u);
        }
        _ => {
            let r = ui.label(t);
            if p.oculto {
                let _ = r.on_hover_text(p.texto.as_str());
            }
        }
    }
}

/// Mensagem a caminho do servidor.
fn pendente(ui: &mut egui::Ui, e: &Enviando) {
    egui::Frame::new().inner_margin(egui::Margin { left: 64, right: 16, top: 1, bottom: 1 }).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.label(RichText::new(&e.texto).size(15.0).color(MUTED));
    });
}

/// Põe o cursor da caixa no fim do texto (depois de completar um @nome).
fn cursor_no_fim(ctx: &egui::Context, id: egui::Id, n: usize) {
    if let Some(mut s) = egui::text_edit::TextEditState::load(ctx, id) {
        s.cursor.set_char_range(Some(egui::text::CCursorRange::one(egui::text::CCursor::new(n))));
        s.store(ctx, id);
    }
}

#[allow(clippy::too_many_arguments)]
fn compor(ui: &mut egui::Ui, d: &Dados, g: Option<&Grupo>, cx: &mut Caixa, acoes: &mut Vec<Acao>, canal: &str, titulo: &str, h: &Historico, protegida: bool) {
    // "digitando…" sempre com a mesma altura, para a caixa não pular
    let quem: Vec<String> = d.chat.quem_digita(canal).into_iter().map(|id| nome_de(d, g, id)).collect();
    let (r, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 22.0), Sense::hover());
    if let Some(t) = chat::digitando(&quem) {
        ui.painter().text(pos2(r.left() + 4.0, r.center().y), egui::Align2::LEFT_CENTER, t, FontId::proportional(13.0), MUTED);
        ui.ctx().request_repaint_after(Duration::from_secs(1));
    }
    if let Some(a) = &h.aviso {
        ui.label(RichText::new(a).color(POP_PINK));
    }
    if protegida {
        egui::Frame::new().fill(BG_INPUT).corner_radius(8.0).inner_margin(12.0).show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(RichText::new("🔒 Esta conversa é protegida com criptografia de ponta a ponta. Por enquanto, para escrever aqui, use o app atual ou o resenha.io.").color(MUTED));
        });
        return;
    }
    if !pode(d, g, canal, dados::ENVIAR) {
        egui::Frame::new().fill(BG_INPUT).corner_radius(8.0).inner_margin(12.0).show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(RichText::new("🔒 Você não tem permissão para enviar mensagens neste canal.").color(MUTED));
        });
        return;
    }
    let id = egui::Id::new(("compor", canal));
    // no canto da linha do "digitando…", num Ui à parte para não mexer na altura dela
    let botao = egui::Rect::from_min_max(pos2(r.right() - 64.0, r.top()), r.max);
    let mut abertos = cx.emojis.as_deref() == Some(canal);
    let b = egui::Button::new(RichText::new("Emojis").size(12.0).color(if abertos { TEXT } else { MUTED })).fill(if abertos { BG_INPUT } else { BG_PRI }).corner_radius(6.0);
    if ui.new_child(egui::UiBuilder::new().max_rect(botao)).put(botao, b).clicked() {
        abertos = !abertos;
    }
    cx.emojis = abertos.then(|| canal.to_string()); // trocou de canal: fecha
    if abertos
        && let Some(e) = ui.horizontal_wrapped(emojis).inner
    {
        let t = cx.rascunho.entry(canal.to_string()).or_default();
        t.push_str(e);
        cursor_no_fim(ui.ctx(), id, t.chars().count());
        ui.memory_mut(|m| m.request_focus(id));
    }
    if let Some((c, mid)) = cx.respondendo.clone()
        && c == canal
    {
        match h.msgs.iter().find(|m| m.id == mid) {
            None => cx.respondendo = None, // a mensagem sumiu
            Some(m) => {
                ui.horizontal(|ui| {
                    ui.label(RichText::new(format!("Respondendo a {}", nome_de(d, g, &m.autor))).size(13.0).color(MUTED));
                    if ui.small_button("Cancelar").clicked() {
                        cx.respondendo = None;
                    }
                });
            }
        }
    }
    // sugestões de quem marcar com @
    let busca = chat::marcando(cx.rascunho.get(canal).map_or("", String::as_str)).map(|q| (q.len(), q.to_lowercase()));
    if let Some((tam, q)) = busca {
        let ids: Vec<&String> = match g {
            Some(g) => g.membros.keys().collect(),
            None => d.conversas.get(canal).map(|c| c.pessoas.iter().collect()).unwrap_or_default(),
        };
        let mut cand: Vec<(String, String)> = ids
            .into_iter()
            .filter(|id| **id != d.eu)
            .filter_map(|id| {
                let p = d.pessoas.get(id)?;
                let n = nome_de(d, g, id);
                (n.to_lowercase().starts_with(&q) || p.usuario.to_lowercase().starts_with(&q)).then(|| (n, id.clone()))
            })
            .collect();
        cand.sort_by_key(|(n, _)| n.to_lowercase());
        cand.truncate(6);
        if !cand.is_empty() {
            ui.horizontal_wrapped(|ui| {
                ui.label(RichText::new("Marcar:").size(13.0).color(MUTED));
                for (n, pid) in cand {
                    if ui.button(format!("@{n}")).clicked() {
                        let r = cx.rascunho.entry(canal.to_string()).or_default();
                        let corte = r.len().saturating_sub(tam + 1);
                        r.truncate(corte);
                        r.push_str(&format!("@{n} "));
                        let fim = r.chars().count();
                        cx.marcados.entry(canal.to_string()).or_default().push((n, pid));
                        cursor_no_fim(ui.ctx(), id, fim);
                        ui.memory_mut(|m| m.request_focus(id));
                    }
                }
            });
        }
    }
    let focado = ui.memory(|m| m.has_focus(id));
    let enter = focado && ui.input_mut(|i| !i.modifiers.shift && i.consume_key(egui::Modifiers::NONE, egui::Key::Enter));
    if focado && ui.input(|i| i.key_pressed(egui::Key::Escape)) {
        cx.respondendo = None;
    }
    let texto = cx.rascunho.entry(canal.to_string()).or_default();
    let resp = egui::ScrollArea::vertical()
        .id_salt(("compor-rolar", canal))
        .max_height(160.0)
        .show(ui, |ui| {
            ui.add(egui::TextEdit::multiline(texto).id(id).desired_rows(1).desired_width(f32::INFINITY).hint_text(format!("Conversar em {titulo}")).margin(egui::Margin::symmetric(12, 10)).background_color(BG_INPUT))
        })
        .inner;
    if resp.changed() && h.aviso.is_some() {
        acoes.push(Acao::AvisoVisto(canal.to_string()));
    }
    if resp.changed() && !texto.trim().is_empty() {
        acoes.push(Acao::Digitar(canal.to_string()));
    }
    if enter && !texto.trim().is_empty() {
        let escolhidas = cx.marcados.remove(canal).unwrap_or_default();
        let t = chat::com_marcas(texto.trim(), &escolhidas);
        let resposta = match &cx.respondendo {
            Some((c, m)) if c == canal => Some(m.clone()),
            _ => None,
        };
        if resposta.is_some() {
            cx.respondendo = None;
        }
        acoes.push(Acao::Enviar { canal: canal.to_string(), texto: t, resposta });
        texto.clear();
        resp.request_focus();
    }
    // abrir o chat já deixa pronto para escrever
    if ui.memory(|m| m.focused().is_none()) {
        resp.request_focus();
    }
}

/// Mouse e teclado no chat, com o egui_kittest e sem janela (o que o QA não alcança numa área de trabalho oculta).
#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat::tests::msg;
    use egui_kittest::Harness;
    use egui_kittest::kittest::Queryable;

    struct T {
        d: Dados,
        cx: Caixa,
        acoes: Vec<Acao>,
        fontes: bool,
    }

    /// #geral (22) da conta de exemplo (eu sou a Ana, id 1): uma mensagem do Beto e uma minha; `nova`: mais uma do Beto, não lida.
    fn tela(nova: bool) -> Harness<'static, T> {
        let mut d = crate::navegar::tests::exemplo();
        let mut v = vec![msg("100", "2", "oi do Beto", 1_700_000_000_000), msg("101", "1", "minha mensagem", 1_700_000_060_000)];
        if nova {
            v.push(msg("102", "2", "chegou agora", 1_700_000_120_000));
        }
        let h = d.chat.h("22");
        h.msgs = v.iter().filter_map(chat::mensagem).collect();
        h.carregado = true;
        h.comeco = true;
        h.lido = "101".into();
        let mut h = Harness::builder().with_size(Vec2::new(900.0, 600.0)).build_ui_state(
            |ui, t: &mut T| {
                // as fontes do app (com a família "bold") só valem a partir do quadro seguinte: o primeiro só as instala
                if !t.fontes {
                    crate::ui::fonts(ui.ctx());
                    t.fontes = true;
                    return;
                }
                let g = t.d.servidores.iter().find(|g| g.id == "10");
                chat(ui, &t.d, g, &mut t.cx, &mut t.acoes, "22", "#geral");
            },
            T { d, cx: Caixa::default(), acoes: Vec::new(), fontes: false },
        );
        h.run_steps(3);
        h
    }

    fn editados(t: &T) -> Vec<(String, String, String)> {
        t.acoes.iter().filter_map(|a| if let Acao::Editar { canal, id, texto } = a { Some((canal.clone(), id.clone(), texto.clone())) } else { None }).collect()
    }

    #[test]
    fn botoes_so_com_o_mouse_em_cima() {
        let mut h = tela(false);
        assert!(h.query_by_label("Responder").is_none(), "sem o mouse em cima, nada de botões");
        let antes = h.get_by_label("minha mensagem").rect().top();
        h.get_by_label("oi do Beto").hover();
        h.run_steps(2);
        assert_eq!(h.get_by_label("minha mensagem").rect().top(), antes, "os botões não mexem na mensagem de baixo");
        assert!(h.query_by_label("Responder").is_some(), "mouse em cima: Responder");
        assert!(h.query_by_label("Editar").is_none() && h.query_by_label("Apagar").is_none(), "mensagem dos outros: só Responder");
        h.get_by_label("minha mensagem").hover();
        h.run_steps(2);
        assert!(h.query_by_label("Responder").is_some() && h.query_by_label("Editar").is_some() && h.query_by_label("Apagar").is_some(), "mensagem minha: os três");
    }

    fn reagidos(t: &T) -> Vec<(String, String, bool)> {
        t.acoes.iter().filter_map(|a| if let Acao::Reagir { id, emoji, por, .. } = a { Some((id.clone(), emoji.clone(), *por)) } else { None }).collect()
    }

    #[test]
    fn responder_leva_a_mensagem() {
        let mut h = tela(false);
        h.get_by_label("oi do Beto").hover();
        h.run_steps(2);
        h.get_by_label("Responder").click();
        h.run_steps(3);
        assert!(h.query_by_label("Respondendo a Betinho").is_some(), "mostra a quem responde");
        h.event(egui::Event::Text("oi!".into()));
        h.run_steps(2);
        h.key_press(egui::Key::Enter);
        h.run_steps(3);
        let enviar = Acao::Enviar { canal: "22".into(), texto: "oi!".into(), resposta: Some("100".into()) };
        assert_eq!(h.state().acoes.iter().filter(|a| **a == enviar).count(), 1, "{:?}", h.state().acoes);
        assert!(h.state().cx.respondendo.is_none() && h.query_by_label("Respondendo a Betinho").is_none());
    }

    #[test]
    fn reagir_soma_e_tira_a_minha() {
        let mut h = tela(false);
        h.get_by_label("oi do Beto").hover();
        h.run_steps(2);
        h.get_by_label("Reagir").click();
        h.run_steps(3);
        h.get_by_label("🎉").click();
        h.run_steps(3);
        assert_eq!(reagidos(h.state()), vec![("100".to_string(), "🎉".to_string(), true)]);
        assert!(h.query_by_label("Fechar").is_none(), "escolheu: a fileira fecha");
        // a reação de outra pessoa: um clique soma a minha, outro tira
        h.state_mut().acoes.clear();
        h.state_mut().d.chat.h("22").msgs[0].reacoes = vec![("👍".into(), vec!["2".into()])];
        h.run_steps(2);
        h.get_by_label("👍 1").click();
        h.run_steps(3);
        h.state_mut().d.chat.h("22").msgs[0].reacoes[0].1.push("1".into());
        h.run_steps(2);
        h.get_by_label("👍 2").click();
        h.run_steps(3);
        assert_eq!(reagidos(h.state()), vec![("100".to_string(), "👍".to_string(), true), ("100".to_string(), "👍".to_string(), false)]);
    }

    #[test]
    fn emoji_na_caixa_e_aviso_que_some() {
        let mut h = tela(false);
        h.get_by_label("Emojis").click();
        h.run_steps(3);
        h.get_by_label("😂").click();
        h.run_steps(3);
        assert_eq!(h.state().cx.rascunho.get("22").map(String::as_str), Some("😂"));
        // o aviso do envio que falhou some quando a pessoa volta a escrever
        let visto = Acao::AvisoVisto("22".into());
        h.state_mut().d.chat.h("22").aviso = Some("Não foi enviada: teste".into());
        h.run_steps(2);
        assert!(h.query_by_label("Não foi enviada: teste").is_some() && !h.state().acoes.contains(&visto), "fica até a pessoa escrever");
        h.event(egui::Event::Text(" de novo".into()));
        h.run_steps(2);
        assert!(h.state().acoes.contains(&visto), "{:?}", h.state().acoes);
        assert_eq!(h.state().cx.rascunho.get("22").map(String::as_str), Some("😂 de novo"), "o cursor fica depois do emoji");
    }

    #[test]
    fn sem_permissao_a_caixa_fica_fechada() {
        let mut h = tela(false);
        let fechada = "🔒 Você não tem permissão para enviar mensagens neste canal.";
        assert!(h.query_by_label(fechada).is_none());
        let g = h.state_mut().d.servidores.iter_mut().find(|g| g.id == "10").unwrap();
        g.dono = "3".into();
        g.ajustes.insert("40".into(), vec![dados::Ajuste { alvo: "everyone".into(), nega: dados::ENVIAR | dados::REAGIR, permite: 0 }]);
        h.run_steps(3);
        assert!(h.query_by_label(fechada).is_some() && h.query_by_label("Emojis").is_none());
        h.get_by_label("oi do Beto").hover();
        h.run_steps(2);
        assert!(h.query_by_label("Responder").is_none() && h.query_by_label("Reagir").is_none(), "não oferece o que o servidor recusa");
    }

    const FOTO: &str = "/files/0123456789abcdef01234567.png/praia.png";

    fn com_foto(spoiler: bool) -> Harness<'static, T> {
        let mut h = tela(false);
        let a = Anexo { nome: "praia.png".into(), url: FOTO.into(), imagem: true, oculto: spoiler, tam: Some((1280.0, 720.0)), ..Anexo::default() };
        h.state_mut().d.chat.h("22").msgs[0].anexos = vec![a];
        h.run_steps(3);
        h
    }

    fn chegou(h: &Harness<'static, T>, url: &str, pontos: f32, tam: [usize; 2]) {
        let c = miniatura(url, pontos * h.ctx.pixels_per_point().clamp(1.0, 2.0)).unwrap();
        h.state().cx.imagens.por(&h.ctx, &c, tam, POP_BLUE);
    }

    #[test]
    fn imagem_guarda_o_lugar_e_aparece() {
        let mut h = com_foto(false);
        assert!(h.query_by_label("praia.png").is_none() && h.query_by_label("📎 praia.png").is_none(), "ainda vindo: só o lugar");
        let antes = h.get_by_label("minha mensagem").rect().top();
        chegou(&h, FOTO, SOZINHA.x, [480, 270]);
        h.run_steps(3);
        let r = h.get_by_label("praia.png").rect();
        assert!((r.width() - 400.0).abs() < 1.0 && (r.height() - 225.0).abs() < 1.0, "{r:?}");
        assert!((h.get_by_label("minha mensagem").rect().top() - antes).abs() < 1.0, "a conversa não pula quando a imagem chega");
    }

    #[test]
    fn quatro_imagens_do_mesmo_tamanho() {
        let mut h = tela(false);
        let tams = [[480, 270], [270, 480], [300, 300], [900, 200]];
        let fotos: Vec<String> = (0..4).map(|i| format!("/files/0123456789abcdef0123456{i}.png/f{i}.png")).collect();
        h.state_mut().d.chat.h("22").msgs[0].anexos = fotos
            .iter()
            .enumerate()
            .map(|(i, u)| Anexo { nome: format!("f{i}.png"), url: u.clone(), imagem: true, tam: Some((tams[i][0] as f32, tams[i][1] as f32)), ..Anexo::default() })
            .collect();
        h.run_steps(3);
        for (u, t) in fotos.iter().zip(tams) {
            chegou(&h, u, VARIAS.x, t);
        }
        h.run_steps(3);
        for i in 0..4 {
            let r = h.get_by_label(&format!("f{i}.png")).rect();
            assert!((r.width() - 200.0).abs() < 1.0 && (r.height() - 200.0).abs() < 1.0, "f{i}: {r:?}");
        }
        assert_eq!(recorte(Vec2::new(400.0, 200.0)), egui::Rect::from_min_max(egui::pos2(0.25, 0.0), egui::pos2(0.75, 1.0)));
        assert_eq!(recorte(Vec2::new(100.0, 400.0)), egui::Rect::from_min_max(egui::pos2(0.0, 0.375), egui::pos2(1.0, 0.625)));
    }

    #[test]
    fn imagem_com_spoiler_so_depois_do_clique() {
        let mut h = com_foto(true);
        chegou(&h, FOTO, SOZINHA.x, [480, 270]);
        h.run_steps(3);
        assert!(h.query_by_label("praia.png").is_none(), "escondida");
        h.get_by_label("Imagem com spoiler. Clique para ver.").click();
        h.run_steps(3);
        assert!(h.query_by_label("praia.png").is_some() && h.query_by_label("Imagem com spoiler. Clique para ver.").is_none());
    }

    #[test]
    fn emoji_do_servidor_vira_figura() {
        const GATO: &str = "/files/76543210fedcba9876543210.png/gato.png";
        let mut h = tela(false);
        h.state_mut().d.chat.h("22").msgs[0].texto = "oi <:gato:123> e <:outro:9>".into();
        h.state_mut().d.servidores.iter_mut().find(|g| g.id == "10").unwrap().emojis.insert("123".into(), GATO.into());
        h.run_steps(3);
        chegou(&h, GATO, EMOJI * 2.0, [64, 64]);
        h.run_steps(3);
        let r = h.get_by_label(":gato:").rect();
        assert!((r.height() - EMOJI).abs() < 1.0 && (r.width() - EMOJI).abs() < 1.0, "{r:?}");
        assert!(h.query_by_label(":outro:").is_some(), "de um servidor em que não estou: só o nome");
    }

    #[test]
    fn emojis_fecham_ao_trocar_de_canal() {
        let mut h = tela(false);
        h.get_by_label("Emojis").click();
        h.run_steps(3);
        assert!(h.query_by_label("🔥").is_some());
        h.state_mut().cx.emojis = Some("23".into()); // ficou aberto em outro canal
        h.run_steps(2);
        assert!(h.query_by_label("🔥").is_none() && h.state().cx.emojis.is_none());
    }

    #[test]
    fn roda_do_mouse_rola_as_mensagens() {
        let mut h = tela(false);
        h.state_mut().d.chat.h("22").msgs = (0..60).filter_map(|i| chat::mensagem(&msg(&format!("{}", 200 + i), "2", &format!("linha {i}"), 1_700_000_000_000 + i * 1000))).collect();
        h.run_steps(5);
        let y = |h: &Harness<'static, T>, t: &str| h.query_by_label(t).map(|n| n.rect().top());
        let antes = y(&h, "linha 55").expect("abre no fim da conversa");
        h.hover_at(pos2(450.0, 250.0));
        h.run_steps(2);
        h.event(egui::Event::MouseWheel { unit: egui::MouseWheelUnit::Point, delta: Vec2::new(0.0, 120.0), phase: egui::TouchPhase::Move, source: egui::MouseWheelSource::Wheel, modifiers: egui::Modifiers::NONE });
        h.run_steps(30);
        let depois = y(&h, "linha 55").expect("ainda desenhada, um pouco mais para baixo");
        assert!(depois > antes + 50.0, "a roda sobe a conversa: {antes} -> {depois}");
    }

    fn linhas(de: i64, n: i64, t: &str) -> Vec<chat::Mensagem> {
        (0..n).filter_map(|i| chat::mensagem(&msg(&format!("{}", de + i), "2", &format!("{t} {i}"), 1_700_000_000_000 + (de + i) * 600_000))).collect()
    }

    #[test]
    fn anteriores_deixam_a_mensagem_que_a_pessoa_lia_no_lugar() {
        let mut h = tela(false);
        {
            let c = h.state_mut().d.chat.h("22");
            c.msgs = linhas(500, 60, "linha");
            c.comeco = false;
        }
        h.run_steps(5);
        h.hover_at(pos2(450.0, 250.0));
        h.run_steps(2);
        for _ in 0..4 {
            h.event(egui::Event::MouseWheel {
                unit: egui::MouseWheelUnit::Point,
                delta: Vec2::new(0.0, 20_000.0),
                phase: egui::TouchPhase::Move,
                source: egui::MouseWheelSource::Wheel,
                modifiers: egui::Modifiers::NONE,
            });
            h.run_steps(30);
        }
        h.get_by_label("Carregar mensagens anteriores").click();
        h.run_steps(3);
        assert!(h.state().acoes.contains(&Acao::Antigas("22".into())));
        let antes = h.get_by_label("linha 0").rect().top();
        h.state_mut().d.chat.h("22").pedindo = true;
        h.run_steps(3);
        {
            let c = h.state_mut().d.chat.h("22");
            let mut v = linhas(400, 50, "antiga");
            v.append(&mut c.msgs);
            (c.msgs, c.pedindo) = (v, false);
        }
        h.run_steps(5);
        let depois = h.get_by_label("linha 0").rect().top();
        assert!((depois - antes).abs() < 2.0, "a que estava no topo fica no lugar: {antes} -> {depois}");
        assert!(h.query_by_label("antiga 49").is_some_and(|n| n.rect().bottom() <= antes + 1.0), "as anteriores entram acima");
    }

    #[test]
    fn do_pc_aparece_enquanto_atualiza() {
        let mut h = tela(false);
        {
            let c = h.state_mut().d.chat.h("22");
            (c.carregado, c.pedindo) = (false, true);
        }
        h.run_steps(3);
        assert!(h.query_by_label("oi do Beto").is_some() && h.query_by_label("Atualizando as mensagens…").is_some(), "as do PC na tela");
        assert!(!h.state().acoes.iter().any(|a| matches!(a, Acao::Lido(_))), "não marca lida antes de conferir com o servidor");
        // sem servidor: as do PC continuam, com o aviso e o botão
        h.state_mut().d.chat.h("22").erro = Some("sem internet".into());
        h.state_mut().d.chat.h("22").pedindo = false;
        h.run_steps(3);
        assert!(h.query_by_label("oi do Beto").is_some() && h.query_by_label("Não deu para carregar as mensagens. sem internet").is_some());
        h.get_by_label("Tentar de novo").click();
        h.run_steps(3);
        assert!(h.state().acoes.contains(&Acao::Abrir("22".into())));
    }

    #[test]
    fn editar_salva_com_enter_e_esc_cancela() {
        let mut h = tela(false);
        // Esc: fecha a edição sem pedir nada
        h.get_by_label("minha mensagem").hover();
        h.run_steps(2);
        h.get_by_label("Editar").click();
        h.run_steps(3);
        assert!(h.state().cx.editando.is_some(), "Editar abre a caixa de edição");
        h.event(egui::Event::Text(" mudada".into()));
        h.run_steps(2);
        h.key_press(egui::Key::Escape);
        h.run_steps(3);
        assert!(h.state().cx.editando.is_none() && editados(h.state()).is_empty(), "Esc não edita: {:?}", h.state().acoes);
        // Enter: salva o texto novo
        h.get_by_label("minha mensagem").hover();
        h.run_steps(2);
        h.get_by_label("Editar").click();
        h.run_steps(3);
        h.event(egui::Event::Text(" editada".into()));
        h.run_steps(2);
        h.key_press(egui::Key::Enter);
        h.run_steps(3);
        let ed = editados(h.state());
        assert_eq!(ed.len(), 1, "um pedido de edição: {:?}", h.state().acoes);
        assert_eq!((ed[0].0.as_str(), ed[0].1.as_str()), ("22", "101"));
        assert!(ed[0].2.contains("minha mensagem") && ed[0].2.contains("editada") && !ed[0].2.contains("mudada"), "texto salvo: {}", ed[0].2);
        assert!(h.state().cx.editando.is_none());
    }

    #[test]
    fn apagar_so_depois_de_confirmar() {
        let mut h = tela(false);
        let apagados = |t: &T| t.acoes.iter().filter(|a| matches!(a, Acao::Apagar { .. })).count();
        h.get_by_label("minha mensagem").hover();
        h.run_steps(2);
        h.get_by_label("Apagar").click();
        h.run_steps(3);
        assert!(h.query_by_label("Apagar esta mensagem? Não dá para desfazer.").is_some(), "pede confirmação");
        assert_eq!(apagados(h.state()), 0, "nada apagado antes de confirmar");
        h.get_by_label("Cancelar").click();
        h.run_steps(3);
        assert!(h.state().cx.apagar.is_none() && h.query_by_label("Cancelar").is_none() && apagados(h.state()) == 0, "Cancelar desiste");
        // de novo, confirmando: o "Apagar" de baixo é o da confirmação (o de cima é o do mouse em cima)
        h.get_by_label("minha mensagem").hover();
        h.run_steps(2);
        h.get_by_label("Apagar").click();
        h.run_steps(3);
        h.get_all_by_label("Apagar").max_by(|a, b| a.rect().top().total_cmp(&b.rect().top())).expect("botão de confirmar").click();
        h.run_steps(3);
        assert_eq!(h.state().acoes.iter().filter(|a| **a == Acao::Apagar { canal: "22".into(), id: "101".into() }).count(), 1, "{:?}", h.state().acoes);
        assert!(h.state().cx.apagar.is_none());
    }

    #[test]
    fn shift_enter_quebra_a_linha_e_enter_envia() {
        let mut h = tela(false);
        // abrir o chat já deixa a caixa de escrever em foco
        h.event(egui::Event::Text("linha 1".into()));
        h.run_steps(2);
        h.key_press_modifiers(egui::Modifiers::SHIFT, egui::Key::Enter);
        h.run_steps(2);
        h.event(egui::Event::Text("linha 2".into()));
        h.run_steps(2);
        let enviados = |t: &T| t.acoes.iter().filter_map(|a| if let Acao::Enviar { canal, texto, resposta } = a { Some((canal.clone(), texto.clone(), resposta.clone())) } else { None }).collect::<Vec<_>>();
        assert!(enviados(h.state()).is_empty(), "Shift+Enter não envia: {:?}", h.state().acoes);
        assert_eq!(h.state().cx.rascunho.get("22").map(String::as_str), Some("linha 1\nlinha 2"));
        h.key_press(egui::Key::Enter);
        h.run_steps(3);
        assert_eq!(enviados(h.state()), vec![("22".to_string(), "linha 1\nlinha 2".to_string(), None)]);
        assert_eq!(h.state().cx.rascunho.get("22").map(String::as_str), Some(""), "a caixa esvazia depois de enviar");
    }

    #[test]
    fn lido_so_com_a_janela_em_foco() {
        let h = tela(true); // a última é do Beto e ainda não foi lida
        let lido = Acao::Lido("22".into());
        assert!(h.state().acoes.contains(&lido), "canal aberto com mensagem nova pede lido: {:?}", h.state().acoes);
        assert!(crate::ui::deixar_pedido(&lido, true), "em foco: marca como lido");
        assert!(!crate::ui::deixar_pedido(&lido, false), "fora de foco ou escondida: não marca");
        let enviar = Acao::Enviar { canal: "22".into(), texto: "oi".into(), resposta: None };
        assert!(crate::ui::deixar_pedido(&enviar, false), "os outros pedidos saem mesmo fora de foco");
        assert!(!tela(false).state().acoes.contains(&lido), "sem mensagem nova dos outros, não pede lido");
    }
}
