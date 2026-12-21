// N1c: barra de servidores, canais, conversas diretas, amigos e presença, desenhados com os dados da conexão (dados.rs).
// O chat (N1d) fica em mensagens.rs. Voz (etapa 3a, voz.rs): a sala aberta tem "Entrar na sala" e, durante a chamada, o
// painel em cima de quem está na conta mostra a sala, com mudo, surdo e sair; quem fala ganha um anel verde. Etapa 3b:
// "Ajustes" no painel (ajustes_voz.rs) e o volume de cada pessoa no botão direito sobre o nome dela na sala.
use std::collections::HashMap;

use eframe::egui::{self, Color32, FontId, RichText, Sense, Stroke, StrokeKind, Vec2, pos2};

use crate::dados::{Canal, Conversa, Dados, Grupo, Pessoa, Relacao, Status, Voz};
use crate::chat::Acao;
use crate::ui::{BG_INPUT, BG_PRI, BG_SEC, BG_TERT, MUTED, POP_BLUE, POP_PINK, POP_Y, TEXT, bold};
use crate::voz::{Fase, Painel, Pedido};

const HOVER: Color32 = Color32::from_rgb(0x2c, 0x2f, 0x36);
const LINHA: f32 = 34.0;

#[derive(Clone, Debug, Default, PartialEq)]
pub enum Vista {
    #[default]
    Amigos,
    Conversa(String),
    Servidor(String),
    Sobre,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Aba {
    #[default]
    Online,
    Todos,
    Pendentes,
    Bloqueados,
}

#[derive(Default)]
pub struct Nav {
    pub vista: Vista,
    canal: HashMap<String, String>, // último canal aberto em cada servidor
    pub aba: Aba,
    pub chat: crate::mensagens::Caixa,
    pub acoes: Vec<crate::chat::Acao>, // pedidos do chat, feitos pela conexão depois de desenhar
    pub voz: Painel,                  // a chamada, como a conexão viu antes de desenhar
    pub ajustes: crate::ajustes_voz::Ajustes,
}

/// Canal com chat nesta parte da prévia: texto e avisos (fórum e documento chegam depois).
pub fn tem_chat(tipo: u8) -> bool {
    matches!(tipo, 0 | 5)
}

pub fn cor_status(s: Status) -> Color32 {
    match s {
        Status::Online => Color32::from_rgb(0x23, 0xa5, 0x5a),
        Status::Ausente => Color32::from_rgb(0xf0, 0xb2, 0x32),
        Status::Ocupado => Color32::from_rgb(0xf2, 0x3f, 0x43),
        Status::Offline => Color32::from_rgb(0x80, 0x84, 0x8e),
    }
}

pub fn texto_status(s: Status) -> &'static str {
    match s {
        Status::Online => "Online",
        Status::Ausente => "Ausente",
        Status::Ocupado => "Não perturbe",
        Status::Offline => "Offline",
    }
}

/// Letras do ícone de um servidor sem imagem: a primeira letra ou número de cada palavra, até duas ("<Clã> do Zé" vira
/// "CD"). Nome sem letra nenhuma: o primeiro sinal dele.
pub fn iniciais(nome: &str) -> String {
    let s: String = nome.split_whitespace().filter_map(|p| p.chars().find(|c| c.is_alphanumeric())).take(2).collect();
    match (s.is_empty(), nome.trim().chars().next()) {
        (false, _) => s.to_uppercase(),
        (true, Some(c)) => c.to_string(),
        (true, None) => "?".into(),
    }
}

/// O que aparece no lugar dos canais quando a lista está vazia (o texto do site para servidor privado, public/side.js).
fn sem_canais(d: &Dados, g: &Grupo) -> &'static str {
    match (g.escondido, d.ve(g)) {
        (false, _) => "Este servidor ainda não tem canais.",
        (true, true) => "Carregando os canais…",
        (true, false) => "🔒 Servidor privado: os canais aparecem quando a moderação te der um cargo.",
    }
}

fn simbolo(tipo: u8) -> &'static str {
    match tipo {
        2 => "🔊",
        5 => "📢",
        15 => "💬",
        16 => "📄",
        _ => "#",
    }
}

/// Canais na ordem do site: os soltos primeiro, depois cada categoria com os dela (já vêm por posição).
pub fn arvore(g: &Grupo) -> Vec<(Option<&Canal>, Vec<&Canal>)> {
    let cats: Vec<&Canal> = g.canais.iter().filter(|c| c.tipo == 4).collect();
    let de = |pai: Option<&str>| {
        g.canais.iter().filter(|c| c.tipo != 4 && c.pai.as_deref().filter(|p| cats.iter().any(|k| k.id == *p)) == pai).collect::<Vec<&Canal>>()
    };
    let mut v = vec![(None, de(None))];
    v.extend(cats.iter().map(|k| (Some(*k), de(Some(k.id.as_str())))));
    v
}

/// Servidor com mensagem não lida (marca branca) e quantas menções (número rosa).
pub fn pendencias(d: &Dados, g: &Grupo) -> (bool, u32) {
    g.canais.iter().filter_map(|c| d.nao_lidas.get(&c.id)).fold((false, 0), |(_, m), u| (true, m + u.mencoes))
}

/// Mensagens não lidas nas conversas diretas (número no botão Início).
pub fn nao_lidas_diretas(d: &Dados) -> u32 {
    d.conversas.keys().filter_map(|c| d.nao_lidas.get(c)).map(|u| u.quantas).sum()
}

/// Nome que aparece: o apelido no servidor, senão o nome da pessoa.
pub fn nome_de(d: &Dados, g: Option<&Grupo>, id: &str) -> String {
    g.and_then(|g| g.membros.get(id)?.apelido.clone()).or_else(|| d.pessoas.get(id).map(|p| p.nome.clone())).unwrap_or_else(|| "Alguém".into())
}

/// Membros do servidor, cada grupo por nome: online (inclui ausente e não perturbe) e offline.
pub fn membros<'a>(d: &'a Dados, g: &Grupo) -> (Vec<(String, &'a Pessoa)>, Vec<(String, &'a Pessoa)>) {
    let mut v: Vec<(String, &Pessoa)> = g.membros.keys().filter_map(|id| Some((nome_de(d, Some(g), id), d.pessoas.get(id)?))).collect();
    v.sort_by_key(|(n, _)| n.to_lowercase());
    v.into_iter().partition(|(_, p)| p.status != Status::Offline)
}

pub fn nome_conversa(d: &Dados, c: &Conversa) -> String {
    let v: Vec<String> = c.pessoas.iter().map(|id| nome_de(d, None, id)).collect();
    if v.is_empty() { "Só você".into() } else { v.join(", ") }
}

/// Conversas diretas: as com mensagem nova primeiro (a mais recente no topo), depois por nome.
pub fn conversas(d: &Dados) -> Vec<(&Conversa, String)> {
    let mut v: Vec<(&Conversa, String)> = d.conversas.values().map(|c| (c, nome_conversa(d, c))).collect();
    let ultima = |c: &Conversa| d.nao_lidas.get(&c.id).map(|u| (u.ultima.len(), u.ultima.clone()));
    v.sort_by(|a, b| ultima(b.0).cmp(&ultima(a.0)).then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase())));
    v
}

pub fn amigos_da_aba(d: &Dados, aba: Aba) -> Vec<(&Pessoa, Relacao)> {
    let mut v: Vec<(&Pessoa, Relacao)> = d
        .relacoes
        .iter()
        .filter_map(|(id, r)| Some((d.pessoas.get(id)?, *r)))
        .filter(|(p, r)| match aba {
            Aba::Online => *r == Relacao::Amigo && p.status != Status::Offline,
            Aba::Todos => *r == Relacao::Amigo,
            Aba::Pendentes => matches!(r, Relacao::PediuParaMim | Relacao::EuPedi),
            Aba::Bloqueados => *r == Relacao::Bloqueado,
        })
        .collect();
    v.sort_by_key(|(p, r)| (*r != Relacao::PediuParaMim, p.nome.to_lowercase())); // nos pendentes, os recebidos primeiro
    v
}

/// Quem está numa sala de voz, por nome (com o id, para o "falando").
pub fn na_sala<'a>(d: &'a Dados, g: Option<&Grupo>, canal: &str) -> Vec<(String, &'a Voz, &'a str)> {
    let mut v: Vec<(String, &Voz, &str)> = d.voz.iter().filter(|(_, s)| s.canal == canal).map(|(id, s)| (nome_de(d, g, id), s, id.as_str())).collect();
    v.sort_by_key(|(n, _, _)| n.to_lowercase());
    v
}

/// "Sala / Servidor" de uma sala de voz.
pub fn onde_fica(d: &Dados, sala: &str) -> String {
    d.servidores.iter().find_map(|g| g.canais.iter().find(|c| c.id == sala).map(|c| format!("{} / {}", c.nome, g.nome))).unwrap_or_else(|| "Sala de voz".into())
}

impl Nav {
    /// Servidor aberto (o app avisa o servidor, que manda a presença de quem está nele).
    pub fn servidor(&self) -> Option<&str> {
        match &self.vista {
            Vista::Servidor(id) => Some(id),
            _ => None,
        }
    }

    /// Canal aberto no servidor: o último escolhido ou o primeiro que não é de voz.
    pub fn canal<'a>(&self, g: &'a Grupo) -> Option<&'a Canal> {
        self.canal.get(&g.id).and_then(|id| g.canais.iter().find(|c| c.id == *id)).or_else(|| arvore(g).into_iter().flat_map(|(_, v)| v).find(|c| c.tipo != 2))
    }

    /// Canal com o chat na tela (o servidor não avisa no celular o que chega nele).
    pub fn canal_aberto(&self, d: &Dados) -> Option<String> {
        match &self.vista {
            Vista::Conversa(id) => d.conversas.contains_key(id).then(|| id.clone()),
            Vista::Servidor(id) => d.grupo(id).and_then(|g| self.canal(g)).filter(|c| tem_chat(c.tipo)).map(|c| c.id.clone()),
            _ => None,
        }
    }

    /// Abre um canal de servidor ou uma conversa direta (clique numa notificação).
    pub fn abrir(&mut self, servidor: Option<&str>, canal: &str) {
        match servidor {
            Some(g) => {
                self.canal.insert(g.to_string(), canal.to_string());
                self.vista = Vista::Servidor(g.to_string());
            }
            None => self.vista = Vista::Conversa(canal.to_string()),
        }
    }

    /// Servidor ou conversa que sumiu (saiu, foi apagado): volta para os amigos.
    fn conferir(&mut self, d: &Dados) {
        let sumiu = match &self.vista {
            Vista::Servidor(id) => d.grupo(id).is_none(),
            Vista::Conversa(id) => !d.conversas.contains_key(id),
            _ => false,
        };
        if sumiu && !d.eu.is_empty() {
            self.vista = Vista::Amigos;
        }
    }
}

pub fn texto_cortado(ui: &egui::Ui, t: &str, fonte: FontId, cor: Color32, largura: f32) -> std::sync::Arc<egui::Galley> {
    let mut job = egui::text::LayoutJob::simple_singleline(t.to_owned(), fonte, cor);
    job.wrap = egui::text::TextWrapping::truncate_at_width(largura.max(10.0));
    ui.painter().layout_job(job)
}

/// Bolinha com a inicial da pessoa e, embaixo à direita, a cor da presença.
pub fn avatar(ui: &egui::Ui, centro: egui::Pos2, raio: f32, nome: &str, status: Option<Status>, fundo: Color32) {
    let p = ui.painter();
    p.circle_filled(centro, raio, BG_INPUT);
    let letra = nome.chars().next().map_or("?".into(), |c| c.to_uppercase().to_string());
    p.text(centro, egui::Align2::CENTER_CENTER, letra, FontId::new(raio, bold()), TEXT);
    if let Some(s) = status {
        let r = (raio * 0.38).max(4.0);
        p.circle(centro + Vec2::splat(raio * 0.72), r, cor_status(s), Stroke::new(2.5, fundo));
    }
}

/// Número rosa (menções, pedidos).
fn numero(ui: &egui::Ui, direita_centro: egui::Pos2, n: u32, borda: Color32) {
    let t = if n > 99 { "99+".to_string() } else { n.to_string() };
    let g = ui.painter().layout_no_wrap(t, FontId::new(11.0, bold()), Color32::WHITE);
    let tam = Vec2::new((g.size().x + 10.0).max(18.0), 18.0);
    let r = egui::Rect::from_min_size(direita_centro - Vec2::new(tam.x, tam.y / 2.0), tam);
    ui.painter().rect(r, 9.0, POP_PINK, Stroke::new(if borda == Color32::TRANSPARENT { 0.0 } else { 3.0 }, borda), StrokeKind::Outside);
    ui.painter().galley(r.center() - g.size() / 2.0, g, Color32::WHITE);
}

/// Linha clicável da coluna (canal, conversa, item do Início).
fn linha(ui: &mut egui::Ui, nome: &str, sel: bool, forte: bool, n: u32, desenhar_icone: impl FnOnce(&egui::Ui, egui::Pos2, Color32)) -> egui::Response {
    let (r, resp) = ui.allocate_exact_size(Vec2::new(ui.available_width(), LINHA), Sense::click());
    resp.widget_info(|| egui::WidgetInfo::selected(egui::Role::Button, true, sel, nome));
    if sel || resp.hovered() {
        ui.painter().rect_filled(r, 6.0, if sel { BG_INPUT } else { HOVER });
    }
    let cor = if sel || forte { TEXT } else { MUTED };
    desenhar_icone(ui, pos2(r.left() + 20.0, r.center().y), cor);
    let fim = r.right() - if n > 0 { 36.0 } else { 8.0 };
    let g = texto_cortado(ui, nome, FontId::new(15.0, if forte { bold() } else { egui::FontFamily::Proportional }), cor, fim - r.left() - 40.0);
    ui.painter().galley(pos2(r.left() + 40.0, r.center().y - g.size().y / 2.0), g, cor);
    if n > 0 {
        numero(ui, pos2(r.right() - 8.0, r.center().y), n, Color32::TRANSPARENT);
    }
    crate::entrar::foco(ui, &resp, r);
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    resp
}

fn titulo_secao(ui: &mut egui::Ui, t: &str) {
    ui.add_space(8.0);
    ui.label(RichText::new(t.to_uppercase()).font(FontId::new(12.0, bold())).color(MUTED));
}

/// Ícone da barra da esquerda: Início (logo amarela do Pop) ou servidor (iniciais; azul quando aberto).
fn icone(ui: &mut egui::Ui, nome: &str, letras: &str, inicio: bool, sel: bool, novidade: bool, n: u32) -> egui::Response {
    let (r, resp) = ui.allocate_exact_size(Vec2::splat(48.0), Sense::click());
    resp.widget_info(|| egui::WidgetInfo::selected(egui::Role::Button, true, sel, nome));
    let hover = resp.hovered();
    let p = ui.painter();
    // marca branca à esquerda: alta no aberto, média ao passar o mouse, curta com mensagem nova
    let h = if sel { 36.0 } else if hover { 20.0 } else if novidade { 8.0 } else { 0.0 };
    if h > 0.0 {
        let x = ui.clip_rect().left();
        p.rect_filled(egui::Rect::from_min_size(pos2(x - 4.0, r.center().y - h / 2.0), Vec2::new(8.0, h)), 4.0, TEXT);
    }
    if inicio {
        p.rect_filled(r.translate(Vec2::splat(3.0)), 10.0, Color32::BLACK);
        p.rect(r, 10.0, POP_Y, Stroke::new(2.0, Color32::BLACK), StrokeKind::Inside);
        p.text(r.center(), egui::Align2::CENTER_CENTER, letras, FontId::new(24.0, bold()), Color32::BLACK);
    } else {
        let canto = if sel || hover { 14.0 } else { 24.0 };
        p.rect_filled(r, canto, if sel { POP_BLUE } else if hover { HOVER } else { BG_INPUT });
        let tam = if letras.chars().count() > 1 { 16.0 } else { 20.0 };
        p.text(r.center(), egui::Align2::CENTER_CENTER, letras, FontId::new(tam, bold()), TEXT);
    }
    if n > 0 {
        numero(ui, pos2(r.right() + 2.0, r.bottom() - 6.0), n, BG_TERT);
    }
    crate::entrar::foco(ui, &resp, r);
    if hover {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    resp.on_hover_text(nome)
}

/// A tela de dentro da conta. Devolve verdadeiro quando o meio é "Sobre esta prévia", que quem chama desenha.
pub fn tela(ui: &mut egui::Ui, d: &Dados, nav: &mut Nav) -> bool {
    nav.conferir(d);
    for g in d.servidores.iter().filter(|g| g.escondido && !g.buscando && d.ve(g)) {
        nav.acoes.push(crate::chat::Acao::Canais(g.id.clone()));
    }
    barra(ui, d, nav);
    coluna(ui, d, nav);
    match nav.vista.clone() {
        Vista::Sobre => return true,
        Vista::Amigos => amigos(ui, d, nav),
        Vista::Conversa(id) => {
            if let Some(c) = d.conversas.get(&id) {
                conversa(ui, d, c, nav);
            }
        }
        Vista::Servidor(id) => {
            if let Some(g) = d.grupo(&id) {
                if ui.available_width() > 760.0 {
                    lista_membros(ui, d, g);
                }
                canal(ui, d, g, nav.canal(g), nav);
            }
        }
    }
    crate::ajustes_voz::janela(ui.ctx(), &mut nav.ajustes, &mut nav.acoes);
    false
}

fn barra(ui: &mut egui::Ui, d: &Dados, nav: &mut Nav) {
    egui::Panel::left("barra").exact_size(72.0).resizable(false).show_separator_line(false).frame(egui::Frame::new().fill(BG_TERT).inner_margin(egui::Margin::symmetric(0, 12))).show(ui, |ui| {
        egui::ScrollArea::vertical().scroll_bar_visibility(egui::scroll_area::ScrollBarVisibility::AlwaysHidden).show(ui, |ui| {
            ui.vertical_centered(|ui| {
                let dm = nao_lidas_diretas(d);
                let no_inicio = nav.servidor().is_none();
                if icone(ui, "Início", "R", true, no_inicio, false, dm).clicked() && !no_inicio {
                    nav.vista = Vista::Amigos;
                }
                ui.add_space(2.0);
                let (r, _) = ui.allocate_exact_size(Vec2::new(32.0, 2.0), Sense::hover());
                ui.painter().rect_filled(r, 1.0, BG_INPUT);
                for g in &d.servidores {
                    let (novidade, m) = pendencias(d, g);
                    let sel = nav.servidor() == Some(g.id.as_str());
                    if icone(ui, &g.nome, &iniciais(&g.nome), false, sel, novidade, m).clicked() {
                        nav.vista = Vista::Servidor(g.id.clone());
                    }
                }
            });
        });
    });
}

fn coluna(ui: &mut egui::Ui, d: &Dados, nav: &mut Nav) {
    egui::Panel::left("coluna").exact_size(240.0).resizable(false).show_separator_line(false).frame(egui::Frame::new().fill(BG_SEC)).show(ui, |ui| {
        egui::Panel::bottom("eu").exact_size(52.0).show_separator_line(false).frame(egui::Frame::new().fill(BG_TERT).inner_margin(egui::Margin::symmetric(10, 8))).show(ui, |ui| eu(ui, d));
        if let Some(sala) = nav.voz.sala.clone() {
            let tecla = matches!(crate::preferencias::ler().falar, crate::preferencias::Falar::Tecla(_));
            let alto = 86.0 + if nav.voz.aviso.is_some() { 18.0 } else { 0.0 } + if tecla { 16.0 } else { 0.0 };
            egui::Panel::bottom("voz").exact_size(alto).show_separator_line(false).frame(egui::Frame::new().fill(BG_TERT).inner_margin(egui::Margin::symmetric(10, 8))).show(ui, |ui| {
                painel_voz(ui, d, nav, &sala)
            });
        }
        let grupo = nav.servidor().and_then(|id| d.grupo(id));
        let cabeca = grupo.map_or("Início", |g| g.nome.as_str());
        egui::Frame::new().inner_margin(egui::Margin::symmetric(16, 14)).show(ui, |ui| {
            ui.set_width(ui.available_width());
            let g = texto_cortado(ui, cabeca, FontId::new(16.0, bold()), TEXT, ui.available_width());
            ui.label(g);
        });
        let (r, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 1.0), Sense::hover());
        ui.painter().rect_filled(r, 0.0, BG_TERT);
        egui::ScrollArea::vertical().id_salt("coluna-lista").show(ui, |ui| {
            egui::Frame::new().inner_margin(egui::Margin::symmetric(8, 8)).show(ui, |ui| {
                ui.spacing_mut().item_spacing.y = 2.0;
                match grupo {
                    Some(g) => canais(ui, d, g, nav),
                    None => inicio(ui, d, nav),
                }
            });
        });
    });
}

fn inicio(ui: &mut egui::Ui, d: &Dados, nav: &mut Nav) {
    let pedidos = d.relacoes.values().filter(|r| **r == Relacao::PediuParaMim).count() as u32;
    let icone_texto = |t: &'static str| move |ui: &egui::Ui, c: egui::Pos2, cor: Color32| {
        ui.painter().text(c, egui::Align2::CENTER_CENTER, t, FontId::proportional(18.0), cor);
    };
    if linha(ui, "Amigos", nav.vista == Vista::Amigos, false, pedidos, icone_texto("👥")).clicked() {
        nav.vista = Vista::Amigos;
    }
    if linha(ui, "Sobre esta prévia", nav.vista == Vista::Sobre, false, 0, icone_texto("ℹ")).clicked() {
        nav.vista = Vista::Sobre;
    }
    titulo_secao(ui, "Conversas diretas");
    let lista = conversas(d);
    if lista.is_empty() {
        ui.label(RichText::new("Nenhuma conversa ainda.").color(MUTED));
    }
    for (c, nome) in lista {
        let sel = nav.vista == Vista::Conversa(c.id.clone());
        let u = d.nao_lidas.get(&c.id);
        // conversa com uma pessoa: a presença dela no ícone; em grupo, sem presença
        let st = (c.pessoas.len() == 1).then(|| d.pessoas.get(&c.pessoas[0]).map_or(Status::Offline, |p| p.status));
        let fundo = if sel { BG_INPUT } else { BG_SEC };
        let resp = linha(ui, &nome, sel, u.is_some(), u.map_or(0, |u| u.quantas), |ui, centro, _| avatar(ui, centro, 13.0, &nome, st, fundo));
        if resp.clicked() {
            nav.vista = Vista::Conversa(c.id.clone());
        }
    }
}

fn canais(ui: &mut egui::Ui, d: &Dados, g: &Grupo, nav: &mut Nav) {
    let aberto = nav.canal(g).map(|c| c.id.clone());
    let mut algum = false;
    for (cat, lista) in arvore(g) {
        if let Some(k) = cat {
            titulo_secao(ui, &k.nome);
        }
        for c in lista {
            algum = true;
            let u = d.nao_lidas.get(&c.id);
            let sel = aberto.as_deref() == Some(c.id.as_str());
            let s = simbolo(c.tipo);
            let resp = linha(ui, &c.nome, sel, u.is_some(), u.map_or(0, |u| u.mencoes), |ui, centro, cor| {
                ui.painter().text(centro, egui::Align2::CENTER_CENTER, s, FontId::new(if s == "#" { 20.0 } else { 16.0 }, egui::FontFamily::Proportional), cor);
            });
            if resp.clicked() {
                nav.canal.insert(g.id.clone(), c.id.clone());
            }
            if c.tipo == 2 {
                for (nome, v, id) in na_sala(d, Some(g), &c.id) {
                    let r = quem_esta(ui, &nome, v, nav.voz.falando.contains(id));
                    if id != d.eu {
                        menu_volume(&r, id, &nome, nav);
                    }
                }
            }
        }
    }
    if !algum {
        ui.label(RichText::new(sem_canais(d, g)).color(MUTED));
    }
}

/// Pessoa dentro de uma sala de voz, embaixo do canal. Falando: anel verde em volta.
fn quem_esta(ui: &mut egui::Ui, nome: &str, v: &Voz, falando: bool) -> egui::Response {
    let (r, resp) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 28.0), Sense::click());
    let centro = pos2(r.left() + 44.0, r.center().y);
    avatar(ui, centro, 10.0, nome, None, BG_SEC);
    if falando {
        ui.painter().circle_stroke(centro, 12.0, Stroke::new(2.0, cor_status(Status::Online)));
    }
    let mut x = r.left() + 62.0;
    let fim = r.right() - 8.0 - if v.tela { 64.0 } else { 0.0 } - if v.mudo || v.surdo { 22.0 } else { 0.0 };
    let g = texto_cortado(ui, nome, FontId::proportional(14.0), MUTED, fim - x);
    let w = g.size().x;
    ui.painter().galley(pos2(x, r.center().y - g.size().y / 2.0), g, MUTED);
    x += w + 6.0;
    if v.mudo || v.surdo {
        ui.painter().text(pos2(x, r.center().y), egui::Align2::LEFT_CENTER, if v.surdo { "🔕" } else { "🔇" }, FontId::proportional(13.0), MUTED);
        x += 22.0;
    }
    if v.tela {
        // rosa para o que está ao vivo
        let g = ui.painter().layout_no_wrap("AO VIVO".into(), FontId::new(10.0, bold()), Color32::WHITE);
        let caixa = egui::Rect::from_min_size(pos2(x, r.center().y - 8.0), Vec2::new(g.size().x + 10.0, 16.0));
        ui.painter().rect_filled(caixa, 4.0, POP_PINK);
        ui.painter().galley(caixa.center() - g.size() / 2.0, g, Color32::WHITE);
    }
    resp
}

/// Botão direito sobre alguém da sala: o volume dessa pessoa só para quem ajusta (0 a 200%), guardado no PC.
fn menu_volume(r: &egui::Response, id: &str, nome: &str, nav: &mut Nav) {
    r.context_menu(|ui| {
        ui.label(RichText::new(format!("Volume de {nome}")).font(FontId::new(13.0, bold())));
        let mut pct = crate::preferencias::ler().volumes.get(id).copied().unwrap_or(100);
        let s = ui.add(egui::Slider::new(&mut pct, 0..=crate::preferencias::VOLUME_MAX).suffix("%"));
        if s.changed() {
            crate::preferencias::mudar(|p| p.por_volume(id, pct));
            nav.acoes.push(Acao::Voz(Pedido::Ajustes));
        }
        if pct != 100 && ui.button("Voltar para 100%").clicked() {
            crate::preferencias::mudar(|p| p.por_volume(id, 100));
            nav.acoes.push(Acao::Voz(Pedido::Ajustes));
        }
    });
}

/// Quem está nesta conta, embaixo da coluna, com a presença.
fn eu(ui: &mut egui::Ui, d: &Dados) {
    let p = d.pessoas.get(&d.eu);
    let nome = p.map_or("Você", |p| p.nome.as_str());
    let st = p.map_or(Status::Offline, |p| p.status);
    let (r, _) = ui.allocate_exact_size(ui.available_size(), Sense::hover());
    avatar(ui, pos2(r.left() + 18.0, r.center().y), 16.0, nome, Some(st), BG_TERT);
    let x = r.left() + 44.0;
    let g = texto_cortado(ui, nome, FontId::new(14.0, bold()), TEXT, r.right() - x);
    ui.painter().galley(pos2(x, r.top() + 1.0), g, TEXT);
    let recado = p.map(|p| p.recado.as_str()).filter(|t| !t.is_empty()).unwrap_or(texto_status(st));
    let g = texto_cortado(ui, recado, FontId::proportional(12.0), MUTED, r.right() - x);
    ui.painter().galley(pos2(x, r.top() + 20.0), g, MUTED);
}

/// A chamada em andamento, em cima de quem está na conta: a sala e os botões de mudo, surdo e sair.
fn painel_voz(ui: &mut egui::Ui, d: &Dados, nav: &mut Nav, sala: &str) {
    let (t, cor) = match nav.voz.fase {
        Fase::Conectada => ("Voz conectada", cor_status(Status::Online)),
        Fase::Reconectando => ("Reconectando a voz…", POP_Y),
        _ => ("Entrando na sala…", POP_Y),
    };
    ui.spacing_mut().item_spacing.y = 2.0;
    ui.horizontal(|ui| {
        ui.label(RichText::new(t).font(FontId::new(13.0, bold())).color(cor));
        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
            if ui.small_button("Ajustes").on_hover_text("Microfone, fone, aperte para falar e ruído").clicked() {
                nav.ajustes.abrir();
            }
        });
    });
    ui.label(texto_cortado(ui, &onde_fica(d, sala), FontId::proportional(12.0), MUTED, ui.available_width()));
    if let crate::preferencias::Falar::Tecla(vk) = crate::preferencias::ler().falar {
        ui.label(texto_cortado(ui, &format!("Aperte {} para falar", crate::tecla::nome(vk)), FontId::proportional(12.0), MUTED, ui.available_width()));
    }
    if let Some(a) = &nav.voz.aviso {
        ui.label(texto_cortado(ui, a, FontId::proportional(12.0), POP_PINK, ui.available_width()));
    }
    ui.add_space(4.0);
    let (mudo, surdo) = (nav.voz.mudo, nav.voz.surdo);
    ui.horizontal(|ui| {
        if botao_voz(ui, "Mudo", mudo || surdo, "Desligar o microfone").clicked() {
            if surdo {
                nav.acoes.push(Acao::Voz(Pedido::Surdo(false))); // como no site: tirar o mudo de quem está surdo volta a ouvir
            }
            nav.acoes.push(Acao::Voz(Pedido::Mudo(!(mudo || surdo))));
        }
        if botao_voz(ui, "Surdo", surdo, "Parar de ouvir a sala (e desligar o microfone)").clicked() {
            nav.acoes.push(Acao::Voz(Pedido::Surdo(!surdo)));
        }
        if botao_voz(ui, "Sair", false, "Sair da sala").clicked() {
            nav.acoes.push(Acao::Voz(Pedido::Sair));
        }
    });
}

fn botao_voz(ui: &mut egui::Ui, texto: &str, ligado: bool, dica: &str) -> egui::Response {
    let cor = if ligado { Color32::WHITE } else { TEXT };
    ui.add(egui::Button::new(RichText::new(texto).color(cor)).fill(if ligado { POP_PINK } else { BG_INPUT }).min_size(Vec2::new(64.0, 26.0))).on_hover_text(dica)
}

/// Topo do meio (nome do canal, da conversa ou "Amigos").
fn topo(ui: &mut egui::Ui, id: &str, conteudo: impl FnOnce(&mut egui::Ui)) {
    egui::Panel::top(id.to_owned()).exact_size(48.0).frame(egui::Frame::new().fill(BG_PRI).inner_margin(egui::Margin::symmetric(16, 10))).show(ui, |ui| {
        ui.horizontal_centered(conteudo);
    });
}

/// Aviso no meio enquanto a parte ainda não existe nesta prévia.
fn em_breve(ui: &mut egui::Ui, titulo: &str, texto: &str) {
    ui.add_space(48.0);
    ui.vertical_centered(|ui| {
        ui.set_max_width(ui.available_width().min(440.0)); // na janela mínima o meio é mais estreito: quebra a linha, não corta
        ui.label(RichText::new(titulo).font(FontId::new(20.0, bold())));
        ui.label(RichText::new(texto).color(MUTED));
        ui.hyperlink_to("Abrir o resenha.io", "https://resenha.io");
    });
}

fn canal(ui: &mut egui::Ui, d: &Dados, g: &Grupo, c: Option<&Canal>, nav: &mut Nav) {
    let Some(c) = c else {
        egui::CentralPanel::default().frame(egui::Frame::new().fill(BG_PRI)).show(ui, |ui| {
            em_breve(ui, &g.nome, sem_canais(d, g))
        });
        return;
    };
    topo(ui, "topo-canal", |ui| {
        ui.label(RichText::new(simbolo(c.tipo)).font(FontId::proportional(20.0)).color(MUTED));
        ui.label(RichText::new(&c.nome).font(FontId::new(16.0, bold())));
    });
    if tem_chat(c.tipo) {
        return crate::mensagens::chat(ui, d, Some(g), &mut nav.chat, &mut nav.acoes, &c.id, &format!("#{}", c.nome));
    }
    egui::CentralPanel::default().frame(egui::Frame::new().fill(BG_PRI).inner_margin(16.0)).show(ui, |ui| {
        if c.tipo != 2 {
            return em_breve(ui, "Fóruns e documentos chegam numa próxima parte da prévia", "Por enquanto, para ler e escrever aqui, use o app atual ou o resenha.io.");
        }
        let gente = na_sala(d, Some(g), &c.id);
        let aqui = nav.voz.sala.as_deref() == Some(c.id.as_str());
        ui.add_space(48.0);
        ui.vertical_centered(|ui| {
            ui.set_max_width(ui.available_width().min(440.0));
            ui.label(RichText::new(if gente.is_empty() { "Ninguém na sala agora" } else { "Na sala agora" }).font(FontId::new(20.0, bold())));
            ui.add_space(8.0);
            if aqui {
                let t = match nav.voz.fase {
                    Fase::Conectada => "Você está nesta sala.",
                    Fase::Reconectando => "Reconectando a voz…",
                    _ => "Entrando na sala…",
                };
                ui.label(RichText::new(t).color(MUTED));
                if ui.add(egui::Button::new(RichText::new("Sair da sala").font(FontId::new(15.0, bold()))).fill(BG_INPUT).min_size(Vec2::new(200.0, 40.0))).clicked() {
                    nav.acoes.push(Acao::Voz(Pedido::Sair));
                }
            } else {
                if let Some(a) = nav.voz.aviso.as_ref().filter(|_| nav.voz.sala.is_none()) {
                    ui.label(RichText::new(a).color(POP_PINK));
                }
                let entrar = egui::Button::new(RichText::new("Entrar na sala").font(FontId::new(15.0, bold())).color(BG_TERT)).fill(POP_Y).min_size(Vec2::new(200.0, 40.0));
                if ui.add(entrar).clicked() {
                    nav.acoes.push(Acao::Voz(Pedido::Entrar(c.id.clone())));
                }
            }
        });
        ui.add_space(16.0);
        ui.vertical_centered(|ui| {
            ui.set_max_width(320.0);
            for (nome, v, id) in gente {
                let r = quem_esta(ui, &nome, v, nav.voz.falando.contains(id));
                if id != d.eu {
                    menu_volume(&r, id, &nome, nav);
                }
            }
        });
    });
}

fn lista_membros(ui: &mut egui::Ui, d: &Dados, g: &Grupo) {
    enum Item<'a> {
        Titulo(String),
        Gente(String, &'a Pessoa),
    }
    let (on, off) = membros(d, g);
    let mut itens = vec![Item::Titulo(format!("Online — {}", on.len()))];
    itens.extend(on.into_iter().map(|(n, p)| Item::Gente(n, p)));
    if !off.is_empty() {
        itens.push(Item::Titulo(format!("Offline — {}", off.len())));
        itens.extend(off.into_iter().map(|(n, p)| Item::Gente(n, p)));
    }
    egui::Panel::right("membros").exact_size(232.0).resizable(false).show_separator_line(false).frame(egui::Frame::new().fill(BG_SEC).inner_margin(egui::Margin::symmetric(8, 12))).show(ui, |ui| {
        ui.spacing_mut().item_spacing.y = 2.0;
        // lista com rolagem que só desenha as linhas à vista (servidor grande não pesa)
        egui::ScrollArea::vertical().id_salt("membros-lista").show_rows(ui, LINHA, itens.len(), |ui, faixa| {
            for i in &itens[faixa] {
                let (r, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), LINHA), Sense::hover());
                match i {
                    Item::Titulo(t) => {
                        ui.painter().text(pos2(r.left() + 8.0, r.bottom() - 8.0), egui::Align2::LEFT_BOTTOM, t.to_uppercase(), FontId::new(12.0, bold()), MUTED);
                    }
                    Item::Gente(nome, p) => {
                        let off = p.status == Status::Offline;
                        avatar(ui, pos2(r.left() + 22.0, r.center().y), 14.0, nome, (!off).then_some(p.status), BG_SEC);
                        let cor = if off { MUTED } else { TEXT };
                        let x = r.left() + 46.0;
                        let dono = if p.id == g.dono { "  👑" } else { "" };
                        let gal = texto_cortado(ui, &format!("{nome}{dono}"), FontId::proportional(14.0), cor, r.right() - x - 4.0);
                        ui.painter().galley(pos2(x, r.center().y - gal.size().y / 2.0), gal, cor);
                    }
                }
            }
        });
    });
}

fn amigos(ui: &mut egui::Ui, d: &Dados, nav: &mut Nav) {
    let pedidos = d.relacoes.values().filter(|r| **r == Relacao::PediuParaMim).count();
    topo(ui, "topo-amigos", |ui| {
        ui.label(RichText::new("👥").font(FontId::proportional(18.0)).color(MUTED));
        ui.label(RichText::new("Amigos").font(FontId::new(16.0, bold())));
        ui.add_space(12.0);
        for (aba, nome) in [(Aba::Online, "Online".to_string()), (Aba::Todos, "Todos".into()), (Aba::Pendentes, if pedidos > 0 { format!("Pendentes ({pedidos})") } else { "Pendentes".into() }), (Aba::Bloqueados, "Bloqueados".into())] {
            let b = egui::Button::new(RichText::new(nome).color(if nav.aba == aba { TEXT } else { MUTED })).fill(if nav.aba == aba { BG_INPUT } else { Color32::TRANSPARENT }).corner_radius(6.0);
            if ui.add(b).clicked() {
                nav.aba = aba;
            }
        }
    });
    let lista = amigos_da_aba(d, nav.aba);
    egui::CentralPanel::default().frame(egui::Frame::new().fill(BG_PRI).inner_margin(egui::Margin::symmetric(24, 16))).show(ui, |ui| {
        if lista.is_empty() {
            let t = match nav.aba {
                Aba::Online => "Nenhum amigo online agora.",
                Aba::Todos => "Você ainda não tem amigos aqui. Por enquanto, adicione pelo app atual ou pelo resenha.io.",
                Aba::Pendentes => "Nenhum pedido de amizade.",
                Aba::Bloqueados => "Ninguém bloqueado.",
            };
            ui.label(RichText::new(t).color(MUTED));
            return;
        }
        // pendentes como no site (public/inbox.js): "Recebidos — N" (o mesmo número da aba) e "Enviados — N"
        let titulo = |t: String, ui: &mut egui::Ui| ui.label(RichText::new(t).font(FontId::new(12.0, bold())).color(MUTED));
        let recebidos = lista.iter().filter(|(_, r)| *r == Relacao::PediuParaMim).count();
        let mut enviados = (nav.aba == Aba::Pendentes).then(|| lista.len() - recebidos);
        match nav.aba {
            Aba::Pendentes => {
                titulo(format!("Recebidos — {recebidos}"), ui);
                if recebidos == 0 {
                    ui.label(RichText::new("Nenhum pedido recebido esperando resposta.").color(MUTED));
                }
            }
            a => {
                titulo(format!("{} — {}", match a { Aba::Online => "Online", Aba::Todos => "Todos os amigos", _ => "Bloqueados" }, lista.len()), ui);
            }
        }
        egui::ScrollArea::vertical().id_salt("amigos-lista").show(ui, |ui| {
            ui.spacing_mut().item_spacing.y = 2.0;
            for (p, rel) in lista {
                if rel == Relacao::EuPedi && let Some(n) = enviados.take() {
                    ui.add_space(12.0);
                    titulo(format!("Enviados — {n}"), ui);
                }
                let (r, resp) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 56.0), Sense::click());
                resp.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, true, &p.nome));
                if resp.hovered() {
                    ui.painter().rect_filled(r, 8.0, HOVER);
                    ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
                }
                avatar(ui, pos2(r.left() + 26.0, r.center().y), 16.0, &p.nome, (rel != Relacao::Bloqueado).then_some(p.status), if resp.hovered() { HOVER } else { BG_PRI });
                let x = r.left() + 54.0;
                let g = texto_cortado(ui, &p.nome, FontId::new(15.0, bold()), TEXT, r.right() - x - 8.0);
                ui.painter().galley(pos2(x, r.top() + 9.0), g, TEXT);
                let sub = match rel {
                    Relacao::PediuParaMim => "Pediu para ser seu amigo".to_string(),
                    Relacao::EuPedi => "Você pediu amizade".into(),
                    Relacao::Bloqueado => "Bloqueado".into(),
                    Relacao::Amigo if !p.recado.is_empty() => p.recado.clone(),
                    Relacao::Amigo => texto_status(p.status).into(),
                };
                let g = texto_cortado(ui, &sub, FontId::proportional(13.0), MUTED, r.right() - x - 8.0);
                ui.painter().galley(pos2(x, r.top() + 30.0), g, MUTED);
                crate::entrar::foco(ui, &resp, r);
                // clique no amigo: abre a conversa direta com ele, se já existe
                if resp.clicked() {
                    if let Some(c) = d.conversas.values().find(|c| c.pessoas == [p.id.clone()]) {
                        nav.vista = Vista::Conversa(c.id.clone());
                    }
                }
            }
        });
    });
}

fn conversa(ui: &mut egui::Ui, d: &Dados, c: &Conversa, nav: &mut Nav) {
    let nome = nome_conversa(d, c);
    let st = (c.pessoas.len() == 1).then(|| d.pessoas.get(&c.pessoas[0]).map_or(Status::Offline, |p| p.status));
    topo(ui, "topo-conversa", |ui| {
        let (r, _) = ui.allocate_exact_size(Vec2::splat(28.0), Sense::hover());
        avatar(ui, r.center(), 12.0, &nome, st, BG_PRI);
        ui.label(RichText::new(&nome).font(FontId::new(16.0, bold())));
        if let Some(s) = st {
            ui.label(RichText::new(texto_status(s)).color(MUTED));
        }
    });
    crate::mensagens::chat(ui, d, None, &mut nav.chat, &mut nav.acoes, &c.id, &format!("@{nome}"));
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::json;

    /// Conta de exemplo, também usada nas fotos das telas.
    pub fn exemplo() -> Dados {
        let mut x = Dados::default();
        let u = |id: &str, nome: &str, st: &str| json!({ "id": id, "username": nome.to_lowercase(), "display_name": nome, "status": st });
        let d = json!({
            "user": u("1", "Ana", "online"),
            "users": [u("2", "Beto", "offline"), u("3", "Caio", "dnd"), u("4", "Dani", "idle"), u("5", "Edu", "online")],
            "guilds": [
                { "id": "10", "name": "Turma do Café", "owner_id": "1",
                  "channels": [
                    { "id": "40", "type": 4, "name": "Conversa", "position": 1 },
                    { "id": "41", "type": 4, "name": "Jogos", "position": 4 },
                    { "id": "20", "type": 0, "name": "avisos-gerais", "position": 0 },
                    { "id": "22", "type": 0, "name": "geral", "position": 2, "parent_id": "40" },
                    { "id": "23", "type": 0, "name": "memes", "position": 3, "parent_id": "40" },
                    { "id": "21", "type": 2, "name": "Sala da turma", "position": 5, "parent_id": "41" },
                    { "id": "24", "type": 15, "name": "dicas", "position": 6, "parent_id": "41" },
                    { "id": "25", "type": 0, "name": "perdido", "position": 7, "parent_id": "999" }],
                  "members": [{ "user_id": "1" }, { "user_id": "2", "nickname": "Betinho" }, { "user_id": "3" }, { "user_id": "4" }, { "user_id": "5" }],
                  "voice_states": [{ "channel_id": "21", "user_id": "5", "screen": 1 }, { "channel_id": "21", "user_id": "4", "mute": 1 }] },
                { "id": "11", "name": "rpg", "owner_id": "3", "channels": [], "members": [{ "user_id": "1" }, { "user_id": "3" }] },
                { "id": "12", "name": "<Clã> Secreto", "owner_id": "3", "everyone_view": 0, "channels_hidden": true, "channels": [], "members": [{ "user_id": "1" }, { "user_id": "3" }] }],
            "dms": [
                { "id": "30", "recipients": [u("1", "Ana", "online"), u("3", "Caio", "dnd")] },
                { "id": "31", "recipients": [u("1", "Ana", "online"), u("2", "Beto", "offline"), u("5", "Edu", "online")] },
                { "id": "32", "recipients": [u("1", "Ana", "online"), u("4", "Dani", "idle")] }],
            "relationships": [
                { "user": u("3", "Caio", "dnd"), "type": 1 }, { "user": u("4", "Dani", "idle"), "type": 1 },
                { "user": u("2", "Beto", "offline"), "type": 1 }, { "user": u("6", "Fabi", "offline"), "type": 3 },
                { "user": u("7", "Gui", "offline"), "type": 2 }, { "user": u("8", "Hugo", "online"), "type": 4 }],
            "unread": { "23": { "count": 2, "last_id": "900" }, "24": { "count": 1, "last_id": "905", "mentions": 1 }, "32": { "count": 3, "last_id": "990" } },
            "dm_voice": [],
        });
        assert!(x.aplicar("READY", &d));
        // chat: o canal que abre primeiro no servidor e a conversa com o Caio
        let h = crate::chat::agora_ms() - 3 * 3_600_000;
        let m = |id: &str, de: &str, t: &str, min: i64| crate::chat::tests::msg(id, de, t, h + min * 60_000);
        let mut resp = m("105", "3", "*Eu vou*, mas chego atrasado ~~como sempre~~", 30);
        resp["reply"] = json!({ "id": "101", "content": "Bom dia, turma! Amanhã tem ranked às 20h.", "author": { "id": "1" } });
        resp["edited_at"] = json!(h);
        let mut riso = m("106", "4", "Sem ||spoiler|| do episódio de ontem, por favor", 41);
        riso["reactions"] = json!([{ "emoji": "😂", "users": ["2", "5"] }]);
        let mut foto = m("107", "5", "olha o print", 50);
        foto["attachments"] = json!([{ "url": "/files/0123456789abcdef01234567.png/print.png", "name": "print.png", "type": "image/png", "width": 1280, "height": 720 }]);
        x.chat.carregou("20", &json!([
            m("101", "1", "Bom dia, **turma**! Amanhã tem `ranked` às 20h.", 0),
            m("102", "2", "bora! <@1> leva o café", 12),
            m("103", "2", "e alguém viu https://resenha.io/novidades ?", 13),
            resp, riso, foto,
        ]), true, crate::chat::POR_VEZ);
        x.chat.carregou("30", &json!([m("201", "3", "fechou então, até amanhã", 5), m("202", "1", "até!", 6)]), true, crate::chat::POR_VEZ);
        x.chat.digitou("20", "4");
        x
    }

    #[test]
    fn chat_na_tela() {
        let d = exemplo();
        let mut nav = Nav { vista: Vista::Servidor("10".into()), ..Nav::default() };
        assert_eq!(nav.canal_aberto(&d).as_deref(), Some("20"));
        nav.canal.insert("10".into(), "21".into());
        assert_eq!(nav.canal_aberto(&d), None, "sala de voz: sem chat");
        nav.vista = Vista::Conversa("30".into());
        assert_eq!(nav.canal_aberto(&d).as_deref(), Some("30"));
        nav.vista = Vista::Amigos;
        assert_eq!(nav.canal_aberto(&d), None);
        assert_eq!(d.chat.canais["20"].msgs.len(), 6);
    }

    #[test]
    fn letras_do_servidor() {
        assert_eq!((iniciais("Turma do Café").as_str(), iniciais("rpg").as_str(), iniciais("  ").as_str()), ("TD", "R", "?"));
        assert_eq!((iniciais("<Clã> do Zé").as_str(), iniciais("[BR] 2 Turma").as_str(), iniciais("🎮").as_str()), ("CD", "B2", "🎮"), "sinais na frente não viram letra");
    }

    #[test]
    fn canais_em_arvore() {
        let d = exemplo();
        let g = d.grupo("10").unwrap();
        let arv = arvore(g);
        let nomes: Vec<(Option<&str>, Vec<&str>)> = arv.iter().map(|(k, v)| (k.map(|k| k.nome.as_str()), v.iter().map(|c| c.nome.as_str()).collect())).collect();
        assert_eq!(nomes, [(None, vec!["avisos-gerais", "perdido"]), (Some("Conversa"), vec!["geral", "memes"]), (Some("Jogos"), vec!["Sala da turma", "dicas"])], "categoria que não existe: fica solto");
        let mut nav = Nav { vista: Vista::Servidor("10".into()), ..Nav::default() };
        assert_eq!(nav.canal(g).unwrap().nome, "avisos-gerais", "abre no primeiro canal que não é de voz");
        nav.canal.insert("10".into(), "23".into());
        assert_eq!(nav.canal(g).unwrap().nome, "memes", "volta no último aberto");
        assert!(nav.canal(d.grupo("11").unwrap()).is_none());
    }

    /// Servidor privado sem cargo (achado do QA na N1c): o texto do site, com cadeado, na coluna e no meio.
    #[test]
    fn servidor_privado_sem_cargo() {
        let mut d = exemplo();
        assert_eq!(sem_canais(&d, d.grupo("11").unwrap()), "Este servidor ainda não tem canais.");
        assert_eq!(sem_canais(&d, d.grupo("12").unwrap()), "🔒 Servidor privado: os canais aparecem quando a moderação te der um cargo.");
        d.aplicar("GUILD_UPDATE", &json!({ "id": "12", "everyone_view": 1 }));
        assert_eq!(sem_canais(&d, d.grupo("12").unwrap()), "Carregando os canais…", "ganhou acesso: pede a lista (tela) e avisa que está vindo");
    }

    #[test]
    fn marcas_e_numeros() {
        let mut d = exemplo();
        assert_eq!(pendencias(&d, d.grupo("10").unwrap()), (true, 1));
        assert_eq!(pendencias(&d, d.grupo("11").unwrap()), (false, 0));
        assert_eq!(nao_lidas_diretas(&d), 3);
        d.aplicar("READ_STATE", &json!({ "channel_id": "32", "last_id": "990", "latest": true }));
        assert_eq!(nao_lidas_diretas(&d), 0);
    }

    #[test]
    fn membros_e_presenca() {
        let mut d = exemplo();
        let g = d.grupo("10").unwrap().clone();
        fn nomes(v: Vec<(String, &Pessoa)>) -> Vec<String> {
            v.into_iter().map(|(n, _)| n).collect()
        }
        let (on, off) = membros(&d, &g);
        assert_eq!(nomes(on), ["Ana", "Caio", "Dani", "Edu"], "ausente e não perturbe contam como online");
        assert_eq!(nomes(off), ["Betinho"], "apelido no servidor");
        d.aplicar("PRESENCE", &json!({ "id": "5", "status": "offline" }));
        assert_eq!(nomes(membros(&d, &g).1), ["Betinho", "Edu"]);
        assert_eq!(na_sala(&d, Some(&g), "21").iter().map(|(n, v, id)| (n.as_str(), v.tela, v.mudo, *id)).collect::<Vec<_>>(), [("Dani", false, true, "4"), ("Edu", true, false, "5")]);
    }

    #[test]
    fn conversas_e_amigos() {
        let d = exemplo();
        let ordem: Vec<String> = conversas(&d).into_iter().map(|(_, n)| n).collect();
        assert_eq!(ordem, ["Dani", "Beto, Edu", "Caio"], "com mensagem nova primeiro, depois por nome");
        let nomes = |a| amigos_da_aba(&d, a).into_iter().map(|(p, _)| p.nome.as_str()).collect::<Vec<_>>();
        assert_eq!(nomes(Aba::Online), ["Caio", "Dani"]);
        assert_eq!(nomes(Aba::Todos), ["Beto", "Caio", "Dani"]);
        assert_eq!(nomes(Aba::Pendentes), ["Fabi", "Hugo"], "recebidos primeiro, depois os enviados");
        assert_eq!(nomes(Aba::Bloqueados), ["Gui"]);
    }

    #[test]
    fn sala_de_voz_entrar_e_painel() {
        use egui_kittest::Harness;
        use egui_kittest::kittest::Queryable;
        struct T {
            d: Dados,
            nav: Nav,
            fontes: bool,
        }
        let voz = |t: &T| t.nav.acoes.iter().filter(|a| matches!(a, Acao::Voz(_))).cloned().collect::<Vec<_>>();
        let mut nav = Nav { vista: Vista::Servidor("10".into()), ..Nav::default() };
        nav.canal.insert("10".into(), "21".into());
        let mut h = Harness::builder().with_size(Vec2::new(1000.0, 640.0)).build_ui_state(
            |ui, t: &mut T| {
                if !t.fontes {
                    crate::ui::fonts(ui.ctx()); // a família "bold" só vale a partir do quadro seguinte
                    t.fontes = true;
                    return;
                }
                tela(ui, &t.d, &mut t.nav);
            },
            T { d: exemplo(), nav, fontes: false },
        );
        h.run_steps(3);
        assert!(h.query_by_label("Voz conectada").is_none(), "fora de chamada: sem o painel");
        h.get_by_label("Entrar na sala").click();
        h.run_steps(2);
        assert_eq!(voz(h.state()), [Acao::Voz(Pedido::Entrar("21".into()))]);

        let t = h.state_mut();
        t.nav.acoes.clear();
        t.nav.voz = Painel { sala: Some("21".into()), fase: Fase::Conectada, falando: ["5".to_string()].into(), ..Painel::default() };
        h.run_steps(3);
        assert!(h.query_by_label("Voz conectada").is_some() && h.query_by_label("Sala da turma / Turma do Café").is_some());
        assert!(h.query_by_label("Você está nesta sala.").is_some() && h.query_by_label("Entrar na sala").is_none());
        h.get_by_label("Mudo").click();
        h.run_steps(2);
        h.get_by_label("Sair").click();
        h.run_steps(2);
        assert_eq!(voz(h.state()), [Acao::Voz(Pedido::Mudo(true)), Acao::Voz(Pedido::Sair)]);

        // a chamada acabou sem a pessoa pedir: o motivo aparece na sala
        let t = h.state_mut();
        t.nav.voz = Painel { aviso: Some("Você saiu da sala.".into()), ..Painel::default() };
        h.run_steps(3);
        assert!(h.query_by_label("Você saiu da sala.").is_some() && h.query_by_label("Voz conectada").is_none());
    }

    #[test]
    fn servidor_que_sumiu() {
        let mut d = exemplo();
        let mut nav = Nav { vista: Vista::Servidor("11".into()), ..Nav::default() };
        nav.conferir(&d);
        assert_eq!(nav.servidor(), Some("11"));
        d.aplicar("GUILD_DELETE", &json!({ "id": "11" }));
        nav.conferir(&d);
        assert_eq!(nav.vista, Vista::Amigos);
        nav.vista = Vista::Conversa("404".into());
        nav.conferir(&Dados::default());
        assert_eq!(nav.vista, Vista::Conversa("404".into()), "antes da conexão trazer a conta, não mexe");
    }
}
