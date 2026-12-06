//! Furo no CGNAT do servidor (server/punch.js). A internet do servidor está atrás do CGNAT da operadora: as portas da
//! transmissão nativa (40001-40010) não recebem nada de fora. Quando a mídia do app já vai pelo furo, o programa vai junto:
//! 1. pergunta a um servidor STUN público, pelo MESMO socket do vídeo, com que IP e porta a internet o vê;
//! 2. avisa o app ({"t":"srflx","ip","port"}), que conta ao servidor (operação native_punch): o furo libera este endereço
//!    e manda os primeiros pacotes para cá (abre o CGNAT de lá);
//! 3. bate no furo com pedidos STUN até ele responder: a passagem abriu, e o vídeo (SRTP) segue por este socket.
//! Se não abrir (NAT daqui que troca de porta a cada destino, UDP bloqueado), devolve um erro que começa com "furo:" e o
//! app volta ao modo normal (Chromium), como antes.
use std::net::{Ipv4Addr, SocketAddr, ToSocketAddrs, UdpSocket};
use std::time::{Duration, Instant};

const MAGIC: u32 = 0x2112_a442;

fn new_id() -> [u8; 12] {
    use std::hash::{BuildHasher, Hasher};
    let mut id = [0u8; 12];
    for (i, c) in id.chunks_mut(8).enumerate() {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        h.write_usize(i);
        c.copy_from_slice(&h.finish().to_be_bytes()[..c.len()]);
    }
    id
}

fn request(id: &[u8; 12]) -> [u8; 20] {
    let mut b = [0u8; 20];
    b[0..2].copy_from_slice(&1u16.to_be_bytes());
    b[4..8].copy_from_slice(&MAGIC.to_be_bytes());
    b[8..20].copy_from_slice(id);
    b
}

/// XOR-MAPPED-ADDRESS (IPv4) de uma resposta de sucesso a este pedido
pub fn mapped(b: &[u8], id: &[u8; 12]) -> Option<(String, u16)> {
    if b.len() < 20 || u16::from_be_bytes([b[0], b[1]]) != 0x0101 || b[4..8] != MAGIC.to_be_bytes() || &b[8..20] != id { return None; }
    let mut o = 20;
    while o + 4 <= b.len() {
        let t = u16::from_be_bytes([b[o], b[o + 1]]);
        let l = u16::from_be_bytes([b[o + 2], b[o + 3]]) as usize;
        if t == 0x0020 && l >= 8 && o + 12 <= b.len() && b[o + 5] == 1 {
            let port = u16::from_be_bytes([b[o + 6], b[o + 7]]) ^ (MAGIC >> 16) as u16;
            let x = u32::from_be_bytes([b[o + 8], b[o + 9], b[o + 10], b[o + 11]]) ^ MAGIC;
            return Some((Ipv4Addr::from(x).to_string(), port));
        }
        o += 4 + l + (4 - l % 4) % 4;
    }
    None
}

/// manda o pedido a cada `every`, até `tries` vezes, e espera a resposta certa de `to`
fn ask(sock: &UdpSocket, to: SocketAddr, tries: u32, every: Duration) -> Option<(String, u16)> {
    let id = new_id();
    let q = request(&id);
    let mut buf = [0u8; 1500];
    for _ in 0..tries {
        let _ = sock.send_to(&q, to);
        let until = Instant::now() + every;
        while let Some(left) = until.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()) {
            let _ = sock.set_read_timeout(Some(left));
            match sock.recv_from(&mut buf) {
                Ok((n, from)) if from == to => { if let Some(m) = mapped(&buf[..n], &id) { return Some(m); } }
                Ok(_) => {}
                Err(_) => break,
            }
        }
    }
    None
}

fn v4(s: &str) -> Option<SocketAddr> { s.to_socket_addrs().ok().and_then(|mut a| a.find(|x| x.is_ipv4())) }

/// furo: endereço do furo (o IP e a porta públicos do servidor); stun: "host:porta". Devolve o socket já ligado ao furo.
pub fn open(furo: (&str, u16), stun: &[String], on_srflx: impl Fn(&str, u16)) -> Result<UdpSocket, String> {
    // tudo cabe nos 15 s que o app dá para o programa partir (desktop/native.js), junto com a captura e o codificador: no
    // pior caso, 2 servidores STUN mudos (2 x 0,8 s) + 40 x 200 ms batendo no furo = 9,6 s. Passando disso, sairia "não
    // respondeu" em vez do motivo do furo (QA, #66)
    open_with(furo, stun, on_srflx, 40) // o app ainda leva o endereço ao servidor, que libera
}

pub fn open_with(furo: (&str, u16), stun: &[String], on_srflx: impl Fn(&str, u16), tries: u32) -> Result<UdpSocket, String> {
    let sock = UdpSocket::bind("0.0.0.0:0").map_err(|e| format!("furo: UDP: {e}"))?;
    let me = stun.iter().take(2).filter_map(|s| v4(s)).find_map(|a| ask(&sock, a, 2, Duration::from_millis(400)));
    let (ip, port) = me.ok_or("furo: nenhum servidor STUN respondeu (UDP bloqueado neste PC ou rede?)")?;
    on_srflx(&ip, port);
    let to = v4(&format!("{}:{}", furo.0, furo.1)).ok_or("furo: endereço do servidor inválido")?;
    ask(&sock, to, tries, Duration::from_millis(200)).ok_or("furo: o servidor não abriu a passagem (o roteador deste PC troca de porta a cada destino?)")?;
    let _ = sock.set_read_timeout(None);
    sock.connect(to).map_err(|e| format!("furo: UDP: {e}"))?;
    Ok(sock)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    /// responde a pedidos STUN com o endereço de quem pediu (como um STUN público e como o furo); `gate` segura as respostas
    fn responder(gate: Arc<AtomicBool>) -> u16 {
        let s = UdpSocket::bind("127.0.0.1:0").unwrap();
        let port = s.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let mut b = [0u8; 1500];
            while let Ok((n, from)) = s.recv_from(&mut b) {
                if n < 20 || u16::from_be_bytes([b[0], b[1]]) != 1 || !gate.load(Ordering::Relaxed) { continue; }
                let mut r = vec![0u8; 32];
                r[0..2].copy_from_slice(&0x0101u16.to_be_bytes()); r[2..4].copy_from_slice(&12u16.to_be_bytes());
                r[4..20].copy_from_slice(&b[4..20]);
                r[20..22].copy_from_slice(&0x0020u16.to_be_bytes()); r[22..24].copy_from_slice(&8u16.to_be_bytes()); r[25] = 1;
                r[26..28].copy_from_slice(&(from.port() ^ (MAGIC >> 16) as u16).to_be_bytes());
                let SocketAddr::V4(a) = from else { continue };
                r[28..32].copy_from_slice(&(u32::from(*a.ip()) ^ MAGIC).to_be_bytes());
                let _ = s.send_to(&r, from);
            }
        });
        port
    }

    #[test]
    fn abre_quando_o_servidor_libera() {
        let stun = responder(Arc::new(AtomicBool::new(true)));
        let gate = Arc::new(AtomicBool::new(false)); // o furo só responde depois que o app avisou o servidor
        let furo = responder(gate.clone());
        let seen = std::sync::Mutex::new(None);
        let sock = open_with(("127.0.0.1", furo), &[format!("127.0.0.1:{stun}")], |ip, port| { *seen.lock().unwrap() = Some((ip.to_string(), port)); gate.store(true, Ordering::Relaxed); }, 10).unwrap();
        let (ip, port) = seen.lock().unwrap().clone().unwrap();
        assert_eq!(ip, "127.0.0.1");
        assert_eq!(port, sock.local_addr().unwrap().port()); // o endereço é o do próprio socket do vídeo
        assert_eq!(sock.peer_addr().unwrap().port(), furo);
    }

    #[test]
    fn erro_claro_quando_nao_abre() {
        let stun = responder(Arc::new(AtomicBool::new(true)));
        let furo = responder(Arc::new(AtomicBool::new(false)));
        let e = open_with(("127.0.0.1", furo), &[format!("127.0.0.1:{stun}")], |_, _| {}, 3).unwrap_err();
        assert!(e.starts_with("furo: o servidor"), "{e}");
        let mudo = responder(Arc::new(AtomicBool::new(false)));
        let e = open_with(("127.0.0.1", furo), &[format!("127.0.0.1:{mudo}")], |_, _| {}, 3).unwrap_err();
        assert!(e.starts_with("furo: nenhum servidor STUN"), "{e}");
    }

    #[test]
    fn le_o_endereco_so_da_resposta_certa() {
        let id = [7u8; 12];
        let mut r = vec![0u8; 32];
        r[0..2].copy_from_slice(&0x0101u16.to_be_bytes()); r[4..8].copy_from_slice(&MAGIC.to_be_bytes()); r[8..20].copy_from_slice(&id);
        r[20..22].copy_from_slice(&0x0020u16.to_be_bytes()); r[22..24].copy_from_slice(&8u16.to_be_bytes()); r[25] = 1;
        r[26..28].copy_from_slice(&(40000u16 ^ (MAGIC >> 16) as u16).to_be_bytes());
        r[28..32].copy_from_slice(&(u32::from(Ipv4Addr::new(45, 1, 2, 3)) ^ MAGIC).to_be_bytes());
        assert_eq!(mapped(&r, &id), Some(("45.1.2.3".into(), 40000)));
        assert_eq!(mapped(&r, &[8u8; 12]), None);
    }
}
