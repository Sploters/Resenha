// O que o app sabe da conta: pessoas, servidores, conversas, amigos, não lidas e quem está nas salas. Montado com o READY e
// mantido pelos eventos do servidor (os mesmos do site, public/gateway.js). Fica na memória; só as últimas mensagens de cada
// canal também vão para o PC (historico.rs).
#![allow(dead_code)] // parte destes dados só aparece na tela com os canais e o chat
use std::collections::{HashMap, HashSet};

use serde_json::Value;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Status {
    Online,
    Ausente,
    Ocupado,
    #[default]
    Offline,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Pessoa {
    pub id: String,
    pub usuario: String,
    pub nome: String,
    pub avatar: Option<String>,
    pub cor: Option<String>,
    pub status: Status,
    pub recado: String,
}

/// O que a pessoa pode fazer num canal (os mesmos números de server/chperms.js).
pub const ENVIAR: u32 = 1;
pub const ANEXAR: u32 = 2;
pub const REAGIR: u32 = 4;
const CANAL_TUDO: u32 = 63;
/// E no servidor inteiro, pelos cargos (PERM em public/state.js).
const VER: u32 = 64; // num cargo: vê os canais de um servidor privado
const ADMIN: u32 = 1;
const GERIR_CANAIS: u32 = 4;
const GERIR_MENSAGENS: u32 = 8;

/// Canal de um servidor. `tipo`: 0 texto, 2 voz, 4 categoria, 5 avisos, 15 fórum, 16 galeria, 17 documento (public/state.js).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Canal {
    pub id: String,
    pub nome: String,
    pub tipo: u8,
    pub posicao: i64,
    pub pai: Option<String>,
    pub sincronizado: bool, // dentro de uma categoria: segue as permissões dela
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Cargo {
    pub id: String,
    pub nome: String,
    pub perms: u32,  // no servidor
    pub canais: u32, // o que devolve nos canais de um servidor privado (ch_allow)
}

/// Ajuste de permissão de um canal ou categoria para um cargo (ou para todos: "everyone").
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Ajuste {
    pub alvo: String,
    pub permite: u32,
    pub nega: u32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Membro {
    pub apelido: Option<String>,
    pub cargos: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Grupo {
    pub id: String,
    pub nome: String,
    pub icone: Option<String>,
    pub dono: String,
    pub canais: Vec<Canal>,
    pub membros: HashMap<String, Membro>,
    pub cargos: Vec<Cargo>,
    pub todos: u32, // o que o @everyone pode nos canais (63 = tudo)
    pub ajustes: HashMap<String, Vec<Ajuste>>, // por canal ou categoria
    pub todos_veem: bool, // falso: servidor privado, só vê os canais quem tem um cargo com acesso
    pub escondido: bool,  // não vejo os canais: o servidor não manda a lista nem as mudanças deles
    pub buscando: bool,   // a lista de canais já foi pedida de novo
    pub emojis: HashMap<String, String>, // número -> arquivo
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Conversa {
    pub id: String,
    pub pessoas: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Relacao {
    Amigo,
    Bloqueado,
    PediuParaMim,
    EuPedi,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct NaoLidas {
    pub quantas: u32,
    pub mencoes: u32,
    pub ultima: String,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Voz {
    pub canal: String,
    pub mudo: bool,
    pub surdo: bool,
    pub camera: bool,
    pub tela: bool,
}

#[derive(Clone, Debug, Default)]
pub struct Dados {
    pub eu: String,
    pub pessoas: HashMap<String, Pessoa>,
    pub servidores: Vec<Grupo>,
    pub conversas: HashMap<String, Conversa>,
    pub relacoes: HashMap<String, Relacao>,
    pub nao_lidas: HashMap<String, NaoLidas>,
    pub voz: HashMap<String, Voz>,
    pub chat: crate::chat::Chat,
    /// canal com o chat na tela (a janela à vista): mensagem nova nele não conta como não lida
    pub aberto: Option<String>,
    /// os da conta (/api/me/settings): como cada canal avisa, sons, modo foco (avisos.rs)
    pub ajustes: Value,
    /// chegou o READY: o histórico do PC fica só com os canais que a pessoa ainda vê
    podar: bool,
    /// a conta veio do PC (abriu sem internet): o READY de verdade ainda não chegou
    pub do_pc: bool,
}

fn txt(v: &Value) -> String {
    v.as_str().unwrap_or("").to_string()
}

fn opc(v: &Value) -> Option<String> {
    v.as_str().filter(|s| !s.is_empty()).map(str::to_string)
}

fn lista(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}

/// Liga e desliga vêm como verdadeiro/falso ou 0/1 (colunas do banco).
fn sim(v: &Value) -> bool {
    v.as_bool().unwrap_or_else(|| v.as_i64().is_some_and(|n| n != 0))
}

/// `a` é mais nova que `b`? Os números das mensagens são grandes e vêm como texto: compara pelo tamanho e depois letra a letra.
fn mais_nova(a: &str, b: &str) -> bool {
    (a.len(), a) > (b.len(), b)
}

fn status(v: &Value) -> Status {
    match v.as_str() {
        Some("online") => Status::Online,
        Some("idle") => Status::Ausente,
        Some("dnd") => Status::Ocupado,
        _ => Status::Offline,
    }
}

fn pessoa(v: &Value) -> Option<Pessoa> {
    let usuario = txt(&v["username"]);
    Some(Pessoa {
        id: opc(&v["id"])?,
        nome: opc(&v["display_name"]).unwrap_or_else(|| usuario.clone()),
        usuario,
        avatar: opc(&v["avatar"]),
        cor: opc(&v["color"]),
        status: status(&v["status"]),
        recado: txt(&v["custom_status"]),
    })
}

fn canal(v: &Value) -> Option<Canal> {
    Some(Canal {
        id: opc(&v["id"])?,
        nome: txt(&v["name"]),
        tipo: v["type"].as_u64()? as u8,
        posicao: v["position"].as_i64().unwrap_or(0),
        pai: opc(&v["parent_id"]),
        sincronizado: v["perm_sync"].as_i64() != Some(0),
    })
}

fn bits(v: &Value) -> u32 {
    v.as_i64().unwrap_or(0) as u32
}

fn cargo(v: &Value) -> Option<Cargo> {
    Some(Cargo { id: opc(&v["id"])?, nome: txt(&v["name"]), perms: bits(&v["perms"]), canais: bits(&v["ch_allow"]) })
}

fn ajustes(v: &Value) -> Vec<Ajuste> {
    lista(v).filter_map(|o| Some(Ajuste { alvo: opc(&o["target"])?, permite: bits(&o["allow"]), nega: bits(&o["deny"]) })).collect()
}

fn canais(v: &Value) -> Vec<Canal> {
    let mut c: Vec<Canal> = lista(v).filter_map(canal).collect();
    c.sort_by_key(|c| c.posicao);
    c
}

fn ajustes_dos_canais(v: &Value) -> HashMap<String, Vec<Ajuste>> {
    v.as_object().into_iter().flatten().map(|(c, l)| (c.clone(), ajustes(l))).collect()
}

fn emojis(v: &Value) -> HashMap<String, String> {
    lista(v).filter_map(|e| Some((opc(&e["id"])?, opc(&e["url"])?))).collect()
}

/// Servidor sem o ajuste: todo mundo pode tudo.
fn de_todos(v: &Value) -> u32 {
    v.as_i64().map_or(CANAL_TUDO, |n| n as u32 & CANAL_TUDO)
}

fn membro(v: &Value) -> Membro {
    Membro { apelido: opc(&v["nickname"]), cargos: lista(&v["roles"]).filter_map(opc).collect() }
}

fn voz(v: &Value) -> Option<(String, Voz)> {
    let s = Voz { canal: opc(&v["channel_id"])?, mudo: sim(&v["mute"]), surdo: sim(&v["deaf"]), camera: sim(&v["video"]), tela: sim(&v["screen"]) };
    Some((opc(&v["user_id"])?, s))
}

impl Dados {
    pub fn grupo(&self, id: &str) -> Option<&Grupo> {
        self.servidores.iter().find(|g| g.id == id)
    }

    fn grupo_mut(&mut self, v: &Value) -> Option<&mut Grupo> {
        let id = v.as_str()?;
        self.servidores.iter_mut().find(|g| g.id == id)
    }

    /// Arquivo de um emoji de qualquer servidor da pessoa.
    pub fn emoji(&self, id: &str) -> Option<&str> {
        self.servidores.iter().find_map(|g| g.emojis.get(id)).map(String::as_str)
    }

    /// A pessoa vê os canais deste servidor? (canViewGuild do site)
    pub fn ve(&self, g: &Grupo) -> bool {
        let meus = g.membros.get(&self.eu).map(|m| m.cargos.as_slice()).unwrap_or_default();
        g.todos_veem || g.dono == self.eu || g.cargos.iter().any(|r| meus.contains(&r.id) && (r.canais & VER != 0 || r.perms & (ADMIN | GERIR_CANAIS) != 0))
    }

    /// Mudou cargo ou acesso (syncPrivChannels do site): quem deixou de ver perde os canais e as mensagens na hora, porque dali
    /// em diante o servidor não avisa mais o que muda neles. Quem volta a ver pede a lista de novo (chat::Acao::Canais).
    fn conferir_acesso(&mut self, id: &str) {
        let Some(i) = self.servidores.iter().position(|g| g.id == id) else { return };
        let ve = self.ve(&self.servidores[i]);
        let g = &mut self.servidores[i];
        g.buscando = false;
        if ve || g.escondido {
            return;
        }
        g.escondido = true;
        g.ajustes.clear();
        for c in std::mem::take(&mut g.canais) {
            self.chat.esquecer(&c.id);
            self.nao_lidas.remove(&c.id);
            self.voz.retain(|_, s| s.canal != c.id);
        }
    }

    /// Canais de um servidor privado, pedidos de novo (GET /guilds/:id/channels).
    pub fn canais_chegaram(&mut self, id: &str, v: &Value) {
        let Some(i) = self.servidores.iter().position(|g| g.id == id) else { return };
        if !self.ve(&self.servidores[i]) {
            return; // perdeu o cargo de novo enquanto a lista vinha
        }
        let g = &mut self.servidores[i];
        g.canais = canais(&v["channels"]);
        g.ajustes = ajustes_dos_canais(&v["channel_perms"]);
        (g.escondido, g.buscando) = (false, false);
        self.voz.extend(lista(&v["voice_states"]).filter_map(voz));
    }

    /// A pessoa pode fazer isto (ENVIAR, REAGIR…) neste canal? Espelho de chPerms do site (public/state.js): serve para a tela
    /// não oferecer o que o servidor vai recusar; quem decide é ele.
    pub fn pode(&self, g: &Grupo, canal: &str, bit: u32) -> bool {
        let Some(c) = g.canais.iter().find(|c| c.id == canal) else { return true };
        if g.dono == self.eu {
            return true;
        }
        let meus: &[String] = g.membros.get(&self.eu).map(|m| m.cargos.as_slice()).unwrap_or_default();
        let (mut geral, mut base) = (0, g.todos);
        for r in g.cargos.iter().filter(|r| meus.contains(&r.id)) {
            geral |= r.perms;
            base |= r.canais & CANAL_TUDO;
        }
        if geral & (ADMIN | GERIR_CANAIS) != 0 {
            return true;
        }
        // avisos e documento: por padrão só escreve quem gerencia mensagens
        if matches!(c.tipo, 5 | 17) && geral & GERIR_MENSAGENS == 0 {
            base &= !(ENVIAR | ANEXAR);
        }
        let fonte = c.pai.as_ref().filter(|p| c.sincronizado && g.canais.iter().any(|x| x.id == **p && x.tipo == 4)).unwrap_or(&c.id);
        let v = g.ajustes.get(fonte).map(Vec::as_slice).unwrap_or_default();
        if let Some(a) = v.iter().find(|a| a.alvo == "everyone") {
            base = (base & !a.nega) | a.permite;
        }
        // entre os cargos da pessoa, permitir vence negar
        let (mut permite, mut nega) = (0, 0);
        for a in v.iter().filter(|a| meus.contains(&a.alvo)) {
            permite |= a.permite;
            nega |= a.nega;
        }
        ((base & !nega) | permite) & bit != 0
    }

    pub fn amigos(&self) -> impl Iterator<Item = &Pessoa> {
        self.relacoes.iter().filter(|(_, r)| **r == Relacao::Amigo).filter_map(|(id, _)| self.pessoas.get(id))
    }

    fn juntar_pessoa(&mut self, v: &Value) {
        if let Some(mut p) = pessoa(v) {
            if let (None, Some(velha)) = (v.get("status"), self.pessoas.get(&p.id)) {
                p.status = velha.status;
            }
            self.pessoas.insert(p.id.clone(), p);
        }
    }

    /// Servidor inteiro: no READY, ao entrar num novo e quando volta a ser visto.
    fn juntar_servidor(&mut self, v: &Value) {
        let Some(id) = opc(&v["id"]) else { return };
        for u in lista(&v["users"]) {
            self.juntar_pessoa(u);
        }
        if let Some(velho) = self.grupo(&id) {
            let dele: Vec<String> = velho.canais.iter().map(|c| c.id.clone()).collect();
            self.voz.retain(|_, s| !dele.contains(&s.canal));
        }
        self.voz.extend(lista(&v["voice_states"]).filter_map(voz));
        let g = Grupo {
            nome: txt(&v["name"]),
            icone: opc(&v["icon"]),
            dono: txt(&v["owner_id"]),
            canais: canais(&v["channels"]),
            membros: lista(&v["members"]).filter_map(|m| Some((opc(&m["user_id"])?, membro(m)))).collect(),
            cargos: lista(&v["roles"]).filter_map(cargo).collect(),
            todos: de_todos(&v["everyone_perms"]),
            ajustes: ajustes_dos_canais(&v["channel_perms"]),
            todos_veem: v["everyone_view"].as_i64() != Some(0),
            escondido: sim(&v["channels_hidden"]),
            buscando: false,
            emojis: emojis(&v["emojis"]),
            id,
        };
        match self.servidores.iter_mut().find(|x| x.id == g.id) {
            Some(x) => *x = g,
            None => self.servidores.push(g),
        }
    }

    fn juntar_conversa(&mut self, v: &Value) {
        let Some(id) = opc(&v["id"]) else { return };
        for u in lista(&v["recipients"]) {
            self.juntar_pessoa(u);
        }
        let pessoas = lista(&v["recipients"]).filter_map(|u| opc(&u["id"])).filter(|u| *u != self.eu).collect();
        self.conversas.insert(id.clone(), Conversa { id, pessoas });
    }

    fn relacao(&mut self, v: &Value) {
        let Some(id) = opc(&v["user"]["id"]) else { return };
        self.juntar_pessoa(&v["user"]);
        let r = match v["type"].as_u64() {
            Some(1) => Relacao::Amigo,
            Some(2) => Relacao::Bloqueado,
            Some(3) => Relacao::PediuParaMim,
            Some(4) => Relacao::EuPedi,
            _ => {
                self.relacoes.remove(&id);
                return;
            }
        };
        self.relacoes.insert(id, r);
    }

    fn pronto(&mut self, d: &Value) {
        // depois de reconectar, o chat vem de novo do servidor (pode ter perdido mensagens no meio)
        let aberto = self.aberto.take();
        let ajustes = std::mem::take(&mut self.ajustes);
        *self = Dados { eu: txt(&d["user"]["id"]), aberto, ajustes, podar: true, ..Dados::default() };
        self.juntar_pessoa(&d["user"]);
        for u in lista(&d["users"]) {
            self.juntar_pessoa(u);
        }
        for g in lista(&d["guilds"]) {
            self.juntar_servidor(g);
        }
        for c in lista(&d["dms"]) {
            self.juntar_conversa(c);
        }
        for r in lista(&d["relationships"]) {
            self.relacao(r);
        }
        self.voz.extend(lista(&d["dm_voice"]).filter_map(voz));
        for (canal, u) in d["unread"].as_object().into_iter().flatten() {
            let n = |k: &str| u[k].as_u64().unwrap_or(0) as u32;
            self.nao_lidas.insert(canal.clone(), NaoLidas { quantas: n("count"), mencoes: n("mentions") + n("everyone"), ultima: txt(&u["last_id"]) });
        }
    }

    /// Mensagem nova em qualquer canal: conta como não lida, menos no canal que está na tela (o chat marca como lida) e
    /// nos silenciados (avisos.rs, as regras do site).
    fn mensagem(&mut self, d: &Value) -> bool {
        let (Some(canal), Some(id)) = (opc(&d["channel_id"]), opc(&d["id"])) else { return false };
        if self.aberto.as_deref() == Some(canal.as_str()) {
            return false;
        }
        let Some(c) = crate::avisos::classe(self, d, crate::chat::agora_ms()).filter(|c| c.conta) else { return false };
        let u = self.nao_lidas.entry(canal).or_default();
        u.quantas += 1;
        u.mencoes += u32::from(c.mencao);
        u.ultima = id;
        true
    }

    /// O que guardar no PC (historico.rs) desde a última vez.
    pub fn lote(&mut self) -> crate::historico::Lote {
        let mut l = self.chat.lote();
        if std::mem::take(&mut self.podar) {
            let mut ver: HashSet<String> = self.conversas.keys().cloned().collect();
            ver.extend(self.servidores.iter().filter(|g| self.ve(g)).flat_map(|g| g.canais.iter().map(|c| c.id.clone())));
            l.manter = Some(ver);
        }
        l
    }

    /// Aplica um evento do servidor. Devolve se ele mudou algo que a tela mostra.
    /// A conta guardada no PC (o último READY, historico.rs), para abrir sem internet: não poda o histórico, e o READY de
    /// verdade troca tudo quando a conexão volta.
    pub fn guardada(v: &Value) -> Dados {
        let mut d = Dados::default();
        d.pronto(v);
        (d.podar, d.do_pc) = (false, true);
        d
    }

    pub fn aplicar(&mut self, t: &str, d: &Value) -> bool {
        let mudou = self.evento(t, d);
        if matches!(t, "GUILD_UPDATE" | "ROLE_UPDATE" | "ROLE_DELETE" | "ROLE_MEMBERS_ADD" | "MEMBER_UPDATE") {
            let id = if t == "GUILD_UPDATE" { &d["id"] } else { &d["guild_id"] };
            self.conferir_acesso(id.as_str().unwrap_or(""));
        }
        mudou
    }

    fn evento(&mut self, t: &str, d: &Value) -> bool {
        match t {
            "READY" => self.pronto(d),
            "USER_UPDATE" => self.juntar_pessoa(d),
            "PRESENCE" => {
                let Some(p) = d["id"].as_str().and_then(|id| self.pessoas.get_mut(id)) else { return false };
                let novo = status(&d["status"]);
                if p.status == novo {
                    return false;
                }
                p.status = novo;
            }
            // abriu um servidor: quem está online nele agora (o resto, offline)
            "PRESENCE_SYNC" => {
                let Some(g) = d["guild_id"].as_str().and_then(|id| self.grupo(id)) else { return false };
                let ids: Vec<String> = g.membros.keys().cloned().collect();
                let on: HashMap<&str, Status> = lista(&d["online"]).filter_map(|x| Some((x[0].as_str()?, status(&x[1])))).collect();
                for id in ids {
                    if let Some(p) = self.pessoas.get_mut(&id) {
                        p.status = on.get(id.as_str()).copied().unwrap_or_default();
                    }
                }
            }
            "GUILD_CREATE" => self.juntar_servidor(d),
            "GUILD_UPDATE" => {
                let Some(g) = self.grupo_mut(&d["id"]) else { return false };
                if let Some(n) = opc(&d["name"]) {
                    g.nome = n;
                }
                if d.get("icon").is_some() {
                    g.icone = opc(&d["icon"]);
                }
                if let Some(o) = opc(&d["owner_id"]) {
                    g.dono = o;
                }
                if d.get("everyone_perms").is_some() {
                    g.todos = de_todos(&d["everyone_perms"]);
                }
                if d.get("everyone_view").is_some() {
                    g.todos_veem = d["everyone_view"].as_i64() != Some(0);
                }
            }
            "EMOJIS_UPDATE" => {
                let Some(g) = self.grupo_mut(&d["guild_id"]) else { return false };
                g.emojis = emojis(&d["emojis"]);
            }
            "ROLE_UPDATE" => {
                let (Some(g), Some(c)) = (self.grupo_mut(&d["guild_id"]), cargo(&d["role"])) else { return false };
                match g.cargos.iter_mut().find(|x| x.id == c.id) {
                    Some(x) => *x = c,
                    None => g.cargos.push(c),
                }
            }
            "ROLE_DELETE" => {
                let (Some(g), Some(id)) = (self.grupo_mut(&d["guild_id"]), opc(&d["id"])) else { return false };
                g.cargos.retain(|c| c.id != id);
                for m in g.membros.values_mut() {
                    m.cargos.retain(|c| *c != id);
                }
                for v in g.ajustes.values_mut() {
                    v.retain(|a| a.alvo != id);
                }
            }
            // servidor que virou privado: o cargo Membro para todos de uma vez
            "ROLE_MEMBERS_ADD" => {
                let (Some(g), Some(id)) = (self.grupo_mut(&d["guild_id"]), opc(&d["role_id"])) else { return false };
                for u in lista(&d["user_ids"]).filter_map(Value::as_str) {
                    if let Some(m) = g.membros.get_mut(u).filter(|m| !m.cargos.contains(&id)) {
                        m.cargos.push(id.clone());
                    }
                }
            }
            "CHANNEL_PERMS" => {
                let (Some(g), Some(id)) = (self.grupo_mut(&d["guild_id"]), opc(&d["channel_id"])) else { return false };
                if let Some(c) = g.canais.iter_mut().find(|c| c.id == id) {
                    c.sincronizado = d["perm_sync"].as_i64() != Some(0);
                }
                g.ajustes.insert(id, ajustes(&d["overwrites"]));
            }
            "GUILD_DELETE" => {
                let Some(i) = self.servidores.iter().position(|g| Some(g.id.as_str()) == d["id"].as_str()) else { return false };
                let g = self.servidores.remove(i);
                for c in &g.canais {
                    self.chat.esquecer(&c.id);
                }
                self.voz.retain(|_, s| !g.canais.iter().any(|c| c.id == s.canal));
                self.nao_lidas.retain(|c, _| !g.canais.iter().any(|x| x.id == *c));
            }
            "CHANNEL_CREATE" | "CHANNEL_UPDATE" => {
                let (Some(g), Some(c)) = (self.grupo_mut(&d["guild_id"]), canal(d)) else { return false };
                g.canais.retain(|x| x.id != c.id);
                g.canais.push(c);
                g.canais.sort_by_key(|c| c.posicao);
            }
            "CHANNEL_DELETE" => {
                let id = txt(&d["id"]);
                let Some(g) = self.grupo_mut(&d["guild_id"]) else { return false };
                g.canais.retain(|c| c.id != id);
                self.nao_lidas.remove(&id);
                self.chat.esquecer(&id);
                self.voz.retain(|_, s| s.canal != id);
            }
            "CHANNELS_ORDER" => {
                let Some(g) = self.grupo_mut(&d["guild_id"]) else { return false };
                for o in lista(&d["order"]) {
                    let Some(c) = g.canais.iter_mut().find(|c| Some(c.id.as_str()) == o["id"].as_str()) else { continue };
                    c.posicao = o["position"].as_i64().unwrap_or(c.posicao);
                    if o.get("parent_id").is_some() {
                        c.pai = opc(&o["parent_id"]);
                    }
                }
                g.canais.sort_by_key(|c| c.posicao);
            }
            "MEMBER_ADD" => {
                let Some(id) = opc(&d["member"]["user_id"]) else { return false };
                self.juntar_pessoa(&d["user"]);
                let Some(g) = self.grupo_mut(&d["guild_id"]) else { return false };
                g.membros.insert(id, membro(&d["member"]));
            }
            "MEMBER_UPDATE" => {
                let (Some(g), Some(id)) = (self.grupo_mut(&d["guild_id"]), opc(&d["user_id"])) else { return false };
                g.membros.insert(id, membro(d));
            }
            "MEMBER_REMOVE" => {
                let Some(g) = self.grupo_mut(&d["guild_id"]) else { return false };
                return d["user_id"].as_str().is_some_and(|id| g.membros.remove(id).is_some());
            }
            "DM_CREATE" => self.juntar_conversa(d),
            "RELATIONSHIP" => self.relacao(d),
            "USER_DELETE" => return d["id"].as_str().is_some_and(|id| self.relacoes.remove(id).is_some()),
            "VOICE_STATE" => {
                return match voz(d) {
                    Some((id, v)) => self.voz.insert(id, v.clone()) != Some(v),
                    None => d["user_id"].as_str().is_some_and(|id| self.voz.remove(id).is_some()),
                };
            }
            "MESSAGE_CREATE" => {
                let no_chat = self.chat.chegou(d);
                return self.mensagem(d) || no_chat;
            }
            "SETTINGS_UPDATE" => {
                self.ajustes = d["settings"].clone(); // mudou noutro aparelho
                return false;
            }
            "MESSAGE_UPDATE" => return self.chat.mudou(d),
            "MESSAGE_DELETE" => return self.chat.apagou(d),
            "TYPING" => {
                let (Some(canal), Some(quem)) = (d["channel_id"].as_str(), d["user_id"].as_str()) else { return false };
                if quem == self.eu || self.relacoes.get(quem) == Some(&Relacao::Bloqueado) {
                    return false;
                }
                self.chat.digitou(canal, quem);
            }
            // lido em outro aparelho (ou no app atual)
            "READ_STATE" => {
                let canal = txt(&d["channel_id"]);
                let Some(u) = self.nao_lidas.get(&canal) else { return false };
                if !sim(&d["latest"]) && mais_nova(&u.ultima, d["last_id"].as_str().unwrap_or("")) {
                    return false; // chegou mensagem depois do ponto lido lá
                }
                self.nao_lidas.remove(&canal);
            }
            _ => return false,
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn pronto() -> Dados {
        let mut x = Dados::default();
        let u = |id: &str, nome: &str, st: &str| json!({ "id": id, "username": nome.to_lowercase(), "display_name": nome, "avatar": "/avatars/1.webp", "status": st });
        let d = json!({
            "user": u("1", "Ana", "online"),
            "users": [u("1", "Ana", "online"), u("2", "Beto", "offline"), u("3", "Caio", "dnd")],
            "guilds": [{ "id": "10", "name": "Turma", "icon": null, "owner_id": "1",
                "channels": [{ "id": "21", "type": 2, "name": "Sala", "position": 1 }, { "id": "20", "type": 0, "name": "geral", "position": 0, "parent_id": null }],
                "members": [{ "user_id": "1", "roles": [] }, { "user_id": "2", "nickname": "Betinho", "roles": ["9"] }],
                "voice_states": [{ "channel_id": "21", "user_id": "2", "mute": true, "deaf": 0, "screen": 1 }] }],
            "dms": [{ "id": "30", "type": 1, "recipients": [u("1", "Ana", "online"), u("3", "Caio", "dnd")] }],
            "relationships": [{ "user": u("3", "Caio", "dnd"), "type": 1 }, { "user": u("4", "Dani", "offline"), "type": 3 }],
            "unread": { "20": { "count": 3, "last_id": "1000", "mentions": 1 } }, "dm_voice": [],
        });
        assert!(x.aplicar("READY", &d));
        x
    }

    #[test]
    fn ready() {
        let x = pronto();
        assert_eq!((x.eu.as_str(), x.pessoas.len(), x.servidores.len()), ("1", 4, 1));
        let g = x.grupo("10").unwrap();
        assert_eq!(g.canais.iter().map(|c| c.nome.as_str()).collect::<Vec<_>>(), ["geral", "Sala"], "na ordem do servidor");
        assert_eq!(g.membros["2"], Membro { apelido: Some("Betinho".into()), cargos: vec!["9".into()] });
        assert_eq!(x.voz["2"], Voz { canal: "21".into(), mudo: true, tela: true, ..Voz::default() });
        assert_eq!(x.conversas["30"].pessoas, ["3"], "a conversa não lista a própria pessoa");
        assert_eq!(x.amigos().map(|p| p.nome.as_str()).collect::<Vec<_>>(), ["Caio"]);
        assert_eq!(x.relacoes["4"], Relacao::PediuParaMim);
        assert_eq!(x.nao_lidas["20"], NaoLidas { quantas: 3, mencoes: 1, ultima: "1000".into() });
    }

    #[test]
    fn eventos() {
        let mut x = pronto();
        assert!(x.aplicar("PRESENCE", &json!({ "id": "2", "status": "idle" })) && x.pessoas["2"].status == Status::Ausente);
        assert!(!x.aplicar("PRESENCE", &json!({ "id": "2", "status": "idle" })), "igual: não redesenha");
        assert!(!x.aplicar("PRESENCE", &json!({ "id": "999", "status": "online" })));
        assert!(x.aplicar("PRESENCE_SYNC", &json!({ "guild_id": "10", "online": [["2", "online", ["web"]]] })));
        assert_eq!((x.pessoas["1"].status, x.pessoas["2"].status), (Status::Offline, Status::Online));

        assert!(x.aplicar("CHANNEL_CREATE", &json!({ "id": "22", "guild_id": "10", "type": 0, "name": "memes", "position": 2 })));
        assert!(x.aplicar("CHANNELS_ORDER", &json!({ "guild_id": "10", "order": [{ "id": "22", "position": 0 }, { "id": "20", "position": 1 }, { "id": "21", "position": 2 }] })));
        assert_eq!(x.grupo("10").unwrap().canais[0].nome, "memes");
        assert!(x.aplicar("CHANNEL_UPDATE", &json!({ "id": "22", "guild_id": "10", "type": 0, "name": "figurinhas", "position": 0 })));
        assert_eq!(x.grupo("10").unwrap().canais.len(), 3);
        assert!(x.aplicar("CHANNEL_DELETE", &json!({ "id": "21", "guild_id": "10" })) && x.voz.is_empty(), "apagou a sala: ninguém fica nela");

        let msg = |id: &str, de: &str, t: &str| json!({ "id": id, "channel_id": "20", "author": { "id": de }, "content": t });
        assert!(x.aplicar("MESSAGE_CREATE", &msg("1001", "2", "oi <@1>")));
        assert_eq!(x.nao_lidas["20"], NaoLidas { quantas: 4, mencoes: 2, ultima: "1001".into() });
        assert!(!x.aplicar("MESSAGE_CREATE", &msg("1002", "1", "minha")), "a própria mensagem não conta");
        x.aberto = Some("20".into());
        assert!(!x.aplicar("MESSAGE_CREATE", &msg("1003", "2", "lida na hora")) && x.nao_lidas["20"].quantas == 4, "canal na tela: não conta");
        x.aberto = None;
        assert!(x.aplicar("TYPING", &json!({ "channel_id": "20", "user_id": "2" })) && !x.aplicar("TYPING", &json!({ "channel_id": "20", "user_id": "1" })));
        assert_eq!(x.chat.quem_digita("20"), ["2"]);
        assert!(!x.aplicar("READ_STATE", &json!({ "channel_id": "20", "last_id": "999", "latest": false })), "lido até antes da última: continua");
        assert!(x.aplicar("READ_STATE", &json!({ "channel_id": "20", "last_id": "1001", "latest": true })) && x.nao_lidas.is_empty());

        assert!(x.aplicar("VOICE_STATE", &json!({ "channel_id": "20", "user_id": "3", "mute": false })));
        assert!(!x.aplicar("VOICE_STATE", &json!({ "channel_id": "20", "user_id": "3", "mute": false })));
        assert!(x.aplicar("VOICE_STATE", &json!({ "channel_id": null, "user_id": "3" })) && x.voz.is_empty());

        let dani = json!({ "id": "4", "username": "dani", "display_name": "Dani", "status": "online" });
        assert!(x.aplicar("MEMBER_ADD", &json!({ "guild_id": "10", "member": { "user_id": "4", "roles": [] }, "user": dani })));
        assert!(x.aplicar("MEMBER_REMOVE", &json!({ "guild_id": "10", "user_id": "2" })));
        assert_eq!(x.grupo("10").unwrap().membros.len(), 2);
        assert!(x.aplicar("RELATIONSHIP", &json!({ "user": { "id": "3", "username": "caio" }, "type": 0 })) && x.amigos().next().is_none());
        assert!(x.aplicar("GUILD_UPDATE", &json!({ "id": "10", "name": "Turma nova" })) && x.grupo("10").unwrap().nome == "Turma nova");
        assert!(x.aplicar("GUILD_DELETE", &json!({ "id": "10" })) && x.servidores.is_empty());
        assert!(!x.aplicar("EVENTO_QUE_NAO_EXISTE", &json!({})) && !x.aplicar("CHANNEL_CREATE", &Value::Null));
    }

    #[test]
    fn permissoes_do_canal() {
        let mut x = Dados::default();
        let d = json!({ "user": { "id": "1", "username": "ana" }, "guilds": [{ "id": "10", "name": "Turma", "owner_id": "2",
            "roles": [{ "id": "7", "name": "Moderador", "perms": 8 }, { "id": "8", "name": "Membro", "perms": 0, "ch_allow": 63 }],
            "channels": [
                { "id": "40", "type": 4, "name": "Cat", "position": 0 }, { "id": "20", "type": 0, "name": "geral", "position": 1, "parent_id": "40", "perm_sync": 1 },
                { "id": "21", "type": 0, "name": "regras", "position": 2, "parent_id": "40", "perm_sync": 0 }, { "id": "22", "type": 5, "name": "avisos", "position": 3 }],
            "channel_perms": { "40": [{ "target": "everyone", "allow": 0, "deny": 4 }], "21": [{ "target": "everyone", "allow": 0, "deny": 1 }, { "target": "7", "allow": 1, "deny": 0 }] },
            "members": [{ "user_id": "1", "roles": [] }, { "user_id": "2", "roles": [] }] }] });
        assert!(x.aplicar("READY", &d));
        let p = |x: &Dados, c: &str, b: u32| x.pode(x.grupo("10").unwrap(), c, b);
        assert!(p(&x, "20", ENVIAR) && !p(&x, "20", REAGIR), "sincronizado: segue a categoria");
        assert!(!p(&x, "21", ENVIAR) && p(&x, "21", REAGIR), "não sincronizado: o ajuste do próprio canal");
        assert!(!p(&x, "22", ENVIAR) && p(&x, "22", REAGIR), "avisos: só quem gerencia mensagens escreve");
        // ganhou o cargo Moderador: escreve nos avisos e, pelo ajuste, nas regras
        assert!(x.aplicar("MEMBER_UPDATE", &json!({ "guild_id": "10", "user_id": "1", "roles": ["7"] })));
        assert!(p(&x, "22", ENVIAR) && p(&x, "21", ENVIAR) && !p(&x, "20", REAGIR));
        assert!(x.aplicar("CHANNEL_PERMS", &json!({ "guild_id": "10", "channel_id": "40", "perm_sync": 1, "overwrites": [] })) && p(&x, "20", REAGIR));
        assert!(x.aplicar("ROLE_UPDATE", &json!({ "guild_id": "10", "role": { "id": "7", "name": "Moderador", "perms": 4 } })) && p(&x, "21", ENVIAR), "quem gerencia canais nunca é barrado");
        assert!(x.aplicar("ROLE_DELETE", &json!({ "guild_id": "10", "id": "7" })) && !p(&x, "21", ENVIAR) && !p(&x, "22", ENVIAR));
        // servidor privado: só com o cargo que devolve
        assert!(x.aplicar("GUILD_UPDATE", &json!({ "id": "10", "everyone_perms": 0 })) && !p(&x, "20", ENVIAR));
        assert!(x.aplicar("ROLE_MEMBERS_ADD", &json!({ "guild_id": "10", "role_id": "8", "user_ids": ["1", "2"] })) && p(&x, "20", ENVIAR));
        assert!(x.aplicar("GUILD_UPDATE", &json!({ "id": "10", "owner_id": "1" })) && p(&x, "21", ENVIAR), "o dono pode tudo");
    }

    /// Servidor privado: perder o cargo, o canal mudar de permissão e ganhar o cargo de volta (achado do QA no #290).
    #[test]
    fn cargo_perdido_e_recuperado() {
        let mut x = Dados::default();
        let canal = json!([{ "id": "20", "type": 0, "name": "geral", "position": 0 }]);
        assert!(x.aplicar("READY", &json!({ "user": { "id": "1", "username": "ana" }, "guilds": [{ "id": "10", "name": "Turma", "owner_id": "2", "everyone_perms": 0, "everyone_view": 0,
            "roles": [{ "id": "8", "name": "Membro", "perms": 0, "ch_allow": 127 }], "channels": canal.clone(), "channel_perms": { "20": [{ "target": "8", "allow": 0, "deny": 1 }] },
            "emojis": [{ "id": "5", "name": "gato", "url": "/files/a.png/gato.png" }], "members": [{ "user_id": "1", "roles": ["8"] }] }] })));
        x.chat.carregou("20", &json!([]), true, crate::chat::POR_VEZ);
        let cargos = |x: &mut Dados, c: Value| x.aplicar("MEMBER_UPDATE", &json!({ "guild_id": "10", "user_id": "1", "roles": c }));
        assert!(!x.pode(x.grupo("10").unwrap(), "20", ENVIAR) && x.ve(x.grupo("10").unwrap()));
        assert!(cargos(&mut x, json!([])));
        let g = x.grupo("10").unwrap();
        assert!(g.escondido && g.canais.is_empty() && !x.ve(g) && !x.chat.canais.contains_key("20"), "sem o cargo: some tudo o que era dos canais");
        // a permissão muda no servidor e ninguém avisa; com o cargo de volta, vale a lista nova
        x.canais_chegaram("10", &json!({ "channels": canal.clone() }));
        assert!(x.grupo("10").unwrap().escondido, "sem acesso, uma lista atrasada não entra");
        assert!(cargos(&mut x, json!(["8"])) && x.ve(x.grupo("10").unwrap()) && x.grupo("10").unwrap().escondido);
        x.canais_chegaram("10", &json!({ "channels": canal, "channel_perms": {}, "voice_states": [] }));
        let g = x.grupo("10").unwrap();
        assert!(!g.escondido && g.canais.len() == 1 && x.pode(g, "20", ENVIAR), "a caixa abre de novo");
        assert_eq!((x.emoji("5"), x.emoji("6")), (Some("/files/a.png/gato.png"), None));
        assert!(x.aplicar("EMOJIS_UPDATE", &json!({ "guild_id": "10", "emojis": [] })) && x.emoji("5").is_none());
    }

    #[test]
    fn ordem_das_mensagens() {
        assert!(mais_nova("1000", "999") && !mais_nova("999", "1000") && !mais_nova("5", "5") && mais_nova("5", ""));
    }
}
