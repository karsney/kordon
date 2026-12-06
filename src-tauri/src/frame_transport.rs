use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{IoSlice, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_HTTP_HEADER_BYTES: usize = 8192;
static TOKEN_COUNTER: AtomicU64 = AtomicU64::new(1);

struct TransportInner {
    port: u16,
    token: String,
    running: AtomicBool,
    ever_connected: AtomicBool,
    client: Mutex<Option<TcpStream>>,
}

/// Minimal local-loopback RFC 6455 binary WebSocket server for zero-IPC frame streaming.
pub struct FrameTransportServer {
    inner: Arc<TransportInner>,
    accept_thread: Mutex<Option<JoinHandle<()>>>,
}

impl FrameTransportServer {
    pub fn start() -> Result<Arc<Self>, String> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("Failed to bind 127.0.0.1:0: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("Failed to read local addr: {e}"))?
            .port();
        let token = generate_hex_token();

        let inner = Arc::new(TransportInner {
            port,
            token,
            running: AtomicBool::new(true),
            ever_connected: AtomicBool::new(false),
            client: Mutex::new(None),
        });

        let thread_inner = inner.clone();
        let handle = std::thread::Builder::new()
            .name("kordon-frame-ws".to_string())
            .spawn(move || accept_loop(listener, thread_inner))
            .map_err(|e| format!("Failed to spawn frame WS accept thread: {e}"))?;

        Ok(Arc::new(Self {
            inner,
            accept_thread: Mutex::new(Some(handle)),
        }))
    }

    pub fn port(&self) -> u16 {
        self.inner.port
    }

    pub fn token(&self) -> &str {
        &self.inner.token
    }

    /// Sends one binary RFC 6455 frame directly to the connected WebSocket client without cloning.
    pub fn send_binary_frame(&self, payload: &[u8]) -> Result<(), ()> {
        if !self.inner.running.load(Ordering::Acquire) {
            return Err(());
        }

        let mut header = [0u8; 10];
        let hdr_len = encode_binary_frame_header(payload.len(), &mut header);

        let mut guard = self.inner.client.lock().map_err(|_| ())?;
        let Some(stream) = guard.as_mut() else {
            return if self.inner.ever_connected.load(Ordering::Acquire) {
                Err(())
            } else {
                Ok(())
            };
        };

        if write_all_vectored(stream, &header[..hdr_len], payload).is_err() {
            if let Some(dead) = guard.take() {
                let _ = dead.shutdown(Shutdown::Both);
            }
            return Err(());
        }
        Ok(())
    }

    pub fn stop(&self) {
        let was_running = self.inner.running.swap(false, Ordering::SeqCst);
        if let Ok(mut guard) = self.inner.client.lock() {
            if let Some(stream) = guard.take() {
                let _ = stream.shutdown(Shutdown::Both);
            }
        }
        if was_running {
            let addr: SocketAddr = ([127, 0, 0, 1], self.inner.port).into();
            let _ = TcpStream::connect_timeout(&addr, Duration::from_millis(40));
        }
        if let Ok(mut guard) = self.accept_thread.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
    }
}

impl Drop for FrameTransportServer {
    fn drop(&mut self) {
        self.stop();
    }
}

fn accept_loop(listener: TcpListener, inner: Arc<TransportInner>) {
    while inner.running.load(Ordering::Acquire) {
        match listener.accept() {
            Ok((stream, _addr)) => {
                if !inner.running.load(Ordering::Acquire) {
                    let _ = stream.shutdown(Shutdown::Both);
                    break;
                }
                handle_handshake(stream, &inner);
            }
            Err(_) => {
                if !inner.running.load(Ordering::Acquire) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }
}

fn handle_handshake(mut stream: TcpStream, inner: &TransportInner) {
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let Some(req_text) = read_http_headers(&mut stream) else {
        let _ = stream.shutdown(Shutdown::Both);
        return;
    };

    let mut lines = req_text.split("\r\n");
    let Some(request_line) = lines.next() else {
        let _ = write_http_error(&mut stream, "400 Bad Request");
        return;
    };

    if !is_authorized_request_line(request_line, &inner.token) {
        let _ = write_http_error(&mut stream, "401 Unauthorized");
        return;
    }

    let mut ws_key: Option<&str> = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((name, val)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("sec-websocket-key") {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    ws_key = Some(trimmed);
                }
            }
        }
    }

    let Some(key) = ws_key else {
        let _ = write_http_error(&mut stream, "400 Bad Request");
        return;
    };

    let accept = compute_websocket_accept(key);
    let response = format!(
        "HTTP/1.1 101 Switching Protocols\r\n\
         Upgrade: websocket\r\n\
         Connection: Upgrade\r\n\
         Sec-WebSocket-Accept: {accept}\r\n\r\n"
    );

    if stream.write_all(response.as_bytes()).is_err() || stream.flush().is_err() {
        let _ = stream.shutdown(Shutdown::Both);
        return;
    }

    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(None);

    if let Ok(mut guard) = inner.client.lock() {
        if let Some(prev) = guard.replace(stream) {
            let _ = prev.shutdown(Shutdown::Both);
        }
        inner.ever_connected.store(true, Ordering::Release);
    }
}

fn read_http_headers(stream: &mut TcpStream) -> Option<String> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 512];
    loop {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            return None;
        }
        if buf.len() + n > MAX_HTTP_HEADER_BYTES {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") {
            return String::from_utf8(buf).ok();
        }
    }
}

fn write_http_error(stream: &mut TcpStream, status: &str) -> std::io::Result<()> {
    let msg = format!(
        "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    );
    let res = stream.write_all(msg.as_bytes());
    let _ = stream.shutdown(Shutdown::Both);
    res
}

fn is_authorized_request_line(line: &str, expected_token: &str) -> bool {
    let mut parts = line.split_ascii_whitespace();
    let Some(method) = parts.next() else {
        return false;
    };
    let Some(target) = parts.next() else {
        return false;
    };
    if method != "GET" {
        return false;
    }
    let Some((path, query)) = target.split_once('?') else {
        return false;
    };
    if path != "/" {
        return false;
    }
    query
        .split('&')
        .filter_map(|pair| pair.strip_prefix("token="))
        .any(|tok| constant_time_eq(tok.as_bytes(), expected_token.as_bytes()))
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn write_all_vectored(stream: &mut TcpStream, header: &[u8], payload: &[u8]) -> std::io::Result<()> {
    let mut h_off = 0usize;
    let mut p_off = 0usize;
    let mut partial_retries = 0u8;
    while h_off < header.len() || p_off < payload.len() {
        let res = if h_off < header.len() && p_off < payload.len() {
            stream.write_vectored(&[
                IoSlice::new(&header[h_off..]),
                IoSlice::new(&payload[p_off..]),
            ])
        } else if h_off < header.len() {
            stream.write(&header[h_off..])
        } else {
            stream.write(&payload[p_off..])
        };
        let written = match res {
            Ok(0) => {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::WriteZero,
                    "zero-byte write to WebSocket stream",
                ));
            }
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                if h_off == 0 && p_off == 0 {
                    // Nothing of this frame reached the wire; drop the stalled frame cleanly.
                    return Ok(());
                }
                if partial_retries < 2 {
                    partial_retries += 1;
                    continue;
                }
                return Err(e);
            }
            Err(e) => return Err(e),
        };
        let h_rem = header.len() - h_off;
        if written <= h_rem {
            h_off += written;
        } else {
            h_off = header.len();
            p_off += written - h_rem;
        }
    }
    Ok(())
}

pub(crate) fn encode_binary_frame_header(payload_len: usize, out: &mut [u8; 10]) -> usize {
    out[0] = 0x82;
    if payload_len <= 125 {
        out[1] = payload_len as u8;
        2
    } else if payload_len <= u16::MAX as usize {
        out[1] = 126;
        let len_bytes = (payload_len as u16).to_be_bytes();
        out[2..4].copy_from_slice(&len_bytes);
        4
    } else {
        out[1] = 127;
        let len_bytes = (payload_len as u64).to_be_bytes();
        out[2..10].copy_from_slice(&len_bytes);
        10
    }
}

fn generate_hex_token() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let seq = TOKEN_COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id() as u64;

    let mut h1 = RandomState::new().build_hasher();
    h1.write_u64(nanos);
    h1.write_u64(seq);
    h1.write_u64(pid);

    let mut h2 = RandomState::new().build_hasher();
    h2.write_u64(seq.wrapping_mul(0x9E37_79B9_7F4A_7C15));
    h2.write_u64(nanos ^ pid);

    format!("{:016x}{:016x}", h1.finish(), h2.finish())
}

pub(crate) fn compute_websocket_accept(client_key: &str) -> String {
    let mut input = Vec::with_capacity(client_key.len() + WS_GUID.len());
    input.extend_from_slice(client_key.trim().as_bytes());
    input.extend_from_slice(WS_GUID.as_bytes());
    let digest = sha1(&input);
    base64_encode(&digest)
}

fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [
        0x6745_2301,
        0xEFCD_AB89,
        0x98BA_DCFE,
        0x1032_5476,
        0xC3D2_E1F0,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while padded.len() % 64 != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            let b = i * 4;
            w[i] = u32::from_be_bytes([chunk[b], chunk[b + 1], chunk[b + 2], chunk[b + 3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let [mut a, mut b, mut c, mut d, mut e] = h;
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A82_7999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDCu32),
                _ => (b ^ c ^ d, 0xCA62_C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }

    let mut out = [0u8; 20];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3F) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpStream;

    #[test]
    fn rfc6455_accept_vector_matches() {
        assert_eq!(
            compute_websocket_accept("dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
        );
    }

    #[test]
    fn binary_frame_headers_encode_2_4_10_bytes() {
        let mut buf = [0u8; 10];

        assert_eq!(encode_binary_frame_header(0, &mut buf), 2);
        assert_eq!(&buf[..2], &[0x82, 0]);

        assert_eq!(encode_binary_frame_header(125, &mut buf), 2);
        assert_eq!(&buf[..2], &[0x82, 125]);

        assert_eq!(encode_binary_frame_header(126, &mut buf), 4);
        assert_eq!(&buf[..4], &[0x82, 126, 0, 126]);

        assert_eq!(encode_binary_frame_header(65535, &mut buf), 4);
        assert_eq!(&buf[..4], &[0x82, 126, 0xFF, 0xFF]);

        assert_eq!(encode_binary_frame_header(65536, &mut buf), 10);
        assert_eq!(
            &buf[..10],
            &[0x82, 127, 0, 0, 0, 0, 0, 1, 0, 0]
        );
    }

    #[test]
    fn rejects_unauthorized_and_streams_binary_frame_on_loopback() {
        let server = FrameTransportServer::start().expect("server start");
        assert_eq!(server.token().len(), 32);

        // Unauthorized token must receive HTTP 401
        let mut bad = TcpStream::connect(("127.0.0.1", server.port())).expect("connect bad");
        bad.write_all(
            b"GET /?token=wrong HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
        )
        .unwrap();
        let mut resp = String::new();
        bad.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 401"), "unexpected: {resp}");

        // Valid upgrade + frame delivery
        let mut ok = TcpStream::connect(("127.0.0.1", server.port())).expect("connect ok");
        let req = format!(
            "GET /?token={} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
            server.token()
        );
        ok.write_all(req.as_bytes()).unwrap();
        let mut hdr_buf = [0u8; 512];
        let mut read_len = 0;
        while read_len < hdr_buf.len() {
            let n = ok.read(&mut hdr_buf[read_len..]).unwrap();
            assert!(n > 0);
            read_len += n;
            if hdr_buf[..read_len].windows(4).any(|w| w == b"\r\n\r\n") {
                break;
            }
        }
        let hdr = std::str::from_utf8(&hdr_buf[..read_len]).unwrap();
        assert!(hdr.contains("101 Switching Protocols"), "hdr: {hdr}");
        assert!(hdr.contains("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo="));

        // Wait briefly for server to install client stream, then send binary frame
        std::thread::sleep(Duration::from_millis(20));
        let payload = b"hello-kordon";
        server.send_binary_frame(payload).expect("send frame");
        let mut frame = vec![0u8; 2 + payload.len()];
        ok.read_exact(&mut frame).unwrap();
        assert_eq!(frame[0], 0x82);
        assert_eq!(frame[1], payload.len() as u8);
        assert_eq!(&frame[2..], payload);

        server.stop();
    }
}
