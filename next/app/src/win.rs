// Pedaços do Windows: uma instância só (mutex com nome), avisos entre instâncias (eventos com nome), caixa de mensagem
// e esperar outro processo sair.
use std::ffi::c_void;
use windows_sys::Win32::Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError};
use windows_sys::Win32::System::Threading::{
    CreateEventW, CreateMutexW, EVENT_MODIFY_STATE, INFINITE, OpenEventW, OpenProcess, PROCESS_SYNCHRONIZE, SetEvent,
    WaitForSingleObject,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    IDYES, MB_ICONERROR, MB_ICONINFORMATION, MB_ICONQUESTION, MB_OK, MB_SETFOREGROUND, MB_YESNO, MessageBoxW,
};

fn w(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

const MUTEX: &str = "Local\\br.resenha.next";
const EV_SHOW: &str = "Local\\br.resenha.next.show";
const EV_QUIT: &str = "Local\\br.resenha.next.quit";

/// true: esta é a primeira instância (fica com o mutex até sair). false: já há outra aberta, que foi avisada para
/// aparecer.
pub fn first_instance() -> bool {
    unsafe {
        let m = CreateMutexW(std::ptr::null(), 0, w(MUTEX).as_ptr());
        if !m.is_null() && GetLastError() == ERROR_ALREADY_EXISTS {
            signal(EV_SHOW);
            CloseHandle(m);
            return false;
        }
        true // o mutex fica aberto até o processo acabar
    }
}

fn signal(name: &str) -> bool {
    unsafe {
        let e = OpenEventW(EVENT_MODIFY_STATE, 0, w(name).as_ptr());
        if e.is_null() {
            return false;
        }
        SetEvent(e);
        CloseHandle(e);
        true
    }
}

/// Pede ao app aberto para fechar (desinstalar e atualizar com o app aberto). Devolve se havia um aberto.
pub fn ask_quit() -> bool {
    signal(EV_QUIT)
}

/// Esta instância passa a atender "aparecer" e "fechar" vindos de outras.
pub fn listen(on_show: impl Fn() + Send + 'static, on_quit: impl Fn() + Send + 'static) {
    fn wait(name: &str, f: Box<dyn Fn() + Send>) {
        let h = unsafe { CreateEventW(std::ptr::null(), 0, 0, w(name).as_ptr()) } as usize;
        if h == 0 {
            return;
        }
        std::thread::spawn(move || loop {
            unsafe { WaitForSingleObject(h as *mut c_void, INFINITE) };
            f();
        });
    }
    wait(EV_SHOW, Box::new(on_show));
    wait(EV_QUIT, Box::new(on_quit));
}

/// Espera o processo `pid` sair (no máximo `ms`).
pub fn wait_pid(pid: u32, ms: u32) {
    unsafe {
        let h = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if !h.is_null() {
            WaitForSingleObject(h, ms);
            CloseHandle(h);
        }
    }
}

pub enum Kind {
    Info,
    Error,
}

pub fn message(text: &str, kind: Kind) {
    let icon = match kind {
        Kind::Info => MB_ICONINFORMATION,
        Kind::Error => MB_ICONERROR,
    };
    unsafe { MessageBoxW(std::ptr::null_mut(), w(text).as_ptr(), w(crate::ident::NAME).as_ptr(), MB_OK | icon | MB_SETFOREGROUND) };
}

pub fn confirm(text: &str) -> bool {
    unsafe {
        MessageBoxW(std::ptr::null_mut(), w(text).as_ptr(), w(crate::ident::NAME).as_ptr(), MB_YESNO | MB_ICONQUESTION | MB_SETFOREGROUND) == IDYES
    }
}
