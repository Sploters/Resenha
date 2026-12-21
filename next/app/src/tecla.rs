// Aperte para falar (etapa 3b): a tecla vale em qualquer janela, também dentro do jogo. O app só pergunta ao Windows se
// ela está apertada, a cada quadro de áudio (20 ms), sem gancho no teclado. Botões do mouse também valem (os laterais,
// comuns em mouse de jogo).
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, GetKeyNameTextW, MAPVK_VK_TO_VSC, MapVirtualKeyW};

pub fn apertada(vk: u16) -> bool {
    // SAFETY: só lê o estado da tecla
    (unsafe { GetAsyncKeyState(i32::from(vk)) } as u16) & 0x8000 != 0
}

/// Não servem para falar: botão esquerdo (o clique da própria tela), Esc (cancela a escolha) e as versões sem lado de
/// Shift, Ctrl e Alt (o Windows avisa também a com lado, que é a que fica).
fn serve(vk: u16) -> bool {
    !matches!(vk, 0x01 | 0x1b | 0x10 | 0x11 | 0x12)
}

/// A tecla apertada agora, se houver (para escolher a de falar).
pub fn alguma() -> Option<u16> {
    (2u16..=0xfe).filter(|v| serve(*v)).find(|v| apertada(*v))
}

pub fn esc() -> bool {
    apertada(0x1b)
}

/// Nome da tecla para mostrar ("F", "Ctrl direito", "Mouse 4").
pub fn nome(vk: u16) -> String {
    match vk {
        0x02 => return "Botão direito do mouse".into(),
        0x04 => return "Botão do meio do mouse".into(),
        0x05 => return "Mouse 4".into(),
        0x06 => return "Mouse 5".into(),
        _ => {}
    }
    // SAFETY: só converte códigos de tecla e escreve no buffer, com o tamanho dele
    let sc = unsafe { MapVirtualKeyW(u32::from(vk), MAPVK_VK_TO_VSC) };
    // setas, Insert, Delete, Home, End, PgUp, PgDn, Ctrl e Alt da direita, NumLock e a barra do teclado numérico
    let estendida = matches!(vk, 0x21..=0x28 | 0x2d | 0x2e | 0xa3 | 0xa5 | 0x90 | 0x6f);
    let lparam = ((sc << 16) | if estendida { 1 << 24 } else { 0 }) as i32;
    let mut buf = [0u16; 64];
    let n = unsafe { GetKeyNameTextW(lparam, buf.as_mut_ptr(), buf.len() as i32) };
    if n > 0 { String::from_utf16_lossy(&buf[..n as usize]) } else { format!("Tecla {vk}") }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn teclas_que_servem() {
        assert!(!serve(0x01) && !serve(0x1b) && !serve(0x10) && serve(0xa0) && serve(0x05) && serve(b'V'.into()));
        assert_eq!((nome(0x05).as_str(), nome(0x06).as_str()), ("Mouse 4", "Mouse 5"));
    }
}
