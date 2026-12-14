// Identidade do Resenha Next: instalado ao lado do app atual (Electron), sem dividir nada com ele.
// Nome, appId, pasta de dados, pasta do programa, GUID do desinstalador e canal de atualização próprios.
use std::path::PathBuf;

pub const APP_ID: &str = "br.resenha.next";
pub const NAME: &str = "Resenha Next";
pub const GUID: &str = "7b46069f-22e4-4307-9108-6787acc62589";
// RESENHA_NEXT_VERSION na compilação: o CI e o teste da atualização trocam a versão sem mexer no Cargo.toml
pub const VERSION: &str = match option_env!("RESENHA_NEXT_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};
pub const SETUP_PREFIX: &str = "Resenha-Next-Setup-";
pub const UPDATE_API: &str = "/api/desktop-next/update";

/// Servidor do Resenha (RESENHA_NEXT_SERVER só para testes locais).
pub fn server() -> String {
    std::env::var("RESENHA_NEXT_SERVER").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "https://resenha.io".into())
        .trim_end_matches('/').to_string()
}

fn env_dir(k: &str) -> PathBuf {
    std::env::var_os(k).map(PathBuf::from).unwrap_or_else(std::env::temp_dir)
}

/// %APPDATA%\Resenha Next (o app atual usa %APPDATA%\Resenha).
pub fn data_dir() -> PathBuf {
    std::env::var_os("RESENHA_NEXT_DATA").map(PathBuf::from).unwrap_or_else(|| env_dir("APPDATA").join(NAME))
}

/// %LOCALAPPDATA%\Programs\Resenha Next
pub fn install_dir() -> PathBuf {
    std::env::var_os("RESENHA_NEXT_INSTALL").map(PathBuf::from).unwrap_or_else(|| env_dir("LOCALAPPDATA").join("Programs").join(NAME))
}

pub fn installed_exe() -> PathBuf {
    install_dir().join(format!("{NAME}.exe"))
}

/// Pasta de clipes compartilhada com o app atual (Vídeos\Resenha).
#[allow(dead_code)]
pub fn clips_dir() -> PathBuf {
    env_dir("USERPROFILE").join("Videos").join("Resenha")
}
