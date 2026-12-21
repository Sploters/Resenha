// N1d: imagens do chat (anexos e emojis do servidor). Vêm só do próprio Resenha, já no tamanho em que aparecem (as miniaturas
// de server/thumbs.js), e ficam na memória até um teto: as que saíram da tela há mais tempo são soltas e voltam do servidor
// se a pessoa rolar até elas. Nada vai para o disco (o histórico no PC é a N1e). GIF e WebP animados mexem enquanto estão na
// tela (cada quadro vira uma textura); animação grande demais fica só no primeiro quadro.
use std::collections::{HashMap, VecDeque};
use std::io::Cursor;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use eframe::egui::{self, ColorImage, TextureHandle, TextureOptions};

/// Memória das imagens prontas (4 bytes por ponto).
const TETO: usize = 96 << 20;
/// Pedidos ao mesmo tempo.
const JUNTAS: usize = 4;
/// Lado maior guardado: quando não há miniatura, o servidor manda o original.
const LADO: u32 = 1600;
/// Depois disso, uma que falhou é pedida de novo.
const DE_NOVO: Duration = Duration::from_secs(60);
/// Imagem animada: no máximo estes quadros e esta memória; acima disso, só o primeiro quadro.
const QUADROS: usize = 300;
const TETO_ANIMADA: usize = 48 << 20;

#[derive(Clone)]
pub enum Vista {
    Buscando,
    Falhou,
    Pronta(TextureHandle),
}

struct Item {
    vista: Vista,
    uso: Instant, // última vez na tela (na que falhou: quando falhou)
    anim: Option<Animacao>,
}

/// Quadros de uma imagem animada: a textura de cada um e quando ele termina (em ms, desde o começo da volta).
struct Animacao {
    quadros: Vec<(TextureHandle, u64)>,
    inicio: Instant,
}

impl Animacao {
    /// O quadro de agora e quanto falta para o próximo.
    fn agora(&self) -> (TextureHandle, Duration) {
        let total = self.quadros.last().map_or(1, |q| q.1).max(1);
        let t = self.inicio.elapsed().as_millis() as u64 % total;
        let q = self.quadros.iter().find(|q| q.1 > t).unwrap_or(&self.quadros[0]);
        (q.0.clone(), Duration::from_millis(q.1.saturating_sub(t).max(1)))
    }
}

enum Aberta {
    Parada(ColorImage),
    Animada(Vec<(ColorImage, u64)>),
}

#[derive(Default)]
struct Dentro {
    itens: HashMap<String, Item>,
    fila: VecDeque<String>,
    baixando: usize,
}

#[derive(Clone, Default)]
pub struct Imagens(Arc<Mutex<Dentro>>);

/// Endereço da miniatura de um arquivo enviado (/files/<24 letras>.<tipo>/<nome>). Nada de fora do Resenha: quem manda um link
/// não descobre o endereço de internet de quem só abriu a conversa.
pub fn miniatura(url: &str, lado: f32) -> Option<String> {
    let f = url.strip_prefix("/files/")?.split('/').next()?;
    let (nome, tipo) = f.split_once('.')?;
    let bom = nome.len() == 24 && nome.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    (bom && matches!(tipo.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg" | "webp" | "bmp" | "avif" | "gif")).then(|| format!("/thumbs/{f}?s={}", lado.ceil() as u32))
}

/// Abre o arquivo (PNG, JPEG, WebP ou GIF) com limite de tamanho e de memória: um arquivo feito para travar só falha.
fn abrir(b: &[u8]) -> Result<ColorImage, String> {
    let mut r = image::ImageReader::new(Cursor::new(b)).with_guessed_format().map_err(|e| e.to_string())?;
    r.limits(limites());
    let mut img = r.decode().map_err(|e| e.to_string())?;
    if img.width().max(img.height()) > LADO {
        img = img.thumbnail(LADO, LADO);
    }
    let img = img.to_rgba8();
    Ok(ColorImage::from_rgba_unmultiplied([img.width() as usize, img.height() as usize], img.as_raw()))
}

fn limites() -> image::Limits {
    let mut l = image::Limits::default();
    l.max_image_width = Some(12_000);
    l.max_image_height = Some(12_000);
    l.max_alloc = Some(256 << 20);
    l
}

/// Quadros de um GIF ou WebP animado, cada um com quando termina. Nada (imagem parada, arquivo ruim ou animação grande
/// demais): a imagem abre parada.
fn quadros(b: &[u8]) -> Option<Vec<(ColorImage, u64)>> {
    use image::{AnimationDecoder, ImageDecoder};
    let frames = match image::guess_format(b).ok()? {
        image::ImageFormat::Gif => {
            let mut d = image::codecs::gif::GifDecoder::new(Cursor::new(b)).ok()?;
            d.set_limits(limites()).ok()?;
            d.into_frames()
        }
        image::ImageFormat::WebP => {
            let mut d = image::codecs::webp::WebPDecoder::new(Cursor::new(b)).ok()?;
            if !d.has_animation() {
                return None;
            }
            d.set_limits(limites()).ok()?;
            d.into_frames()
        }
        _ => return None,
    };
    let (mut v, mut fim, mut peso) = (Vec::new(), 0u64, 0usize);
    for f in frames {
        let f = f.ok()?;
        let (n, d) = f.delay().numer_denom_ms();
        // como os navegadores: quadro sem tempo ou rápido demais dura 100 ms
        let ms = if d == 0 { 0 } else { u64::from(n / d) };
        fim += if ms < 20 { 100 } else { ms };
        let img = f.into_buffer();
        peso += img.as_raw().len();
        if v.len() >= QUADROS || peso > TETO_ANIMADA || img.width().max(img.height()) > LADO {
            return None;
        }
        v.push((ColorImage::from_rgba_unmultiplied([img.width() as usize, img.height() as usize], img.as_raw()), fim));
    }
    (v.len() > 1).then_some(v)
}

fn abrir_tudo(b: &[u8]) -> Result<Aberta, String> {
    match quadros(b) {
        Some(q) => Ok(Aberta::Animada(q)),
        None => abrir(b).map(Aberta::Parada),
    }
}

impl Dentro {
    /// Passou do teto: solta as que não aparecem há mais tempo (nunca as que estão na tela).
    fn aparar(&mut self, teto: usize, agora: Instant) -> Vec<Item> {
        let px = |t: &TextureHandle| t.resolution().iter().product::<usize>() * 4;
        let peso = |i: &Item| match (&i.anim, &i.vista) {
            (Some(a), _) => a.quadros.iter().map(|q| px(&q.0)).sum(),
            (None, Vista::Pronta(t)) => px(t),
            _ => 0,
        };
        let mut soma: usize = self.itens.values().map(peso).sum();
        let fora_da_tela = |i: &Item| peso(i) > 0 && agora.saturating_duration_since(i.uso) > Duration::from_secs(2);
        let mut velhas: Vec<(Instant, String)> = self.itens.iter().filter(|(_, i)| fora_da_tela(i)).map(|(c, i)| (i.uso, c.clone())).collect();
        velhas.sort();
        let mut fora = Vec::new();
        for (_, c) in velhas {
            if soma <= teto {
                break;
            }
            if let Some(i) = self.itens.remove(&c) {
                soma -= peso(&i);
                fora.push(i);
            }
        }
        fora
    }
}

impl Imagens {
    fn preso(&self) -> MutexGuard<'_, Dentro> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Como a imagem está agora; na primeira vez, pede ao servidor e redesenha quando chegar.
    pub fn ver(&self, ctx: &egui::Context, caminho: &str) -> Vista {
        let mut d = self.preso();
        if let Some(i) = d.itens.get_mut(caminho) {
            let falhou = matches!(i.vista, Vista::Falhou);
            if !falhou || i.uso.elapsed() < DE_NOVO {
                if !falhou {
                    i.uso = Instant::now();
                }
                if let Some(a) = &i.anim {
                    let (t, falta) = a.agora();
                    ctx.request_repaint_after(falta); // só mexe enquanto aparece: fora da tela, ninguém pede o quadro
                    return Vista::Pronta(t);
                }
                return i.vista.clone();
            }
        }
        d.itens.insert(caminho.to_string(), Item { vista: Vista::Buscando, uso: Instant::now(), anim: None });
        if cfg!(test) {
            return Vista::Buscando; // os testes põem as imagens à mão: nada de rede
        }
        d.fila.push_back(caminho.to_string());
        if d.baixando < JUNTAS {
            d.baixando += 1;
            let (eu, ctx) = (self.clone(), ctx.clone());
            if let Err(e) = thread::Builder::new().name("imagem".into()).spawn(move || eu.baixar(&ctx)) {
                crate::log::line(&format!("imagem: {e}"));
                d.baixando -= 1;
            }
        }
        Vista::Buscando
    }

    /// Esvazia a fila, uma imagem por vez.
    fn baixar(&self, ctx: &egui::Context) {
        loop {
            let caminho = {
                let mut d = self.preso();
                match d.fila.pop_front() {
                    Some(c) => c,
                    None => {
                        d.baixando -= 1;
                        return;
                    }
                }
            };
            let r = crate::api::baixar(&caminho).and_then(|b| std::panic::catch_unwind(|| abrir_tudo(&b)).unwrap_or_else(|_| Err("arquivo inválido".into())));
            let (vista, anim) = match r {
                Ok(Aberta::Parada(img)) => (Vista::Pronta(ctx.load_texture(caminho.as_str(), img, TextureOptions::LINEAR)), None),
                Ok(Aberta::Animada(q)) => {
                    let quadros: Vec<_> = q.into_iter().enumerate().map(|(n, (img, fim))| (ctx.load_texture(format!("{caminho}#{n}"), img, TextureOptions::LINEAR), fim)).collect();
                    (Vista::Pronta(quadros[0].0.clone()), Some(Animacao { quadros, inicio: Instant::now() }))
                }
                Err(e) => {
                    crate::log::line(&format!("imagem: {e}"));
                    (Vista::Falhou, None)
                }
            };
            let agora = Instant::now();
            let fora = {
                let mut d = self.preso();
                d.itens.insert(caminho, Item { vista, uso: agora, anim });
                d.aparar(TETO, agora)
            };
            drop(fora); // solta as texturas fora da trava
            ctx.request_repaint();
        }
    }

    /// Imagem pronta de uma cor só, para os testes e as fotos das telas.
    #[cfg(test)]
    pub fn por(&self, ctx: &egui::Context, caminho: &str, tam: [usize; 2], cor: egui::Color32) {
        let t = ctx.load_texture(caminho, ColorImage::filled(tam, cor), TextureOptions::LINEAR);
        self.preso().itens.insert(caminho.to_string(), Item { vista: Vista::Pronta(t), uso: Instant::now(), anim: None });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn so_arquivo_do_resenha() {
        let f = "0123456789abcdef01234567";
        assert_eq!(miniatura(&format!("/files/{f}.PNG/foto%20da%20turma.png"), 400.2), Some(format!("/thumbs/{f}.PNG?s=401")));
        for u in [format!("https://exemplo.com/files/{f}.png/x.png"), format!("/files/{f}.svg/x.svg"), format!("/files/{f}.mp4/x.mp4"), "/files/../x.png".into(), format!("/files/{f}"), format!("/files/{f}.png?x/y")] {
            assert_eq!(miniatura(&u, 400.0), None, "{u}");
        }
    }

    #[test]
    fn abre_e_recusa() {
        use image::ImageFormat::{Gif, Jpeg, Png, WebP};
        for (f, w, h) in [(Png, 40, 20), (Jpeg, 40, 20), (WebP, 40, 20), (Gif, 40, 20), (Png, 3200, 100)] {
            let mut b = Cursor::new(Vec::new());
            // o GIF só grava com transparência; os outros aceitam sem
            let img = image::DynamicImage::new_rgb8(w, h);
            let img = if f == Gif { image::DynamicImage::from(img.to_rgba8()) } else { img };
            img.write_to(&mut b, f).unwrap();
            let i = abrir(b.get_ref()).unwrap_or_else(|e| panic!("{f:?}: {e}"));
            assert_eq!(i.resolution(), if w > LADO { [1600, 50] } else { [40, 20] }, "{f:?}");
        }
        assert!(abrir(b"<html>nada</html>").is_err() && abrir(&[]).is_err());
    }

    #[test]
    fn gif_animado_mexe() {
        use image::codecs::gif::GifEncoder;
        use image::{Delay, Frame, Rgba, RgbaImage};
        let mut b = Vec::new();
        {
            let mut e = GifEncoder::new(&mut b);
            for (cor, ms) in [(Rgba([255, 0, 0, 255]), 100), (Rgba([0, 0, 255, 255]), 200), (Rgba([0, 255, 0, 255]), 0)] {
                e.encode_frame(Frame::from_parts(RgbaImage::from_pixel(8, 6, cor), 0, 0, Delay::from_numer_denom_ms(ms, 1))).unwrap();
            }
        }
        let q = quadros(&b).expect("3 quadros");
        assert_eq!(q.iter().map(|x| x.1).collect::<Vec<_>>(), vec![100, 300, 400], "quadro sem tempo dura 100 ms");
        assert!(matches!(abrir_tudo(&b), Ok(Aberta::Animada(_))));
        let mut parado = Cursor::new(Vec::new());
        image::DynamicImage::new_rgba8(8, 6).write_to(&mut parado, image::ImageFormat::Gif).unwrap();
        assert!(quadros(parado.get_ref()).is_none() && matches!(abrir_tudo(parado.get_ref()), Ok(Aberta::Parada(_))), "GIF de um quadro abre parado");

        let ctx = egui::Context::default();
        let tex: Vec<_> = q.into_iter().enumerate().map(|(n, (img, fim))| (ctx.load_texture(format!("g#{n}"), img, TextureOptions::LINEAR), fim)).collect();
        let ids: Vec<_> = tex.iter().map(|t| t.0.id()).collect();
        let a = Animacao { quadros: tex, inicio: Instant::now() - Duration::from_millis(150) };
        let (t, falta) = a.agora();
        assert_eq!(t.id(), ids[1]);
        assert!(falta <= Duration::from_millis(150) && falta > Duration::from_millis(100), "{falta:?}");
        let a = Animacao { inicio: Instant::now() - Duration::from_millis(450), ..a };
        assert_eq!(a.agora().0.id(), ids[0], "volta ao começo");
    }

    #[test]
    fn solta_as_que_sairam_da_tela() {
        let (ctx, x) = (egui::Context::default(), Imagens::default());
        for c in ["a", "b", "c"] {
            x.por(&ctx, c, [100, 100], egui::Color32::RED); // 40 mil bytes cada
        }
        let agora = Instant::now() + Duration::from_secs(10);
        let mut d = x.preso();
        d.itens.get_mut("c").unwrap().uso = agora; // a única na tela
        d.itens.get_mut("b").unwrap().uso = agora - Duration::from_secs(5);
        assert_eq!(d.aparar(100_000, agora).len(), 1);
        assert!(!d.itens.contains_key("a") && d.itens.contains_key("b"), "sai a mais antiga");
        assert_eq!(d.aparar(0, agora).len(), 1);
        assert!(d.itens.contains_key("c"), "a que está na tela fica, mesmo acima do teto");
    }
}
