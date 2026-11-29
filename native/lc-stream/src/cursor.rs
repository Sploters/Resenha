//! Cursor desenhado na captura DXGI. O DXGI Desktop Duplication entrega a imagem da tela SEM o ponteiro do mouse (ele vem
//! à parte: posição em DXGI_OUTDUPL_FRAME_INFO e formato em GetFramePointerShape). Quem joga vê o cursor normalmente;
//! sem isto, quem assiste não via. Aqui o formato vira uma textura BGRA pequena e é desenhado por cima de uma cópia do
//! quadro, na placa de vídeo (um retângulo com mistura alfa), antes do VideoProcessor.
//!
//! Por que uma cópia: a textura do DXGI é do Windows e só vale enquanto o quadro está preso. A cópia "limpa" (sem cursor)
//! também serve para redesenhar quando só o mouse mexeu e a tela ficou igual (o DXGI avisa sem imagem nova).
//! Shader compilado na hora pelo d3dcompiler_47 do Windows; se não compilar, a transmissão segue sem cursor (como antes).
use crate::win::{e, R};
use windows::core::{s, Interface};
use windows::Win32::Graphics::Direct3D::Fxc::D3DCompile;
use windows::Win32::Graphics::Direct3D::{ID3DBlob, D3D11_SRV_DIMENSION_TEXTURE2D, D3D_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP};
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;
use windows::Win32::Graphics::Dxgi::*;

const HLSL: &str = r#"
cbuffer C : register(b0) { float4 r; };
struct V { float4 p : SV_Position; float2 t : TEXCOORD0; };
V vs(uint i : SV_VertexID) { float2 u = float2(i & 1, i >> 1); V o; o.p = float4(lerp(r.x, r.z, u.x), lerp(r.y, r.w, u.y), 0, 1); o.t = u; return o; }
Texture2D tx : register(t0); SamplerState sm : register(s0);
float4 ps(V i) : SV_Target { return tx.Sample(sm, i.t); }
"#;

/// Formato do ponteiro (como o DXGI entrega) -> BGRA com alfa (sem pré-multiplicar), largura e altura.
/// kind: 1 monocromático (máscaras AND e XOR de 1 bit, altura dobrada), 2 colorido (BGRA com alfa), 4 colorido com
/// máscara (o byte alfa é 0 = pinta a cor, 0xFF = XOR com a tela). XOR (inverter a tela) não dá para fazer com mistura
/// alfa: vira branco (o I de texto e o cursor clássico invertem; num jogo, quase sempre sobre fundo escuro).
pub fn shape_to_bgra(kind: u32, w: u32, h: u32, pitch: u32, data: &[u8]) -> Option<(Vec<u8>, u32, u32)> {
    let (w, p) = (w as usize, pitch as usize);
    let h = if kind == 1 { h as usize / 2 } else { h as usize };
    if w == 0 || h == 0 || w > 256 || h > 256 { return None; }
    let mut out = vec![0u8; w * h * 4];
    for y in 0..h {
        for x in 0..w {
            let o = (y * w + x) * 4;
            let px: [u8; 4] = match kind {
                1 => {
                    let bit = 0x80u8 >> (x % 8);
                    let and = data.get(y * p + x / 8)? & bit != 0;
                    let xor = data.get((y + h) * p + x / 8)? & bit != 0;
                    match (and, xor) { (false, false) => [0, 0, 0, 255], (false, true) => [255, 255, 255, 255], (true, false) => [0, 0, 0, 0], (true, true) => [255, 255, 255, 255] }
                }
                2 => { let i = y * p + x * 4; let s = data.get(i..i + 4)?; [s[0], s[1], s[2], s[3]] }
                4 => {
                    let i = y * p + x * 4; let s = data.get(i..i + 4)?;
                    if s[3] == 0 { [s[0], s[1], s[2], 255] } else if s[0] | s[1] | s[2] == 0 { [0, 0, 0, 0] } else { [255, 255, 255, 255] }
                }
                _ => return None,
            };
            out[o..o + 4].copy_from_slice(&px);
        }
    }
    Some((out, w as u32, h as u32))
}

pub struct Cursor {
    vs: ID3D11VertexShader, ps: ID3D11PixelShader, blend: ID3D11BlendState, samp: ID3D11SamplerState, cb: ID3D11Buffer,
    /// textura do formato atual e o tamanho dela
    shape: Option<(ID3D11ShaderResourceView, u32, u32)>,
    /// posição do canto do formato na tela capturada (pixels da saída) e se o ponteiro está visível nela
    pub pos: (i32, i32), pub visible: bool,
    clean: Option<ID3D11Texture2D>, comp: Option<(ID3D11Texture2D, ID3D11RenderTargetView)>, size: (u32, u32, i32),
    buf: Vec<u8>,
    /// quantas vezes desenhou e o último erro (vai no info da captura)
    pub drawn: u64, pub err: String,
}

fn compile(entry: windows::core::PCSTR, target: windows::core::PCSTR) -> R<ID3DBlob> {
    let mut code: Option<ID3DBlob> = None; let mut errs: Option<ID3DBlob> = None;
    let r = unsafe { D3DCompile(HLSL.as_ptr() as _, HLSL.len(), s!("cursor"), None, None, entry, target, 0, 0, &mut code, Some(&mut errs)) };
    if let Err(x) = r {
        let msg = errs.map(|b| unsafe { String::from_utf8_lossy(std::slice::from_raw_parts(b.GetBufferPointer() as *const u8, b.GetBufferSize())).into_owned() }).unwrap_or_default();
        return Err(format!("shader do cursor: {} {msg}", x.message()));
    }
    code.ok_or_else(|| "shader do cursor vazio".into())
}
fn bytes(b: &ID3DBlob) -> &[u8] { unsafe { std::slice::from_raw_parts(b.GetBufferPointer() as *const u8, b.GetBufferSize()) } }

impl Cursor {
    pub fn new(dev: &ID3D11Device) -> R<Self> {
        let (vb, pb) = (compile(s!("vs"), s!("vs_4_0"))?, compile(s!("ps"), s!("ps_4_0"))?);
        let mut vs = None; let mut ps = None;
        e(unsafe { dev.CreateVertexShader(bytes(&vb), None, Some(&mut vs)) }, "VS do cursor")?;
        e(unsafe { dev.CreatePixelShader(bytes(&pb), None, Some(&mut ps)) }, "PS do cursor")?;
        let mut bd = D3D11_BLEND_DESC::default();
        bd.RenderTarget[0] = D3D11_RENDER_TARGET_BLEND_DESC { BlendEnable: true.into(), SrcBlend: D3D11_BLEND_SRC_ALPHA, DestBlend: D3D11_BLEND_INV_SRC_ALPHA, BlendOp: D3D11_BLEND_OP_ADD,
            SrcBlendAlpha: D3D11_BLEND_ONE, DestBlendAlpha: D3D11_BLEND_INV_SRC_ALPHA, BlendOpAlpha: D3D11_BLEND_OP_ADD, RenderTargetWriteMask: D3D11_COLOR_WRITE_ENABLE_ALL.0 as u8 };
        let mut blend = None; e(unsafe { dev.CreateBlendState(&bd, Some(&mut blend)) }, "blend do cursor")?;
        let sd = D3D11_SAMPLER_DESC { Filter: D3D11_FILTER_MIN_MAG_MIP_POINT, AddressU: D3D11_TEXTURE_ADDRESS_CLAMP, AddressV: D3D11_TEXTURE_ADDRESS_CLAMP, AddressW: D3D11_TEXTURE_ADDRESS_CLAMP, MaxLOD: f32::MAX, ..Default::default() };
        let mut samp = None; e(unsafe { dev.CreateSamplerState(&sd, Some(&mut samp)) }, "sampler do cursor")?;
        let cd = D3D11_BUFFER_DESC { ByteWidth: 16, Usage: D3D11_USAGE_DEFAULT, BindFlags: D3D11_BIND_CONSTANT_BUFFER.0 as u32, ..Default::default() };
        let mut cb = None; e(unsafe { dev.CreateBuffer(&cd, None, Some(&mut cb)) }, "buffer do cursor")?;
        Ok(Self { vs: vs.ok_or("VS")?, ps: ps.ok_or("PS")?, blend: blend.ok_or("blend")?, samp: samp.ok_or("sampler")?, cb: cb.ok_or("cb")?, shape: None,
            pos: (0, 0), visible: false, clean: None, comp: None, size: (0, 0, 0), buf: vec![], drawn: 0, err: String::new() })
    }

    /// lê posição e formato novos do quadro do DXGI. Devolve true se o ponteiro mudou (mexeu, apareceu, sumiu, trocou)
    pub fn update(&mut self, dev: &ID3D11Device, dup: &IDXGIOutputDuplication, info: &DXGI_OUTDUPL_FRAME_INFO) -> bool {
        let mut changed = false;
        if info.LastMouseUpdateTime != 0 {
            let (v, p) = (info.PointerPosition.Visible.as_bool(), (info.PointerPosition.Position.x, info.PointerPosition.Position.y));
            changed |= v != self.visible || (v && p != self.pos);
            self.visible = v; self.pos = p;
        }
        if info.PointerShapeBufferSize > 0 {
            let n = info.PointerShapeBufferSize as usize; if self.buf.len() < n { self.buf.resize(n, 0); }
            let mut need = 0u32; let mut si = DXGI_OUTDUPL_POINTER_SHAPE_INFO::default();
            match unsafe { dup.GetFramePointerShape(n as u32, self.buf.as_mut_ptr() as _, &mut need, &mut si) } {
                Ok(()) => match shape_to_bgra(si.Type, si.Width, si.Height, si.Pitch, &self.buf[..n]) {
                    Some((px, w, h)) => { self.shape = upload(dev, &px, w, h).map_err(|x| self.err = x).ok().map(|v| (v, w, h)); changed = true; }
                    None => self.err = format!("formato de cursor desconhecido (tipo {}, {}x{})", si.Type, si.Width, si.Height),
                },
                Err(x) => self.err = format!("GetFramePointerShape: {}", x.message()),
            }
        }
        changed
    }

    /// fresh: o quadro novo do DXGI (guarda uma cópia limpa); None = só o mouse mexeu (redesenha sobre a última cópia).
    /// Devolve a textura com o cursor por cima, ou None se não há o que desenhar (aí vale o quadro original).
    pub fn compose(&mut self, dev: &ID3D11Device, ctx: &ID3D11DeviceContext, fresh: Option<&ID3D11Texture2D>) -> R<Option<ID3D11Texture2D>> {
        if let Some(src) = fresh {
            let mut td = D3D11_TEXTURE2D_DESC::default(); unsafe { src.GetDesc(&mut td) };
            if (td.Width, td.Height, td.Format.0) != self.size { self.make(dev, &td)?; }
            if let Some(c) = &self.clean { unsafe { ctx.CopyResource(c, src) }; }
        }
        let (Some(clean), Some((comp, rtv))) = (&self.clean, &self.comp) else { return Ok(None) };
        if fresh.is_some() && !(self.visible && self.shape.is_some()) { return Ok(None); } // sem cursor à vista: vale o quadro original
        unsafe { ctx.CopyResource(comp, clean) };
        if let (true, Some((srv, w, h))) = (self.visible, &self.shape) {
            let (sw, sh) = (self.size.0 as f32, self.size.1 as f32);
            let (x0, y0) = (self.pos.0 as f32, self.pos.1 as f32);
            let r = [x0 / sw * 2.0 - 1.0, 1.0 - y0 / sh * 2.0, (x0 + *w as f32) / sw * 2.0 - 1.0, 1.0 - (y0 + *h as f32) / sh * 2.0];
            unsafe {
                ctx.UpdateSubresource(&self.cb, 0, None, r.as_ptr() as _, 0, 0);
                ctx.OMSetRenderTargets(Some(&[Some(rtv.clone())]), None);
                ctx.OMSetBlendState(&self.blend, Some(&[0.0; 4]), 0xffff_ffff);
                ctx.RSSetViewports(Some(&[D3D11_VIEWPORT { TopLeftX: 0.0, TopLeftY: 0.0, Width: sw, Height: sh, MinDepth: 0.0, MaxDepth: 1.0 }]));
                ctx.IASetInputLayout(None);
                ctx.IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
                ctx.VSSetShader(&self.vs, None); ctx.VSSetConstantBuffers(0, Some(&[Some(self.cb.clone())]));
                ctx.PSSetShader(&self.ps, None); ctx.PSSetShaderResources(0, Some(&[Some(srv.clone())])); ctx.PSSetSamplers(0, Some(&[Some(self.samp.clone())]));
                ctx.Draw(4, 0);
                // solta o alvo: a mesma textura entra em seguida no VideoProcessor
                ctx.OMSetRenderTargets(None, None); ctx.PSSetShaderResources(0, Some(&[None]));
            }
            self.drawn += 1;
            if self.drawn == 1 { if let Ok(p) = std::env::var("LC_CURSOR_DUMP") { if let Err(x) = dump(dev, ctx, comp, self.pos, self.size, &p) { self.err = x; } } }
        }
        Ok(Some(comp.clone()))
    }

    fn make(&mut self, dev: &ID3D11Device, td: &D3D11_TEXTURE2D_DESC) -> R<()> {
        self.clean = None; self.comp = None;
        let d = D3D11_TEXTURE2D_DESC { Width: td.Width, Height: td.Height, MipLevels: 1, ArraySize: 1, Format: td.Format, SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32, CPUAccessFlags: 0, MiscFlags: 0 };
        let mut a = None; e(unsafe { dev.CreateTexture2D(&d, None, Some(&mut a)) }, "copia limpa do cursor")?;
        let mut b = None; e(unsafe { dev.CreateTexture2D(&d, None, Some(&mut b)) }, "copia com cursor")?;
        let b = b.ok_or("textura")?;
        let mut rtv = None; e(unsafe { dev.CreateRenderTargetView(&b, None, Some(&mut rtv)) }, "alvo do cursor")?;
        self.clean = a; self.comp = Some((b, rtv.ok_or("rtv")?)); self.size = (td.Width, td.Height, td.Format.0);
        Ok(())
    }
}

/// só para teste (LC_CURSOR_DUMP=arquivo.bmp): grava 240x240 do quadro com o cursor em volta da posição dele
fn dump(dev: &ID3D11Device, ctx: &ID3D11DeviceContext, comp: &ID3D11Texture2D, pos: (i32, i32), size: (u32, u32, i32), path: &str) -> R<()> {
    const S: u32 = 240;
    let (x0, y0) = ((pos.0 - 40).clamp(0, size.0 as i32 - S as i32).max(0) as u32, (pos.1 - 40).clamp(0, size.1 as i32 - S as i32).max(0) as u32);
    let d = D3D11_TEXTURE2D_DESC { Width: S, Height: S, MipLevels: 1, ArraySize: 1, Format: DXGI_FORMAT(size.2), SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_STAGING,
        BindFlags: 0, CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32, MiscFlags: 0 };
    let mut st = None; e(unsafe { dev.CreateTexture2D(&d, None, Some(&mut st)) }, "staging do teste")?; let st = st.ok_or("staging")?;
    let b = D3D11_BOX { left: x0, top: y0, front: 0, right: x0 + S, bottom: y0 + S, back: 1 };
    unsafe { ctx.CopySubresourceRegion(&st, 0, 0, 0, 0, comp, 0, Some(&b)) };
    let mut m = D3D11_MAPPED_SUBRESOURCE::default(); e(unsafe { ctx.Map(&st, 0, D3D11_MAP_READ, 0, Some(&mut m)) }, "Map do teste")?;
    let mut bmp = Vec::with_capacity(54 + (S * S * 4) as usize);
    let n = S * S * 4; bmp.extend_from_slice(b"BM"); bmp.extend_from_slice(&(54 + n).to_le_bytes()); bmp.extend_from_slice(&[0; 4]); bmp.extend_from_slice(&54u32.to_le_bytes());
    bmp.extend_from_slice(&40u32.to_le_bytes()); bmp.extend_from_slice(&(S as i32).to_le_bytes()); bmp.extend_from_slice(&(-(S as i32)).to_le_bytes());
    bmp.extend_from_slice(&1u16.to_le_bytes()); bmp.extend_from_slice(&32u16.to_le_bytes()); bmp.extend_from_slice(&[0; 4]); bmp.extend_from_slice(&n.to_le_bytes()); bmp.extend_from_slice(&[0; 16]);
    for y in 0..S as usize { let row = unsafe { std::slice::from_raw_parts((m.pData as *const u8).add(y * m.RowPitch as usize), (S * 4) as usize) }; bmp.extend_from_slice(row); }
    unsafe { ctx.Unmap(&st, 0) };
    std::fs::write(path, bmp).map_err(|x| x.to_string())
}

fn upload(dev: &ID3D11Device, px: &[u8], w: u32, h: u32) -> R<ID3D11ShaderResourceView> {
    let d = D3D11_TEXTURE2D_DESC { Width: w, Height: h, MipLevels: 1, ArraySize: 1, Format: DXGI_FORMAT_B8G8R8A8_UNORM, SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_IMMUTABLE,
        BindFlags: D3D11_BIND_SHADER_RESOURCE.0 as u32, CPUAccessFlags: 0, MiscFlags: 0 };
    let init = D3D11_SUBRESOURCE_DATA { pSysMem: px.as_ptr() as _, SysMemPitch: w * 4, SysMemSlicePitch: 0 };
    let mut t = None; e(unsafe { dev.CreateTexture2D(&d, Some(&init), Some(&mut t)) }, "textura do cursor")?;
    let t = t.ok_or("textura do cursor")?;
    let sd = D3D11_SHADER_RESOURCE_VIEW_DESC { Format: DXGI_FORMAT_B8G8R8A8_UNORM, ViewDimension: D3D11_SRV_DIMENSION_TEXTURE2D,
        Anonymous: D3D11_SHADER_RESOURCE_VIEW_DESC_0 { Texture2D: D3D11_TEX2D_SRV { MostDetailedMip: 0, MipLevels: 1 } } };
    let mut v = None; e(unsafe { dev.CreateShaderResourceView(&t.cast::<ID3D11Resource>().map_err(|x| x.message())?, Some(&sd), Some(&mut v)) }, "vista do cursor")?;
    v.ok_or_else(|| "vista do cursor".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn monocromatico_vira_preto_branco_e_transparente() {
        // 8x1: AND e XOR (1 byte por linha). AND 0b0011_0011, XOR 0b0101_0101
        let d = [0b0011_0011u8, 0b0101_0101u8];
        let (px, w, h) = shape_to_bgra(1, 8, 2, 1, &d).unwrap();
        assert_eq!((w, h), (8, 1));
        let a = |x: usize| px[x * 4 + 3];
        let c = |x: usize| px[x * 4];
        // x0: AND0 XOR0 = preto; x1: AND0 XOR1 = branco; x2: AND1 XOR0 = transparente; x3: AND1 XOR1 = inverte (branco)
        assert_eq!((c(0), a(0)), (0, 255));
        assert_eq!((c(1), a(1)), (255, 255));
        assert_eq!(a(2), 0);
        assert_eq!((c(3), a(3)), (255, 255));
    }
    #[test]
    fn colorido_mantem_o_alfa_e_respeita_o_pitch() {
        // 2x2 com pitch de 12 bytes (4 de sobra por linha)
        let mut d = vec![0u8; 24];
        d[0..4].copy_from_slice(&[10, 20, 30, 128]); d[16..20].copy_from_slice(&[1, 2, 3, 255]);
        let (px, w, h) = shape_to_bgra(2, 2, 2, 12, &d).unwrap();
        assert_eq!((w, h), (2, 2));
        assert_eq!(&px[0..4], &[10, 20, 30, 128]);
        assert_eq!(&px[12..16], &[1, 2, 3, 255]);
    }
    #[test]
    fn colorido_com_mascara_e_formatos_invalidos() {
        let d = [5, 6, 7, 0, 0, 0, 0, 255, 9, 9, 9, 255];
        let (px, _, _) = shape_to_bgra(4, 3, 1, 12, &d).unwrap();
        assert_eq!(&px[0..4], &[5, 6, 7, 255]); // máscara 0: pinta a cor
        assert_eq!(px[7], 0); // XOR com preto: não muda a tela
        assert_eq!(&px[8..12], &[255, 255, 255, 255]); // XOR com cor: branco
        assert!(shape_to_bgra(3, 2, 2, 8, &[0; 16]).is_none());
        assert!(shape_to_bgra(2, 4, 4, 16, &[0; 8]).is_none()); // buffer curto
        assert!(shape_to_bgra(2, 0, 4, 16, &[]).is_none());
    }
}
