// Instalação sem instalador à parte: o Resenha-Next-Setup-X.exe é o próprio app. Aberto de fora da pasta do programa,
// ele se copia para %LOCALAPPDATA%\Programs\Resenha Next, cria o atalho no Menu Iniciar (e na Área de Trabalho na
// primeira vez), registra o desinstalador em "Aplicativos instalados" (só do usuário, sem pedir administrador) e abre
// a cópia instalada. A atualização usa o mesmo caminho (--install --wait-pid).
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

use winreg::RegKey;
use winreg::enums::HKEY_CURRENT_USER;

use crate::ident;

const NO_WINDOW: u32 = 0x0800_0000; // CREATE_NO_WINDOW
const DETACHED: u32 = 0x0000_0008; // DETACHED_PROCESS

fn uninstall_key() -> String {
    format!("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{}", ident::GUID)
}

fn start_menu_lnk() -> PathBuf {
    PathBuf::from(std::env::var_os("APPDATA").unwrap_or_default())
        .join("Microsoft\\Windows\\Start Menu\\Programs")
        .join(format!("{}.lnk", ident::NAME))
}

fn desktop_lnk() -> PathBuf {
    PathBuf::from(std::env::var_os("USERPROFILE").unwrap_or_default()).join("Desktop").join(format!("{}.lnk", ident::NAME))
}

/// Este processo já é a cópia instalada?
pub fn is_installed_copy() -> bool {
    let me = std::env::current_exe().ok().and_then(|p| p.canonicalize().ok());
    let inst = ident::installed_exe().canonicalize().ok();
    me.is_some() && me == inst
}

fn shortcut(target: &Path, at: &Path) -> Result<(), String> {
    let mut l = mslnk::ShellLink::new(target).map_err(|e| format!("atalho: {e}"))?;
    l.set_name(Some(ident::NAME.into()));
    l.set_working_dir(target.parent().map(|p| p.to_string_lossy().into_owned()));
    l.set_icon_location(Some(target.to_string_lossy().into_owned()));
    if let Some(d) = at.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    l.create_lnk(at).map_err(|e| format!("atalho: {e}"))
}

/// Copia este executável para a pasta do programa, cria atalhos e o registro do desinstalador.
/// `wait_pid`: o app antigo que pediu a atualização (espera ele sair antes de trocar o arquivo).
pub fn install(wait_pid: Option<u32>) -> Result<PathBuf, String> {
    if let Some(pid) = wait_pid {
        crate::win::wait_pid(pid, 30_000);
    } else if crate::win::ask_quit() {
        std::thread::sleep(Duration::from_millis(1500)); // havia um aberto (de outra versão): fecha antes de trocar
    }
    let src = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = ident::install_dir();
    let dst = ident::installed_exe();
    let first = !dst.exists();
    std::fs::create_dir_all(&dir).map_err(|e| format!("pasta do programa: {e}"))?;
    // lido e escrito (não fs::copy): o fs::copy levaria junto a marca "baixado da internet" (Zone.Identifier) e o
    // Windows perguntaria de novo a cada abertura pelo atalho
    let bytes = std::fs::read(&src).map_err(|e| format!("lendo o instalador: {e}"))?;
    let tmp = dir.join(format!("{}.new", ident::NAME));
    std::fs::write(&tmp, &bytes).map_err(|e| format!("gravando: {e}"))?;
    let mut last = String::new();
    for _ in 0..40 {
        match std::fs::rename(&tmp, &dst) {
            Ok(()) => {
                last.clear();
                break;
            }
            Err(e) => {
                last = e.to_string(); // o app antigo ainda fechando
                std::thread::sleep(Duration::from_millis(500));
            }
        }
    }
    if !last.is_empty() {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("o programa antigo não liberou o arquivo: {last}"));
    }
    // RESENHA_NEXT_TESTE=1 (next/teste-atualizacao.mjs): pasta de teste, sem atalho nem registro no PC de quem testa
    if std::env::var("RESENHA_NEXT_TESTE").is_ok_and(|v| v == "1") {
        crate::log::line(&format!("instalado (teste) em {}", dst.display()));
        return Ok(dst);
    }
    shortcut(&dst, &start_menu_lnk())?;
    if first {
        let _ = shortcut(&dst, &desktop_lnk());
    }
    let (k, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(uninstall_key()).map_err(|e| format!("registro: {e}"))?;
    let exe = dst.to_string_lossy().into_owned();
    let _ = k.set_value("DisplayName", &ident::NAME);
    let _ = k.set_value("DisplayVersion", &ident::VERSION);
    let _ = k.set_value("Publisher", &"Resenha");
    let _ = k.set_value("DisplayIcon", &format!("\"{exe}\",0"));
    let _ = k.set_value("InstallLocation", &dir.to_string_lossy().into_owned());
    let _ = k.set_value("UninstallString", &format!("\"{exe}\" --uninstall"));
    let _ = k.set_value("QuietUninstallString", &format!("\"{exe}\" --uninstall --quiet"));
    let _ = k.set_value("URLInfoAbout", &"https://resenha.io");
    let _ = k.set_value("EstimatedSize", &((bytes.len() as u32) / 1024));
    let _ = k.set_value("NoModify", &1u32);
    let _ = k.set_value("NoRepair", &1u32);
    crate::log::line(&format!("instalado em {}", dst.display()));
    Ok(dst)
}

/// Abre a cópia instalada (sem herdar nada deste processo).
pub fn launch(exe: &Path) {
    let _ = std::process::Command::new(exe).creation_flags(DETACHED).spawn();
}

/// Remove atalhos, registro e a pasta do programa. Os dados em %APPDATA%\Resenha Next ficam, a não ser que a pessoa
/// peça para apagar.
pub fn uninstall(quiet: bool) {
    if !quiet && !crate::win::confirm("Desinstalar o Resenha Next?\n\nO app atual do Resenha não é afetado.") {
        return;
    }
    if crate::win::ask_quit() {
        std::thread::sleep(Duration::from_millis(1500));
    }
    let _ = std::fs::remove_file(start_menu_lnk());
    let _ = std::fs::remove_file(desktop_lnk());
    let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(uninstall_key());
    // a conta sai do cofre do Windows (numa pasta de teste, a do app de verdade neste PC fica como está)
    if std::env::var_os("RESENHA_NEXT_INSTALL").is_none() {
        crate::conta::esquecer();
        crate::avisos::esquecer(); // nome e ícone das notificações do Windows
    }
    let wipe = !quiet && crate::win::confirm("Apagar também os dados do Resenha Next neste PC (registro e ajustes)?");
    if wipe {
        let _ = std::fs::remove_dir_all(ident::data_dir());
    }
    // o próprio executável está em uso: a pasta é apagada logo depois que este processo sai
    let dir = ident::install_dir();
    let _ = std::process::Command::new("cmd")
        .raw_arg(format!("/c ping -n 3 127.0.0.1 >nul & rmdir /s /q \"{}\"", dir.display()))
        .creation_flags(NO_WINDOW) // só este: junto com DETACHED ele é ignorado, e o ping abria uma janela preta
        .spawn();
    if !quiet {
        crate::win::message("O Resenha Next foi desinstalado.", crate::win::Kind::Info);
    }
}
