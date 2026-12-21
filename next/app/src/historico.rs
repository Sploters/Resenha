// N1e: histórico das conversas no PC (item 5). As últimas mensagens de cada canal ficam num SQLite (historico.db, na pasta
// de dados do app), para o canal abrir na hora com elas enquanto o servidor manda as de agora. As do servidor substituem as
// do PC: o que foi apagado ou editado com o app fechado some ou muda assim que elas chegam.
// Guarda também a conta como veio no último READY (servidores, canais, conversas e amigos): sem internet, o app abre com
// ela e com as mensagens guardadas, e o READY de verdade troca tudo quando a conexão volta (#297).
// Uma conta por vez: entrar com outra conta ou sair da conta apaga tudo. Limites: CANAL mensagens por canal (as mais novas)
// e TETO bytes no arquivo (sai primeiro o canal usado há mais tempo). Sem o arquivo (disco cheio, sem permissão), o chat
// funciona igual, só sem abrir na hora.
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

/// Mensagens por canal. O servidor dá até 100 por pedido: ao abrir, o app pede tantas quantas mostrou do PC, e assim as do
/// PC são todas conferidas de uma vez.
pub const CANAL: usize = 100;
const TETO: i64 = 32 << 20;
const VERSAO: i64 = 1;

/// O que mudou nos canais desde a última vez que o histórico foi guardado (chat::Chat junta; conexao.rs grava).
#[derive(Debug, Default, PartialEq)]
pub struct Lote {
    pub canais: Vec<(String, Vec<Value>)>, // as últimas de cada canal, da mais velha para a mais nova
    pub tirar: Vec<(String, String)>,      // mensagens apagadas (canal e id), também de canais que não estão abertos
    pub esquecer: Vec<String>,             // canais que a pessoa deixou de ver
    pub manter: Option<HashSet<String>>,   // depois do READY: só ficam os canais que a pessoa ainda vê
}

impl Lote {
    pub fn vazio(&self) -> bool {
        self.canais.is_empty() && self.tirar.is_empty() && self.esquecer.is_empty() && self.manter.is_none()
    }
}

struct Banco {
    con: Connection,
    dono: String,
    caminho: PathBuf,
}

struct Estado {
    banco: Option<Banco>,
}

static ESTADO: Mutex<Estado> = Mutex::new(Estado { banco: None });

// nos testes, só a linha do teste que escolheu um arquivo grava (nunca a pasta de dados de verdade)
#[cfg(test)]
thread_local! {
    static TESTE: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
}
/// Sobe a cada "Sair": o que a conexão antiga ainda mandar guardar depois disso é jogado fora.
static GERACAO: AtomicU64 = AtomicU64::new(0);

fn preso() -> MutexGuard<'static, Estado> {
    ESTADO.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn geracao() -> u64 {
    GERACAO.load(Ordering::SeqCst)
}

fn arquivo() -> Option<PathBuf> {
    #[cfg(test)]
    return TESTE.with(|t| t.borrow().clone());
    #[cfg(not(test))]
    Some(crate::ident::data_dir().join("historico.db"))
}

/// Ordem das mensagens no banco: os números vêm como texto e crescem de tamanho; com zeros à esquerda, a ordem do texto
/// é a dos números.
fn chave(id: &str) -> String {
    format!("{id:0>24}")
}

fn agora() -> i64 {
    crate::chat::agora_ms()
}

fn abrir(caminho: &Path, dono: &str) -> rusqlite::Result<Connection> {
    if let Some(p) = caminho.parent() {
        let _ = std::fs::create_dir_all(p);
    }
    let con = Connection::open(caminho)?;
    con.busy_timeout(std::time::Duration::from_secs(2))?;
    let versao: i64 = con.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if versao != VERSAO {
        // arquivo novo ou de outra versão: começa do zero (é só um atalho; tudo volta do servidor)
        con.execute_batch("DROP TABLE IF EXISTS msg; DROP TABLE IF EXISTS canal; DROP TABLE IF EXISTS meta; PRAGMA auto_vacuum = INCREMENTAL; VACUUM;")?;
    }
    con.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(()))?;
    con.execute_batch(&format!(
        "PRAGMA synchronous = NORMAL;
         CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS canal(id TEXT PRIMARY KEY, usado INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS msg(canal TEXT NOT NULL, chave TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(canal, chave)) WITHOUT ROWID;
         PRAGMA user_version = {VERSAO};"
    ))?;
    let era: Option<String> = con.query_row("SELECT v FROM meta WHERE k = 'dono'", [], |r| r.get(0)).optional()?;
    if era.as_deref() != Some(dono) {
        con.execute_batch("DELETE FROM msg; DELETE FROM canal; DELETE FROM meta WHERE k = 'conta';")?;
        con.execute("INSERT OR REPLACE INTO meta(k, v) VALUES('dono', ?1)", params![dono])?;
        con.execute_batch("PRAGMA incremental_vacuum;")?;
    }
    Ok(con)
}

/// O banco da conta `eu`, aberto na primeira vez. Arquivo estragado: apaga e começa de novo, uma vez.
fn banco<'a>(e: &'a mut Estado, eu: &str) -> Option<&'a Connection> {
    // o id vem do servidor e entra no arquivo: só números
    if eu.is_empty() || !eu.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let caminho = arquivo()?;
    if e.banco.as_ref().is_some_and(|b| b.dono != eu || b.caminho != caminho) {
        e.banco = None;
    }
    if e.banco.is_none() {
        let con = abrir(&caminho, eu).or_else(|erro| {
            crate::log::line(&format!("histórico: {erro}; começando de novo"));
            apagar_arquivos(&caminho);
            abrir(&caminho, eu)
        });
        match con {
            Ok(con) => e.banco = Some(Banco { con, dono: eu.to_string(), caminho }),
            Err(erro) => {
                crate::log::line(&format!("histórico desligado: {erro}"));
                return None;
            }
        }
    }
    e.banco.as_ref().map(|b| &b.con)
}

/// O banco de quem for o arquivo (o dono gravado nele), sem saber a conta antes: para abrir o app sem internet.
fn banco_do_arquivo(e: &mut Estado) -> Option<&Connection> {
    let caminho = arquivo()?;
    let dono = match &e.banco {
        Some(b) if b.caminho == caminho => b.dono.clone(),
        _ if !caminho.exists() => return None,
        _ => Connection::open(&caminho).ok()?.query_row("SELECT v FROM meta WHERE k = 'dono'", [], |r| r.get::<_, String>(0)).ok()?,
    };
    banco(e, &dono)
}

/// Guarda a conta como veio no READY (troca a anterior).
pub fn guardar_conta(ger: u64, eu: &str, ready: &Value) {
    let mut e = preso();
    if ger != geracao() {
        return;
    }
    let Some(con) = banco(&mut e, eu) else { return };
    if let Err(erro) = con.execute("INSERT OR REPLACE INTO meta(k, v) VALUES('conta', ?1)", params![ready.to_string()]) {
        crate::log::line(&format!("histórico: guardando a conta: {erro}"));
    }
}

/// A conta guardada no PC (o último READY), para abrir sem internet.
pub fn conta_guardada(ger: u64) -> Option<Value> {
    let mut e = preso();
    if ger != geracao() {
        return None;
    }
    let s: String = banco_do_arquivo(&mut e)?.query_row("SELECT v FROM meta WHERE k = 'conta'", [], |r| r.get(0)).ok()?;
    serde_json::from_str(&s).ok()
}

/// Tem conta guardada no PC? (sem ler ela toda)
pub fn tem_conta() -> bool {
    banco_do_arquivo(&mut preso()).is_some_and(|con| con.query_row("SELECT 1 FROM meta WHERE k = 'conta'", [], |_| Ok(())).is_ok())
}

fn apagar_arquivos(caminho: &Path) {
    for fim in ["", "-wal", "-shm"] {
        let mut p = caminho.as_os_str().to_owned();
        p.push(fim);
        let _ = std::fs::remove_file(PathBuf::from(p));
    }
}

/// As últimas mensagens guardadas do canal, da mais velha para a mais nova (como o servidor as manda, em JSON).
pub fn ler(ger: u64, eu: &str, canal: &str) -> Vec<Value> {
    let mut e = preso();
    if ger != geracao() {
        return Vec::new();
    }
    let Some(con) = banco(&mut e, eu) else {
        return Vec::new();
    };
    let r = (|| -> rusqlite::Result<Vec<Value>> {
        let mut q = con.prepare_cached("SELECT json FROM msg WHERE canal = ?1 ORDER BY chave DESC LIMIT ?2")?;
        let mut v: Vec<Value> = q.query_map(params![canal, CANAL as i64], |r| r.get::<_, String>(0))?.filter_map(|s| s.ok().and_then(|s| serde_json::from_str(&s).ok())).collect();
        v.reverse();
        if !v.is_empty() {
            con.execute("UPDATE canal SET usado = ?2 WHERE id = ?1", params![canal, agora()])?;
        }
        Ok(v)
    })();
    r.unwrap_or_else(|erro| {
        crate::log::line(&format!("histórico: lendo: {erro}"));
        Vec::new()
    })
}

/// Grava o que mudou. Roda fora da tela (na linha da conexão ou de um pedido do chat). `pegar` devolve a conta e o lote:
/// roda com o banco já preso, para duas linhas não gravarem fora de ordem.
pub fn guardar(ger: u64, pegar: impl FnOnce() -> (String, Lote)) {
    let mut e = preso();
    if ger != geracao() {
        return;
    }
    let (eu, l) = pegar();
    if l.vazio() {
        return;
    }
    let Some(con) = banco(&mut e, &eu) else {
        return;
    };
    if let Err(erro) = gravar(con, l) {
        crate::log::line(&format!("histórico: gravando: {erro}"));
    }
}

fn gravar(con: &Connection, l: Lote) -> rusqlite::Result<()> {
    let t = con.unchecked_transaction()?;
    let agora = agora();
    {
        let mut tira = t.prepare_cached("DELETE FROM msg WHERE canal = ?1 AND chave = ?2")?;
        for (canal, id) in &l.tirar {
            tira.execute(params![canal, chave(id)])?;
        }
        let mut esquece = t.prepare_cached("DELETE FROM msg WHERE canal = ?1")?;
        let mut esquece_canal = t.prepare_cached("DELETE FROM canal WHERE id = ?1")?;
        let mut fora: Vec<String> = l.esquecer;
        if let Some(manter) = &l.manter {
            let mut q = t.prepare("SELECT id FROM canal")?;
            fora.extend(q.query_map([], |r| r.get::<_, String>(0))?.filter_map(Result::ok).filter(|c| !manter.contains(c)));
            // linhas sem canal (não deveriam existir): fora também
            t.execute("DELETE FROM msg WHERE canal NOT IN (SELECT id FROM canal)", [])?;
        }
        for c in &fora {
            esquece.execute(params![c])?;
            esquece_canal.execute(params![c])?;
        }
        let mut poe = t.prepare_cached("INSERT OR REPLACE INTO msg(canal, chave, json) VALUES(?1, ?2, ?3)")?;
        let mut usa = t.prepare_cached("INSERT OR REPLACE INTO canal(id, usado) VALUES(?1, ?2)")?;
        for (canal, msgs) in &l.canais {
            esquece.execute(params![canal])?;
            let inicio = msgs.len().saturating_sub(CANAL);
            for m in &msgs[inicio..] {
                let Some(id) = m["id"].as_str() else { continue };
                poe.execute(params![canal, chave(id), m.to_string()])?;
            }
            if msgs.is_empty() {
                esquece_canal.execute(params![canal])?;
            } else {
                usa.execute(params![canal, agora])?;
            }
        }
    }
    aparar(&t)?;
    t.commit()?;
    Ok(())
}

/// Passou do teto: sai o canal usado há mais tempo, até ficar abaixo de 90% dele.
fn aparar(con: &Connection) -> rusqlite::Result<()> {
    let usado = |con: &Connection| -> rusqlite::Result<i64> {
        let (paginas, livres, tam): (i64, i64, i64) =
            (con.query_row("PRAGMA page_count", [], |r| r.get(0))?, con.query_row("PRAGMA freelist_count", [], |r| r.get(0))?, con.query_row("PRAGMA page_size", [], |r| r.get(0))?);
        Ok((paginas - livres) * tam)
    };
    if usado(con)? <= TETO {
        return Ok(());
    }
    while usado(con)? > TETO * 9 / 10 {
        let Some(c): Option<String> = con.query_row("SELECT id FROM canal ORDER BY usado LIMIT 1", [], |r| r.get(0)).optional()? else {
            break;
        };
        con.execute("DELETE FROM msg WHERE canal = ?1", params![c])?;
        con.execute("DELETE FROM canal WHERE id = ?1", params![c])?;
    }
    con.execute_batch("PRAGMA incremental_vacuum;")
}

/// "Sair": apaga o histórico do PC na hora. A conexão que ainda estiver terminando não grava mais nada.
pub fn apagar_tudo() {
    let mut e = preso();
    GERACAO.fetch_add(1, Ordering::SeqCst);
    e.banco = None; // fecha o arquivo antes de apagar (no Windows, aberto não sai)
    if let Some(p) = arquivo() {
        apagar_arquivos(&p);
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::json;

    /// Os testes do histórico mexem no mesmo estado: um por vez, cada um com o seu arquivo.
    pub fn arquivo_de_teste(nome: &str) -> MutexGuard<'static, ()> {
        static UM: Mutex<()> = Mutex::new(());
        let g = UM.lock().unwrap_or_else(|e| e.into_inner());
        let p = std::env::temp_dir().join(format!("resenha-next-{nome}-{}.db", std::process::id()));
        apagar_arquivos(&p);
        preso().banco = None;
        TESTE.with(|t| *t.borrow_mut() = Some(p));
        g
    }

    fn m(id: &str, t: &str) -> Value {
        json!({ "id": id, "content": t, "author": { "id": "2" }, "created_at": 0 })
    }

    fn ids(v: &[Value]) -> Vec<&str> {
        v.iter().filter_map(|m| m["id"].as_str()).collect()
    }

    #[test]
    fn guarda_le_e_respeita_os_limites() {
        let _g = arquivo_de_teste("limites");
        let ger = geracao();
        // fora de ordem de tamanho: 99 vem antes de 100
        guardar(ger, || ("1".into(), Lote { canais: vec![("20".into(), vec![m("99", "a"), m("100", "b"), m("101", "c")])], ..Lote::default() }));
        assert_eq!(ids(&ler(ger, "1", "20")), ["99", "100", "101"]);
        // apagada com o canal fechado
        guardar(ger, || ("1".into(), Lote { tirar: vec![("20".into(), "100".into())], ..Lote::default() }));
        assert_eq!(ids(&ler(ger, "1", "20")), ["99", "101"]);
        // só as CANAL mais novas
        let muitas: Vec<Value> = (0..150).map(|i| m(&format!("{}", 1000 + i), "x")).collect();
        guardar(ger, || ("1".into(), Lote { canais: vec![("21".into(), muitas)], ..Lote::default() }));
        let v = ler(ger, "1", "21");
        assert_eq!((v.len(), v[0]["id"].as_str(), v[99]["id"].as_str()), (CANAL, Some("1050"), Some("1149")));
        // depois do READY: só os canais que a pessoa ainda vê
        guardar(ger, || ("1".into(), Lote { manter: Some(HashSet::from(["21".to_string()])), ..Lote::default() }));
        assert!(ler(ger, "1", "20").is_empty() && ler(ger, "1", "21").len() == CANAL);
        guardar(ger, || ("1".into(), Lote { esquecer: vec!["21".into()], ..Lote::default() }));
        assert!(ler(ger, "1", "21").is_empty());
    }

    #[test]
    fn outra_conta_e_sair_apagam() {
        let _g = arquivo_de_teste("contas");
        let ger = geracao();
        guardar(ger, || ("1".into(), Lote { canais: vec![("20".into(), vec![m("5", "da Ana")])], ..Lote::default() }));
        assert_eq!(ids(&ler(ger, "1", "20")), ["5"]);
        assert!(ler(ger, "2", "20").is_empty(), "outra conta não vê o que era da Ana");
        assert!(ler(ger, "1", "20").is_empty(), "e o da Ana já foi apagado");
        guardar(ger, || ("1".into(), Lote { canais: vec![("20".into(), vec![m("6", "de novo")])], ..Lote::default() }));
        apagar_tudo();
        let p = arquivo().unwrap();
        assert!(!p.exists(), "sair apaga o arquivo");
        guardar(ger, || ("1".into(), Lote { canais: vec![("20".into(), vec![m("7", "atrasada")])], ..Lote::default() }));
        assert!(!p.exists(), "a conexão antiga não grava mais depois de sair");
        assert!(ler(geracao(), "1", "20").is_empty());
        assert!(ler(geracao(), "../x", "20").is_empty(), "id estranho não vira arquivo");
    }

    /// Abrir sem internet (#297): a conta do último READY fica no PC, de quem for o arquivo; outra conta e sair apagam.
    #[test]
    fn conta_para_abrir_sem_internet() {
        let _g = arquivo_de_teste("conta");
        let ger = geracao();
        assert!(!tem_conta() && conta_guardada(ger).is_none());
        let ready = json!({ "user": { "id": "1", "username": "ana" }, "guilds": [{ "id": "10", "name": "Turma" }] });
        guardar_conta(ger, "1", &ready);
        guardar(ger, || ("1".into(), Lote { canais: vec![("20".into(), vec![m("5", "oi")])], ..Lote::default() }));
        preso().banco = None; // o app fechou: ao abrir, ainda não sabe de quem é o arquivo
        assert!(tem_conta());
        assert_eq!(conta_guardada(ger), Some(ready.clone()));
        assert_eq!(ids(&ler(ger, "1", "20")), ["5"], "e as mensagens continuam lá");
        assert!(ler(ger, "2", "20").is_empty());
        assert!(!tem_conta(), "outra conta apaga a conta guardada da Ana");
        guardar_conta(ger, "2", &ready);
        apagar_tudo();
        assert!(!tem_conta() && conta_guardada(geracao()).is_none(), "sair apaga");
        guardar_conta(ger, "2", &ready);
        assert!(!tem_conta(), "a conexão antiga não grava mais depois de sair");
    }

    #[test]
    fn arquivo_estragado_comeca_de_novo() {
        let _g = arquivo_de_teste("estragado");
        let p = arquivo().unwrap();
        std::fs::write(&p, b"isto nao e um banco sqlite, so lixo para o teste: 0123456789").unwrap();
        let ger = geracao();
        guardar(ger, || ("1".into(), Lote { canais: vec![("20".into(), vec![m("8", "ok")])], ..Lote::default() }));
        assert_eq!(ids(&ler(ger, "1", "20")), ["8"]);
    }

    #[test]
    fn teto_tira_o_canal_mais_antigo() {
        let _g = arquivo_de_teste("teto");
        let ger = geracao();
        let grande = "x".repeat(4000);
        // ~400 KB por canal: o teto de 32 MB cabe ~80; 100 canais passam dele
        for c in 0..100 {
            let msgs: Vec<Value> = (0..100).map(|i| m(&format!("{}", 10_000 + i), &grande)).collect();
            guardar(ger, || ("1".into(), Lote { canais: vec![(format!("{}", 500 + c), msgs)], ..Lote::default() }));
            preso().banco.as_ref().unwrap().con.execute("UPDATE canal SET usado = ?2 WHERE id = ?1", params![format!("{}", 500 + c), c]).unwrap();
        }
        assert!(ler(ger, "1", "500").is_empty(), "o mais antigo saiu");
        assert_eq!(ler(ger, "1", "599").len(), CANAL, "o mais novo ficou");
        let tam = std::fs::metadata(arquivo().unwrap()).unwrap().len() as i64;
        assert!(tam <= TETO + (4 << 20), "arquivo com {tam} bytes");
    }
}
