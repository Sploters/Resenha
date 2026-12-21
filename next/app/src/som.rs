// Etapa 3a: o som da chamada no PC. Microfone e alto-falante padrão do Windows (cpal, WASAPI); por dentro, tudo em 48 kHz
// e mono, e a troca de taxa e de canais do aparelho fica aqui. Quem fala entra na mistura com uma fila própria, que
// espera um pouco antes de tocar (a rede não entrega certinho) e joga fora o mais velho se atrasar demais.
// Etapa 3b: o aparelho escolhido (o padrão do Windows se ele sumiu) e o volume de cada pessoa.
use std::collections::{HashMap, VecDeque};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

pub const TAXA: u32 = 48_000;
/// Pontos por milissegundo, em 48 kHz.
const MS: usize = 48;
/// Guardado antes de começar a tocar alguém.
const COMECO: usize = 60 * MS;
/// Mais que isso na fila de alguém: o mais velho sai (senão a voz fica cada vez mais atrasada).
const TETO: usize = 400 * MS;
/// Microfone: no máximo isso esperando para sair.
pub const TETO_MIC: usize = 400 * MS;

pub fn preso<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Default)]
struct Fonte {
    fila: VecDeque<f32>,
    tocando: bool,
}

/// O que toca no alto-falante: a voz de cada pessoa da sala, somada, cada uma no volume escolhido.
#[derive(Default)]
pub struct Mistura {
    fontes: HashMap<String, Fonte>,
    ganhos: HashMap<String, f32>,
}

impl Mistura {
    /// Volume de cada pessoa (1 = normal); quem não está na lista fica no normal.
    pub fn ganhos(&mut self, g: HashMap<String, f32>) {
        self.ganhos = g;
    }

    /// Chegou voz de `quem` (48 kHz, mono).
    pub fn por(&mut self, quem: &str, pcm: &[f32]) {
        let f = self.fontes.entry(quem.to_string()).or_default();
        f.fila.extend(pcm.iter().copied());
        if f.fila.len() > TETO {
            let n = f.fila.len() - COMECO;
            f.fila.drain(..n);
        }
    }

    pub fn tirar_fonte(&mut self, quem: &str) {
        self.fontes.remove(quem);
    }

    pub fn limpar(&mut self) {
        self.fontes.clear();
    }

    /// Os próximos `sai.len()` pontos: a soma de quem já tem o bastante guardado.
    pub fn tirar(&mut self, sai: &mut [f32]) {
        sai.fill(0.0);
        for (quem, f) in self.fontes.iter_mut() {
            if !f.tocando {
                if f.fila.len() < COMECO {
                    continue;
                }
                f.tocando = true;
            }
            let n = f.fila.len().min(sai.len());
            let g = self.ganhos.get(quem).copied().unwrap_or(1.0);
            for (s, x) in sai.iter_mut().zip(f.fila.drain(..n)) {
                *s += x * g;
            }
            if f.fila.is_empty() {
                f.tocando = false; // acabou o que veio: espera juntar de novo
            }
        }
        for s in sai.iter_mut() {
            *s = s.clamp(-1.0, 1.0);
        }
    }
}

/// Troca a taxa de amostragem, de um bloco para o outro sem emenda. Linear: para voz, basta.
pub struct Taxa {
    passo: f64,
    pos: f64, // onde cai a próxima saída, em pontos de entrada a partir do bloco que chega (-1: o último do bloco anterior)
    antes: f32,
}

impl Taxa {
    pub fn nova(de: u32, para: u32) -> Self {
        Taxa { passo: f64::from(de.max(1)) / f64::from(para.max(1)), pos: 0.0, antes: 0.0 }
    }

    /// Pontos de entrada que bastam para sair `n`.
    pub fn precisa(&self, n: usize) -> usize {
        ((self.pos + n as f64 * self.passo).ceil() as isize + 1).max(2) as usize
    }

    pub fn passar(&mut self, ent: &[f32], sai: &mut Vec<f32>) {
        let Some(&ultimo) = ent.last() else { return };
        let (antes, fim) = (self.antes, ent.len() as f64 - 1.0);
        let ponto = |i: isize| if i < 0 { antes } else { ent[i as usize] };
        let mut p = self.pos;
        while p < fim {
            let i = p.floor();
            let (a, b) = (ponto(i as isize), ponto(i as isize + 1));
            sai.push(a + (b - a) * (p - i) as f32);
            p += self.passo;
        }
        self.pos = p - ent.len() as f64;
        self.antes = ultimo;
    }
}

/// Microfone e alto-falante abertos, numa linha de execução própria (o cpal quer o aparelho sempre na mesma). Fecham
/// quando isto cai.
pub struct Aparelhos {
    _fechar: mpsc::Sender<()>,
    pub sem_microfone: bool,
    pub sem_saida: bool,
}

fn texto(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Aparelho pelo id guardado; sumiu (fone desligado) ou nenhum escolhido: o padrão do Windows.
fn achar(host: &cpal::Host, id: Option<&str>, entrada: bool) -> Option<cpal::Device> {
    let escolhido = id.and_then(|s| s.parse::<cpal::DeviceId>().ok()).and_then(|i| host.device_by_id(&i));
    escolhido.or_else(|| if entrada { host.default_input_device() } else { host.default_output_device() })
}

/// Microfones e alto-falantes deste PC: (id, nome).
pub fn listar() -> (Vec<(String, String)>, Vec<(String, String)>) {
    let host = cpal::default_host();
    let lista = |r: Result<Box<dyn Iterator<Item = cpal::Device>>, cpal::Error>| -> Vec<(String, String)> {
        r.map(|l| l.filter_map(|d| Some((d.id().ok()?.to_string(), d.description().ok()?.name().to_string()))).collect()).unwrap_or_default()
    };
    let ent = lista(host.input_devices().map(|l| Box::new(l) as Box<dyn Iterator<Item = cpal::Device>>));
    let sai = lista(host.output_devices().map(|l| Box::new(l) as Box<dyn Iterator<Item = cpal::Device>>));
    (ent, sai)
}

/// Abre o microfone e o alto-falante (os escolhidos ou os padrão). O que falha (PC sem microfone, aparelho ocupado) só fica
/// de fora.
pub fn abrir(mic: Arc<Mutex<VecDeque<f32>>>, mistura: Arc<Mutex<Mistura>>, entrada: Option<String>, saida: Option<String>) -> Aparelhos {
    let (fechar, esperar) = mpsc::channel::<()>();
    let (pronto, abriu) = mpsc::channel();
    let corpo = move || {
        let host = cpal::default_host();
        let entrada = achar(&host, entrada.as_deref(), true).ok_or_else(|| "nenhum microfone".to_string()).and_then(|d| abrir_mic(&d, mic));
        let saida = achar(&host, saida.as_deref(), false).ok_or_else(|| "nenhum alto-falante".to_string()).and_then(|d| abrir_saida(&d, mistura));
        for (o_que, r) in [("microfone", entrada.as_ref().err()), ("alto-falante", saida.as_ref().err())] {
            if let Some(e) = r {
                crate::log::line(&format!("voz: {o_que}: {e}"));
            }
        }
        let _ = pronto.send((entrada.is_err(), saida.is_err()));
        let _ = esperar.recv(); // até a chamada acabar
        drop((entrada, saida));
    };
    if let Err(e) = thread::Builder::new().name("som".into()).spawn(corpo) {
        crate::log::line(&format!("voz: som: {e}"));
    }
    let (sem_microfone, sem_saida) = abriu.recv_timeout(Duration::from_secs(8)).unwrap_or((true, true));
    Aparelhos { _fechar: fechar, sem_microfone, sem_saida }
}

fn erro_do_aparelho(e: cpal::Error) {
    crate::log::line(&format!("voz: aparelho de som: {e}"));
}

fn abrir_mic(d: &cpal::Device, mic: Arc<Mutex<VecDeque<f32>>>) -> Result<cpal::Stream, String> {
    let c = d.default_input_config().map_err(texto)?;
    let (canais, formato) = (usize::from(c.channels().max(1)), c.sample_format());
    let mut taxa = Taxa::nova(c.sample_rate(), TAXA);
    let cfg: cpal::StreamConfig = c.into();
    let (mut mono, mut pronto) = (Vec::new(), Vec::new());
    let mut por = move |x: &mut dyn Iterator<Item = f32>| {
        mono.clear();
        let mut soma = (0.0, 0);
        for s in x {
            soma = (soma.0 + s, soma.1 + 1);
            if soma.1 == canais {
                mono.push(soma.0 / canais as f32);
                soma = (0.0, 0);
            }
        }
        pronto.clear();
        taxa.passar(&mono, &mut pronto);
        let mut m = preso(&mic);
        m.extend(pronto.iter().copied());
        let n = m.len();
        if n > TETO_MIC {
            m.drain(..n - TETO_MIC);
        }
    };
    let s = match formato {
        cpal::SampleFormat::F32 => d.build_input_stream(cfg, move |x: &[f32], _: &cpal::InputCallbackInfo| por(&mut x.iter().copied()), erro_do_aparelho, None),
        cpal::SampleFormat::I16 => d.build_input_stream(cfg, move |x: &[i16], _: &cpal::InputCallbackInfo| por(&mut x.iter().map(|s| f32::from(*s) / 32768.0)), erro_do_aparelho, None),
        outro => return Err(format!("formato do microfone sem suporte: {outro}")),
    }
    .map_err(texto)?;
    s.play().map_err(texto)?;
    Ok(s)
}

/// Enche o alto-falante: tira da mistura (48 kHz) e passa para a taxa do aparelho.
struct Tocador {
    taxa: Taxa,
    pronto: VecDeque<f32>,
    tirado: Vec<f32>,
    feito: Vec<f32>,
    mistura: Arc<Mutex<Mistura>>,
}

impl Tocador {
    fn proximo(&mut self, n: usize) {
        while self.pronto.len() < n {
            let k = self.taxa.precisa(n - self.pronto.len());
            self.tirado.resize(k, 0.0);
            preso(&self.mistura).tirar(&mut self.tirado);
            self.feito.clear();
            self.taxa.passar(&self.tirado, &mut self.feito);
            self.pronto.extend(self.feito.iter().copied());
        }
    }

    fn tocar<T: Copy>(&mut self, x: &mut [T], canais: usize, de: impl Fn(f32) -> T) {
        self.proximo(x.len() / canais);
        for q in x.chunks_mut(canais) {
            let s = de(self.pronto.pop_front().unwrap_or(0.0));
            q.fill(s);
        }
    }
}

fn abrir_saida(d: &cpal::Device, mistura: Arc<Mutex<Mistura>>) -> Result<cpal::Stream, String> {
    let c = d.default_output_config().map_err(texto)?;
    let (canais, formato) = (usize::from(c.channels().max(1)), c.sample_format());
    let mut t = Tocador { taxa: Taxa::nova(TAXA, c.sample_rate()), pronto: VecDeque::new(), tirado: Vec::new(), feito: Vec::new(), mistura };
    let cfg: cpal::StreamConfig = c.into();
    let s = match formato {
        cpal::SampleFormat::F32 => d.build_output_stream(cfg, move |x: &mut [f32], _: &cpal::OutputCallbackInfo| t.tocar(x, canais, |s| s), erro_do_aparelho, None),
        cpal::SampleFormat::I16 => d.build_output_stream(cfg, move |x: &mut [i16], _: &cpal::OutputCallbackInfo| t.tocar(x, canais, |s| (s * 32767.0) as i16), erro_do_aparelho, None),
        outro => return Err(format!("formato do alto-falante sem suporte: {outro}")),
    }
    .map_err(texto)?;
    s.play().map_err(texto)?;
    Ok(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mistura_espera_soma_e_nao_atrasa() {
        let mut m = Mistura::default();
        let mut sai = vec![0.0; 960];
        m.por("a", &vec![0.25; 960]); // 20 ms: ainda guardando
        m.tirar(&mut sai);
        assert!(sai.iter().all(|s| *s == 0.0));
        m.por("a", &vec![0.25; 2 * 960]);
        m.por("b", &vec![0.5; 3 * 960]);
        m.tirar(&mut sai);
        assert!(sai.iter().all(|s| (*s - 0.75).abs() < 1e-6), "os dois somados");
        m.por("c", &vec![0.9; 3 * 960]);
        m.por("d", &vec![0.9; 3 * 960]);
        m.tirar(&mut sai);
        assert!(sai.iter().all(|s| *s == 1.0), "não passa do máximo");
        m.por("e", &vec![0.1; TETO + 4800]);
        assert_eq!(m.fontes["e"].fila.len(), COMECO, "atrasou demais: fica só com o mais novo");
        m.tirar_fonte("e");
        assert!(!m.fontes.contains_key("e"));
        let mut m = Mistura::default();
        m.ganhos(HashMap::from([("a".to_string(), 0.5), ("b".to_string(), 0.0)]));
        m.por("a", &vec![0.4; 3 * 960]);
        m.por("b", &vec![0.4; 3 * 960]);
        m.por("c", &vec![0.1; 3 * 960]);
        m.tirar(&mut sai);
        assert!(sai.iter().all(|s| (*s - 0.3).abs() < 1e-6), "a pela metade, b mudo, c normal: {}", sai[0]);
    }

    #[test]
    fn troca_de_taxa() {
        // igual: passa tudo, com um ponto de atraso
        let mut t = Taxa::nova(48_000, 48_000);
        let mut sai = Vec::new();
        t.passar(&[1.0, 2.0, 3.0], &mut sai);
        t.passar(&[4.0, 5.0], &mut sai);
        assert_eq!(sai, [1.0, 2.0, 3.0, 4.0]);
        // 44,1 kHz para 48 kHz e de volta: o número de pontos acompanha a razão
        for (de, para) in [(44_100, 48_000), (48_000, 44_100), (16_000, 48_000), (48_000, 96_000)] {
            let mut t = Taxa::nova(de, para);
            let mut sai = Vec::new();
            for _ in 0..100 {
                t.passar(&vec![0.5; de as usize / 100], &mut sai);
            }
            let esperado = para as f64;
            assert!((sai.len() as f64 - esperado).abs() <= 2.0 + esperado * 0.001, "{de}->{para}: {}", sai.len());
            assert!(sai.iter().skip(1).all(|s| (*s - 0.5).abs() < 1e-6));
        }
        // precisa: sempre dá o que pediu
        let mut t = Taxa::nova(44_100, 48_000);
        for n in [1, 7, 441, 480, 1024] {
            let mut sai = Vec::new();
            t.passar(&vec![0.0; t.precisa(n)], &mut sai);
            assert!(sai.len() >= n, "{n}: {}", sai.len());
        }
    }

    #[test]
    fn tocador_enche_o_que_o_aparelho_pede() {
        let mistura = Arc::new(Mutex::new(Mistura::default()));
        preso(&mistura).por("a", &vec![0.5; 4800]);
        let mut t = Tocador { taxa: Taxa::nova(TAXA, 44_100), pronto: VecDeque::new(), tirado: Vec::new(), feito: Vec::new(), mistura };
        let mut x = vec![0i16; 441 * 2]; // 10 ms em estéreo
        for _ in 0..5 {
            t.tocar(&mut x, 2, |s| (s * 32767.0) as i16);
        }
        assert!(x.chunks(2).all(|q| q[0] == q[1]), "o mesmo nos dois lados");
        assert!(x.iter().skip(2).all(|s| (*s - 16383).abs() <= 1), "{:?}", &x[..8]);
        assert!(t.pronto.len() < 441, "não acumula: {}", t.pronto.len());
    }
}
