// Registro simples em %APPDATA%\Resenha Next\logs\app.log (troca de arquivo a cada 1 MB). Nunca grava chave nem senha.
use std::io::Write;
use std::time::{SystemTime, UNIX_EPOCH};

pub fn line(msg: &str) {
    let dir = crate::ident::data_dir().join("logs");
    let _ = std::fs::create_dir_all(&dir);
    let f = dir.join("app.log");
    if std::fs::metadata(&f).map(|m| m.len() > 1 << 20).unwrap_or(false) {
        let _ = std::fs::rename(&f, dir.join("app.old.log"));
    }
    let t = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    if let Ok(mut o) = std::fs::OpenOptions::new().create(true).append(true).open(f) {
        let _ = writeln!(o, "{t} [{}] {msg}", crate::ident::VERSION);
    }
}
