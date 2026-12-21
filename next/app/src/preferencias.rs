// Preferências do app guardadas neste PC (%APPDATA%\Resenha Next\preferencias.json). Por enquanto, as da voz (etapa 3b):
// aparelhos de som, como falar (pela voz ou apertando uma tecla), supressão de ruído e o volume de cada pessoa.
// Os testes não leem nem gravam o arquivo de verdade.
use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::{Value, json};

/// Volume de cada pessoa, em %: 100 é o normal.
pub const VOLUME_MAX: u16 = 200;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Falar {
    /// o microfone fica aberto (a supressão de ruído tira o barulho de fundo)
    #[default]
    Voz,
    /// só enquanto a tecla (código de tecla virtual do Windows, também botão do mouse) está apertada, em qualquer janela
    Tecla(u16),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Prefs {
    /// id do aparelho (cpal); nenhum: o padrão do Windows
    pub microfone: Option<String>,
    pub saida: Option<String>,
    pub falar: Falar,
    pub ruido: bool,
    pub volumes: HashMap<String, u16>,
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs { microfone: None, saida: None, falar: Falar::Voz, ruido: true, volumes: HashMap::new() }
    }
}

impl Prefs {
    pub fn de(v: &Value) -> Prefs {
        let texto = |k: &str| v["voz"][k].as_str().filter(|s| !s.is_empty()).map(str::to_string);
        let falar = match v["voz"]["tecla"].as_u64() {
            Some(t @ 1..=0xfe) => Falar::Tecla(t as u16),
            _ => Falar::Voz,
        };
        let volumes = v["voz"]["volumes"]
            .as_object()
            .map(|o| o.iter().filter_map(|(k, x)| Some((k.clone(), x.as_u64()?.min(u64::from(VOLUME_MAX)) as u16))).filter(|(_, x)| *x != 100).collect())
            .unwrap_or_default();
        Prefs { microfone: texto("microfone"), saida: texto("saida"), falar, ruido: v["voz"]["ruido"].as_bool().unwrap_or(true), volumes }
    }

    pub fn json(&self) -> Value {
        let tecla = match self.falar {
            Falar::Voz => Value::Null,
            Falar::Tecla(t) => json!(t),
        };
        json!({ "voz": { "microfone": self.microfone, "saida": self.saida, "tecla": tecla, "ruido": self.ruido, "volumes": self.volumes } })
    }

    /// Volume de uma pessoa, de 0 a 2 (1 = normal).
    pub fn ganho(&self, quem: &str) -> f32 {
        f32::from(self.volumes.get(quem).copied().unwrap_or(100)) / 100.0
    }

    pub fn por_volume(&mut self, quem: &str, pct: u16) {
        let pct = pct.min(VOLUME_MAX);
        if pct == 100 {
            self.volumes.remove(quem);
        } else {
            self.volumes.insert(quem.to_string(), pct);
        }
    }
}

static ATUAL: Mutex<Option<Prefs>> = Mutex::new(None);

fn arquivo() -> std::path::PathBuf {
    crate::ident::data_dir().join("preferencias.json")
}

/// As preferências de agora (lidas do arquivo na primeira vez).
pub fn ler() -> Prefs {
    let mut a = ATUAL.lock().unwrap_or_else(|e| e.into_inner());
    a.get_or_insert_with(|| {
        if cfg!(test) {
            return Prefs::default();
        }
        std::fs::read(arquivo()).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).map(|v| Prefs::de(&v)).unwrap_or_default()
    })
    .clone()
}

/// Muda e grava. Devolve como ficou.
pub fn mudar(f: impl FnOnce(&mut Prefs)) -> Prefs {
    let mut p = ler();
    f(&mut p);
    *ATUAL.lock().unwrap_or_else(|e| e.into_inner()) = Some(p.clone());
    if !cfg!(test) {
        let a = arquivo();
        let tmp = a.with_extension("json.tmp");
        let r = std::fs::create_dir_all(crate::ident::data_dir()).and_then(|_| std::fs::write(&tmp, p.json().to_string())).and_then(|_| std::fs::rename(&tmp, &a));
        if let Err(e) = r {
            crate::log::line(&format!("preferências: {e}"));
        }
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ida_e_volta() {
        let mut p = Prefs { microfone: Some("wasapi:{abc}".into()), falar: Falar::Tecla(0x05), ruido: false, ..Prefs::default() };
        p.por_volume("7", 150);
        p.por_volume("8", 900);
        p.por_volume("9", 100);
        assert_eq!(p.volumes, HashMap::from([("7".to_string(), 150), ("8".to_string(), 200)]), "100% é o normal: não guarda");
        assert_eq!(Prefs::de(&p.json()), p);
        assert_eq!((p.ganho("7"), p.ganho("9")), (1.5, 1.0));
        assert_eq!(Prefs::de(&json!({})), Prefs::default(), "sem arquivo: o padrão, com a supressão de ruído ligada");
        assert_eq!(Prefs::de(&json!({ "voz": { "tecla": 999, "microfone": "" } })), Prefs::default(), "tecla ou aparelho estranhos: o padrão");
    }
}
