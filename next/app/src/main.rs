// Resenha Next: o app de PC nativo do Resenha (Rust, egui/wgpu), instalado ao lado do app atual.
//   Resenha-Next-Setup-X.exe            instala (se copia para a pasta do programa) e abre
//   "Resenha Next.exe"                  abre o app (uma instância só; a segunda só traz a janela)
//   --install [--wait-pid N] [--quiet]  instala por cima (usado pela atualização)
//   --uninstall [--quiet]               desinstala (Aplicativos instalados do Windows)
//   --update-now [--no-launch]          atualiza sem abrir a janela (suporte e teste)
//   --portable                          roda sem instalar (testes)
//   --selftest <arquivo>                grava um resumo em JSON e sai (testes do CI)
#![cfg_attr(not(test), windows_subsystem = "windows")]

mod ajustes_voz;
mod api;
mod avisos;
mod chat;
mod cofre;
mod conexao;
mod conta;
mod dados;
mod entrar;
mod historico;
mod ident;
mod imagens;
mod install;
mod log;
mod mensagens;
mod navegar;
mod preferencias;
mod som;
mod tecla;
#[cfg(test)]
mod telas;
mod ui;
mod update;
mod voz;
mod win;

fn arg_after(a: &[String], k: &str) -> Option<String> {
    a.iter().position(|x| x == k).and_then(|i| a.get(i + 1)).cloned()
}

fn selftest(out: &str) {
    let key = update::public_key().map(|_| "ok".to_string()).unwrap_or_else(|e| e);
    let j = serde_json::json!({
        "name": ident::NAME, "app_id": ident::APP_ID, "version": ident::VERSION, "key": key,
        "server": ident::server(), "update_api": ident::UPDATE_API,
        "data_dir": ident::data_dir(), "install_dir": ident::install_dir(),
    });
    let _ = std::fs::write(out, j.to_string());
}

fn main() {
    // o app não tem console: se algo quebrar, o motivo fica no registro (só o texto do erro e o lugar no código)
    let padrao = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |p| {
        let msg = p.payload().downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| p.payload().downcast_ref::<String>().cloned()).unwrap_or_default();
        let onde = p.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        log::line(&format!("falha: {} ({onde})", msg.chars().take(300).collect::<String>()));
        padrao(p);
    }));
    let a: Vec<String> = std::env::args().collect();
    let has = |k: &str| a.iter().any(|x| x == k);
    if let Some(out) = arg_after(&a, "--selftest") {
        return selftest(&out);
    }
    if has("--uninstall") {
        return install::uninstall(has("--quiet"));
    }
    if has("--update-now") {
        // procura, baixa, confere e instala sem abrir a janela (suporte e teste da atualização).
        // Sai com 0 se a versão nova foi entregue ao instalador, 2 se já está na mais nova, 1 se deu erro
        let r = update::check().and_then(|i| match i {
            None => Ok(false),
            Some(i) => update::download(&i, &|_| {}).and_then(|p| update::apply(&p, !has("--no-launch"))).map(|_| true),
        });
        log::line(&format!("--update-now: {r:?}"));
        std::process::exit(match r {
            Ok(true) => 0,
            Ok(false) => 2,
            Err(_) => 1,
        });
    }
    let portable = has("--portable") || std::env::var("RESENHA_NEXT_PORTABLE").is_ok_and(|v| v == "1");
    if has("--install") || (!portable && !install::is_installed_copy()) {
        let pid = arg_after(&a, "--wait-pid").and_then(|s| s.parse().ok());
        match install::install(pid) {
            Ok(exe) => {
                if !has("--no-launch") {
                    install::launch(&exe);
                }
            }
            Err(e) => {
                log::line(&format!("instalação falhou: {e}"));
                if !has("--quiet") {
                    win::message(&format!("Não foi possível instalar o Resenha Next.\n\n{e}"), win::Kind::Error);
                }
                std::process::exit(1);
            }
        }
        return;
    }
    if !win::first_instance() {
        return;
    }
    log::line("aberto");
    if let Err(e) = ui::run() {
        log::line(&format!("janela: {e}"));
        win::message(&format!("O Resenha Next não conseguiu abrir a janela.\n\n{e}"), win::Kind::Error);
    }
}
