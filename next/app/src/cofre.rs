// Cofre do Windows (Gerenciador de Credenciais): a sessão e o código deste aparelho ficam aqui, nunca em arquivo.
// O Windows guarda cifrado com a conta da pessoa: outro usuário do PC não lê, e copiar a pasta do app não leva a sessão.
// Nome da credencial: "Resenha Next/<o quê>/<servidor>" (servidor de teste não mexe na sessão do de verdade).
use std::ptr::null_mut;
use windows_sys::Win32::Security::Credentials::{
    CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree, CredReadW, CredWriteW,
};

const MAX: usize = 2560; // CRED_MAX_CREDENTIAL_BLOB_SIZE

fn w(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn alvo(chave: &str) -> Vec<u16> {
    let s = crate::ident::server();
    w(&format!("{}/{chave}/{}", crate::ident::NAME, s.split_once("://").map_or(s.as_str(), |x| x.1)))
}

/// Guarda (ou troca) um segredo. `quem` aparece no Gerenciador de Credenciais como o usuário.
pub fn guardar(chave: &str, quem: &str, segredo: &str) -> Result<(), String> {
    let mut b = segredo.as_bytes().to_vec();
    if b.is_empty() || b.len() > MAX {
        return Err("tamanho inválido para o cofre do Windows".into());
    }
    let (mut t, mut u) = (alvo(chave), w(quem));
    let c = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: t.as_mut_ptr(),
        CredentialBlobSize: b.len() as u32,
        CredentialBlob: b.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE, // fica neste PC (não segue a conta para outros)
        UserName: u.as_mut_ptr(),
        ..Default::default()
    };
    let ok = unsafe { CredWriteW(&c, 0) } != 0;
    b.fill(0);
    if ok { Ok(()) } else { Err(format!("o cofre do Windows recusou ({})", std::io::Error::last_os_error())) }
}

pub fn ler(chave: &str) -> Option<String> {
    let t = alvo(chave);
    unsafe {
        let mut p: *mut CREDENTIALW = null_mut();
        if CredReadW(t.as_ptr(), CRED_TYPE_GENERIC, 0, &mut p) == 0 || p.is_null() {
            return None;
        }
        let c = &*p;
        let s = if c.CredentialBlob.is_null() || c.CredentialBlobSize as usize > MAX {
            None
        } else {
            let b = std::slice::from_raw_parts_mut(c.CredentialBlob, c.CredentialBlobSize as usize);
            let s = String::from_utf8(b.to_vec()).ok();
            b.fill(0);
            s
        };
        CredFree(p.cast::<std::ffi::c_void>());
        s.filter(|s| !s.is_empty())
    }
}

pub fn apagar(chave: &str) {
    unsafe { CredDeleteW(alvo(chave).as_ptr(), CRED_TYPE_GENERIC, 0) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vai_e_volta() {
        let k = format!("teste-{}", std::process::id());
        assert_eq!(ler(&k), None);
        guardar(&k, "alice", "segredo-á-1").unwrap();
        assert_eq!(ler(&k).as_deref(), Some("segredo-á-1"));
        guardar(&k, "alice", "segredo-2").unwrap(); // troca, sem duplicar
        assert_eq!(ler(&k).as_deref(), Some("segredo-2"));
        apagar(&k);
        assert_eq!(ler(&k), None);
        assert!(guardar(&k, "alice", "").is_err());
        assert!(guardar(&k, "alice", &"x".repeat(MAX + 1)).is_err());
    }
}
