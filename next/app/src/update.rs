// Atualização do Resenha Next pelo servidor (GET /api/desktop-next/update, mesmo formato do app atual).
// O instalador só roda se conferir com a chave PÚBLICA embutida (next/updatekey.pub): Ed25519 sobre
// "Resenha-update-v1\n<nome>\n<versão>\n<tamanho>\n<sha256>", o mesmo texto que scripts/update-sign.mjs assina.
// Servidor invadido, GitHub comprometido ou alguém no meio da rede não conseguem fazer o app rodar outro arquivo.
use std::io::{Read, Write};
use std::path::PathBuf;
use std::time::Duration;

use base64::Engine;
use ed25519_dalek::{Signature, VerifyingKey};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::ident;

#[cfg(not(feature = "chave-teste"))]
const PUBLIC_KEY_PEM: &str = include_str!("../../updatekey.pub");
// só no teste da atualização (next/teste-atualizacao.mjs): chave de teste, que o CI nunca usa para publicar
#[cfg(feature = "chave-teste")]
const PUBLIC_KEY_PEM: &str = include_str!("../testkey.pub");
const MAX_SIZE: u64 = 512 << 20;

#[derive(Clone, Debug)]
pub struct Info {
    pub version: String,
    pub name: String,
    pub size: u64,
    pub url: String,
    pub signature: Value,
}

/// A chave pública do Next (PEM SPKI de uma chave Ed25519: 12 bytes de cabeçalho + 32 da chave).
pub fn public_key() -> Result<VerifyingKey, String> {
    key_from_pem(PUBLIC_KEY_PEM)
}

pub fn key_from_pem(pem: &str) -> Result<VerifyingKey, String> {
    let b64: String = pem.lines().filter(|l| !l.starts_with("-----")).map(str::trim).collect();
    let der = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|_| "chave pública ilegível")?;
    const PREFIX: [u8; 12] = [0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00];
    if der.len() != 44 || der[..12] != PREFIX {
        return Err("chave pública não é Ed25519".into());
    }
    let mut k = [0u8; 32];
    k.copy_from_slice(&der[12..]);
    VerifyingKey::from_bytes(&k).map_err(|_| "chave pública inválida".into())
}

pub fn message(name: &str, version: &str, size: u64, sha256: &str) -> String {
    format!("Resenha-update-v1\n{name}\n{version}\n{size}\n{}", sha256.to_lowercase())
}

fn is_version(s: &str) -> bool {
    let p: Vec<&str> = s.split('.').collect();
    p.len() == 3 && p.iter().all(|x| !x.is_empty() && x.len() <= 6 && x.bytes().all(|b| b.is_ascii_digit()))
}

fn parts(s: &str) -> [u64; 3] {
    let mut o = [0u64; 3];
    for (i, x) in s.split('.').take(3).enumerate() {
        o[i] = x.parse().unwrap_or(0);
    }
    o
}

/// `a` é mais nova que `b`?
pub fn newer(a: &str, b: &str) -> bool {
    is_version(a) && parts(a) > parts(b)
}

/// Confere a assinatura (.sig em JSON: name, version, size, sha256, sig) contra o arquivo baixado.
pub fn verify(key: &VerifyingKey, s: &Value, name: &str, version: &str, size: u64, sha256: &str) -> Result<(), String> {
    let sig = s["sig"].as_str().ok_or("atualização sem assinatura")?;
    if s["name"] != name || s["version"] != version {
        return Err("assinatura de outro arquivo ou versão".into());
    }
    let ssha = s["sha256"].as_str().unwrap_or("");
    let ssize = s["size"].as_u64().unwrap_or(0);
    if !is_version(version) || ssize == 0 || ssha.len() != 64 || !ssha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("assinatura malformada".into());
    }
    if ssize != size || !ssha.eq_ignore_ascii_case(sha256) {
        return Err("arquivo baixado não confere com a assinatura".into());
    }
    let raw = base64::engine::general_purpose::STANDARD.decode(sig).map_err(|_| "assinatura inválida")?;
    let sig = Signature::from_slice(&raw).map_err(|_| "assinatura inválida")?;
    key.verify_strict(message(name, version, size, sha256).as_bytes(), &sig).map_err(|_| "assinatura inválida".into())
}

fn agent() -> ureq::Agent {
    let cfg = ureq::config::Config::builder()
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .user_agent(format!("ResenhaNext/{}", ident::VERSION))
        .build();
    ureq::Agent::new_with_config(cfg)
}

/// Há versão mais nova no canal do Next?
pub fn check() -> Result<Option<Info>, String> {
    let url = format!("{}{}", ident::server(), ident::UPDATE_API);
    let body = agent().get(&url).call().map_err(|e| format!("servidor: {e}"))?
        .body_mut().read_to_string().map_err(|e| format!("resposta: {e}"))?;
    let j: Value = serde_json::from_str(&body).map_err(|_| "resposta inválida")?;
    let Some(version) = j["version"].as_str() else { return Ok(None) };
    if !newer(version, ident::VERSION) {
        return Ok(None);
    }
    let name = j["name"].as_str().unwrap_or("").to_string();
    if name != format!("{}{version}.exe", ident::SETUP_PREFIX) {
        return Err("instalador com nome inesperado".into());
    }
    let size = j["size"].as_u64().unwrap_or(0);
    if size == 0 || size > MAX_SIZE {
        return Err("tamanho do instalador inválido".into());
    }
    let url = j["url"].as_str().unwrap_or("");
    if !url.starts_with('/') || url.starts_with("//") {
        return Err("endereço do instalador inválido".into());
    }
    Ok(Some(Info { version: version.into(), name, size, url: url.into(), signature: j["signature"].clone() }))
}

/// Baixa para %TEMP%, conferindo tamanho, SHA-256 e assinatura. Devolve o caminho do instalador conferido.
pub fn download(info: &Info, progress: &dyn Fn(u64)) -> Result<PathBuf, String> {
    let key = public_key()?;
    if info.signature.is_null() {
        return Err("atualização sem assinatura".into());
    }
    let dir = std::env::temp_dir().join("ResenhaNext-update");
    let _ = std::fs::create_dir_all(&dir);
    let dst = dir.join(&info.name);
    let part = dir.join(format!("{}.part", info.name));
    let url = format!("{}{}", ident::server(), info.url);
    let resp = agent().get(&url).call().map_err(|e| format!("download: {e}"))?;
    let mut rd = resp.into_body().into_reader();
    let mut f = std::fs::File::create(&part).map_err(|e| format!("disco: {e}"))?;
    let mut h = Sha256::new();
    let mut n: u64 = 0;
    let mut buf = vec![0u8; 256 << 10];
    loop {
        let k = rd.read(&mut buf).map_err(|e| format!("download: {e}"))?;
        if k == 0 {
            break;
        }
        n += k as u64;
        if n > info.size {
            let _ = std::fs::remove_file(&part);
            return Err("arquivo maior que o anunciado".into());
        }
        h.update(&buf[..k]);
        f.write_all(&buf[..k]).map_err(|e| format!("disco: {e}"))?;
        progress(n);
    }
    drop(f);
    let sha: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if let Err(e) = verify(&key, &info.signature, &info.name, &info.version, n, &sha) {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    let _ = std::fs::remove_file(&dst);
    std::fs::rename(&part, &dst).map_err(|e| format!("disco: {e}"))?;
    Ok(dst)
}

/// Roda o instalador conferido: ele espera este processo sair, troca o programa e abre a versão nova.
pub fn apply(setup: &PathBuf, launch: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let pid = std::process::id().to_string();
    let mut args = vec!["--install", "--quiet", "--wait-pid", pid.as_str()];
    if !launch {
        args.push("--no-launch");
    }
    std::process::Command::new(setup)
        .args(args)
        .creation_flags(0x0000_0008) // DETACHED_PROCESS
        .spawn()
        .map_err(|e| format!("instalador: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn versions() {
        assert!(newer("0.1.1", "0.1.0"));
        assert!(newer("0.10.0", "0.9.9"));
        assert!(!newer("0.1.0", "0.1.0"));
        assert!(!newer("0.0.9", "0.1.0"));
        assert!(!newer("1.0", "0.1.0"));
        assert!(!newer("1.0.x", "0.1.0"));
    }

    #[test]
    fn embedded_key_is_ed25519() {
        public_key().unwrap();
    }

    // assinatura feita pelo Node (crypto.sign Ed25519 de scripts/update-sign.mjs) com uma chave de teste: o Rust
    // confere igual ao Node
    #[test]
    fn node_signature() {
        let pem = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEApHYPX6bhx0wQCquLVk0bFvfAC1KUo2bhyh/Y5PUsz7A=\n-----END PUBLIC KEY-----";
        let key = key_from_pem(pem).unwrap();
        let sha = "a".repeat(64);
        let s = serde_json::json!({ "name": "Resenha-Next-Setup-0.1.1.exe", "version": "0.1.1", "size": 123, "sha256": sha,
            "sig": "jMa2Eb1WBpdA/o/Y+v49BLPqyQW6NaSCIhHGcEZNvutxeR5mSI2H0QuGPKd/v4MOWxnZpLdQQaVqpjezS2hbCg==" });
        assert_eq!(verify(&key, &s, "Resenha-Next-Setup-0.1.1.exe", "0.1.1", 123, &sha), Ok(()));
        assert!(verify(&key, &s, "Resenha-Next-Setup-0.1.1.exe", "0.1.1", 124, &sha).is_err());
        assert!(verify(&key, &s, "Resenha-Next-Setup-0.1.2.exe", "0.1.1", 123, &sha).is_err());
        assert!(verify(&key, &s, "Resenha-Next-Setup-0.1.1.exe", "0.1.1", 123, &"b".repeat(64)).is_err());
    }

    #[test]
    fn rejects_other_key() {
        let sk = SigningKey::from_bytes(&[7u8; 32]);
        let sha = "c".repeat(64);
        let sig = sk.sign(message("Resenha-Next-Setup-0.2.0.exe", "0.2.0", 10, &sha).as_bytes());
        let s = serde_json::json!({ "name": "Resenha-Next-Setup-0.2.0.exe", "version": "0.2.0", "size": 10, "sha256": sha,
            "sig": base64::engine::general_purpose::STANDARD.encode(sig.to_bytes()) });
        assert!(verify(&sk.verifying_key(), &s, "Resenha-Next-Setup-0.2.0.exe", "0.2.0", 10, &sha).is_ok());
        assert!(verify(&public_key().unwrap(), &s, "Resenha-Next-Setup-0.2.0.exe", "0.2.0", 10, &sha).is_err());
    }
}
