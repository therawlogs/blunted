//! HTTP transport trait, deterministic MockTransport, and feature-gated hardened CurlTransport.
//! CurlTransport enforces: clean env + `-q` + `noproxy = "*"`, `Expect:` suppression + 1xx/HTTP2
//! parsing, IP-literal resolve omission / single-IP DNS pinning, control-char & NUL rejection,
//! `Key;` empty headers, `globoff`, 9 MiB config cap, concurrent pipe I/O, and 2 MiB body cap.
use crate::publish::PublishError;
use std::collections::BTreeMap;
#[cfg(test)]
use std::collections::VecDeque;
use std::net::SocketAddr;
#[cfg(test)]
use std::sync::Mutex;

#[derive(Debug, Clone)]
pub struct HttpRequest {
    pub method: String,
    pub url: String,
    pub headers: BTreeMap<String, String>,
    pub body: Option<String>,
}

#[derive(Debug, Clone)]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
}

pub trait HttpTransport: Send + Sync {
    fn send(&self, req: &HttpRequest, pinned_addrs: &[SocketAddr]) -> Result<HttpResponse, PublishError>;
}

#[cfg(test)]
#[derive(Default)]
pub struct MockTransport {
    responses: Mutex<VecDeque<Result<HttpResponse, PublishError>>>,
    recorded: Mutex<Vec<HttpRequest>>,
}

#[cfg(test)]
impl MockTransport {
    pub fn new(responses: Vec<Result<HttpResponse, PublishError>>) -> Self {
        Self { responses: Mutex::new(responses.into()), recorded: Mutex::new(Vec::new()) }
    }
    pub fn recorded(&self) -> Vec<HttpRequest> {
        self.recorded.lock().unwrap().clone()
    }
}

#[cfg(test)]
impl HttpTransport for MockTransport {
    fn send(&self, req: &HttpRequest, _pinned_addrs: &[SocketAddr]) -> Result<HttpResponse, PublishError> {
        self.recorded.lock().unwrap().push(req.clone());
        self.responses
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or_else(|| Err(PublishError::new("MockExhausted", "No mock response queued")))
    }
}

#[cfg(feature = "native-publish")]
mod curl {
    use super::{HttpRequest, HttpResponse, HttpTransport};
    use crate::publish::PublishError;
    use std::io::{Read, Write};
    use std::net::{IpAddr, SocketAddr};
    use std::path::PathBuf;
    use std::process::{Command, Stdio};

    const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
    const MAX_HEADER_BYTES: usize = 64 * 1024;
    const MAX_STDOUT_BYTES: usize = MAX_RESPONSE_BYTES + MAX_HEADER_BYTES;
    const MAX_STDERR_BYTES: usize = 64 * 1024;
    const MAX_CONFIG_BYTES: usize = 9 * 1024 * 1024;

    pub struct CurlTransport;

    fn curl_executable() -> Result<PathBuf, PublishError> {
        #[cfg(windows)]
        {
            let root = std::env::var_os("SYSTEMROOT")
                .ok_or_else(|| PublishError::new("Internal", "SYSTEMROOT is not set"))?;
            Ok(PathBuf::from(root).join("System32").join("curl.exe"))
        }
        #[cfg(not(windows))]
        Ok(PathBuf::from("/usr/bin/curl"))
    }

    fn quote_curl(s: &str) -> String {
        let mut out = String::with_capacity(s.len() + 2);
        out.push('"');
        for ch in s.chars() {
            match ch {
                '\\' => out.push_str("\\\\"),
                '"' => out.push_str("\\\""),
                '\r' => out.push_str("\\r"),
                '\n' => out.push_str("\\n"),
                '\t' => out.push_str("\\t"),
                _ => out.push(ch),
            }
        }
        out.push('"');
        out
    }

    fn parse_host_port(url: &str) -> Option<(String, u16)> {
        let (scheme, rest) = url.split_once("://")?;
        let default_port = if scheme.eq_ignore_ascii_case("https") { 443 } else { 80 };
        let authority = rest.split(['/', '?', '#']).next()?;
        let authority = authority.rsplit_once('@').map_or(authority, |(_, a)| a);
        if let Some(after_open) = authority.strip_prefix('[') {
            let (host, tail) = after_open.split_once(']')?;
            let port = tail.strip_prefix(':').map_or(Some(default_port), |p| p.parse().ok())?;
            Some((host.to_string(), port))
        } else if let Some((host, p)) = authority.rsplit_once(':') {
            Some((host.to_string(), p.parse().ok()?))
        } else {
            Some((authority.to_string(), default_port))
        }
    }

    fn build_config(req: &HttpRequest, pinned_addrs: &[SocketAddr]) -> Result<String, PublishError> {
        if req.url.chars().any(|c| c.is_control()) {
            return Err(PublishError::new("PolicyBlocked", "URL contains control characters"));
        }
        if req.method.is_empty() || req.method.chars().any(|c| c.is_control() || c.is_whitespace()) {
            return Err(PublishError::new("InvalidConfig", "Unsupported HTTP method"));
        }
        let mut cfg = String::with_capacity(512 + req.body.as_ref().map_or(0, String::len));
        cfg.push_str(
            "globoff\nproto = \"=https,http\"\nnoproxy = \"*\"\nconnect-timeout = 10\n\
             max-time = 30\nmax-redirs = 0\nsilent\nshow-error\ninclude\nsuppress-connect-headers\n",
        );
        cfg.push_str(&format!("request = {}\nurl = {}\n", quote_curl(&req.method), quote_curl(&req.url)));

        // Omit `resolve` for IP literals (curl rejects `[::1]:port:[::1]` with exit 49).
        if let Some((host, port)) = parse_host_port(&req.url) {
            if !host.is_empty() && host.parse::<IpAddr>().is_err() {
                if let Some(addr) = pinned_addrs.first() {
                    let ip_str = match addr.ip() {
                        IpAddr::V4(v4) => v4.to_string(),
                        IpAddr::V6(v6) => format!("[{v6}]"),
                    };
                    cfg.push_str(&format!("resolve = {}\n", quote_curl(&format!("{host}:{port}:{ip_str}"))));
                }
            }
        }

        // Suppress Expect: 100-continue stalls and prefix blocks on large POST bodies.
        cfg.push_str("header = \"Expect:\"\n");
        for (k, v) in &req.headers {
            if k.is_empty() || k.contains(':') || k.chars().any(|c| c.is_control() || c.is_whitespace()) {
                return Err(PublishError::new("InvalidConfig", "Invalid HTTP header name"));
            }
            if v.chars().any(|c| c.is_control()) {
                return Err(PublishError::new("InvalidConfig", "HTTP header value contains control characters"));
            }
            if k.eq_ignore_ascii_case("expect") {
                continue;
            }
            // curl treats `"Key: "` as header deletion; `"Key;"` sends an empty header.
            let line = if v.is_empty() { format!("{k};") } else { format!("{k}: {v}") };
            cfg.push_str(&format!("header = {}\n", quote_curl(&line)));
        }

        if let Some(ref body) = req.body {
            if body.as_bytes().contains(&0) {
                return Err(PublishError::new("InvalidConfig", "Request body contains raw NUL byte"));
            }
            cfg.push_str(&format!("data-raw = {}\n", quote_curl(body)));
        }
        if cfg.len() > MAX_CONFIG_BYTES {
            return Err(PublishError::new("PayloadTooLarge", "HTTP request exceeded 9 MiB safety limit"));
        }
        Ok(cfg)
    }

    fn read_capped<R: Read>(mut reader: R, cap: usize) -> Result<(Vec<u8>, bool), String> {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        loop {
            let want = chunk.len().min(cap.saturating_add(1).saturating_sub(buf.len()));
            if want == 0 {
                return Ok((buf, true));
            }
            let n = reader.read(&mut chunk[..want]).map_err(|e| e.to_string())?;
            if n == 0 {
                return Ok((buf, false));
            }
            if buf.len().saturating_add(n) > cap {
                buf.extend_from_slice(&chunk[..cap.saturating_sub(buf.len())]);
                return Ok((buf, true));
            }
            buf.extend_from_slice(&chunk[..n]);
        }
    }

    fn find_header_end(buf: &[u8]) -> Option<(usize, usize)> {
        let crlf = buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| (i, 4));
        let lf = buf.windows(2).position(|w| w == b"\n\n").map(|i| (i, 2));
        match (crlf, lf) {
            (Some(a), Some(b)) => Some(if a.0 <= b.0 { a } else { b }),
            (a, b) => a.or(b),
        }
    }

    fn parse_response(raw: &[u8]) -> Result<HttpResponse, PublishError> {
        let mut rest = raw;
        loop {
            let Some((pos, delim_len)) = find_header_end(rest) else {
                return Err(PublishError::new("NetworkError", "Malformed HTTP response headers"));
            };
            let first_line = rest[..pos].split(|&b| b == b'\n').next().unwrap_or_default();
            let line_str = std::str::from_utf8(first_line)
                .map_err(|_| PublishError::new("NetworkError", "Invalid HTTP status line"))?
                .trim_end_matches('\r');
            let mut parts = line_str.split_whitespace();
            let Some(proto) = parts.next() else {
                return Err(PublishError::new("NetworkError", "Missing HTTP protocol token"));
            };
            if !proto.starts_with("HTTP/") {
                return Err(PublishError::new("NetworkError", "Unexpected non-HTTP response prefix"));
            }
            let status: u16 = parts
                .next()
                .and_then(|s| s.parse().ok())
                .ok_or_else(|| PublishError::new("NetworkError", "Invalid HTTP status code"))?;
            rest = &rest[pos + delim_len..];
            if (100..200).contains(&status) {
                continue;
            }
            if rest.len() > MAX_RESPONSE_BYTES {
                return Err(PublishError::new("ResponseTooLarge", "Remote response exceeded 2 MiB safety limit"));
            }
            return Ok(HttpResponse { status, body: String::from_utf8_lossy(rest).into_owned() });
        }
    }

    impl HttpTransport for CurlTransport {
        fn send(&self, req: &HttpRequest, pinned_addrs: &[SocketAddr]) -> Result<HttpResponse, PublishError> {
            let config = build_config(req, pinned_addrs)?;
            let mut cmd = Command::new(curl_executable()?);
            cmd.args(["-q", "--config", "-"])
                .env_clear()
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
                for var in ["SYSTEMROOT", "WINDIR"] {
                    if let Some(val) = std::env::var_os(var) {
                        cmd.env(var, val);
                    }
                }
            }
            let mut child = cmd
                .spawn()
                .map_err(|e| PublishError::new("NetworkError", format!("Failed to run curl: {e}")))?;
            let mut stdin = child.stdin.take().ok_or_else(|| PublishError::new("Internal", "curl stdin unavailable"))?;
            let stdout = child.stdout.take().ok_or_else(|| PublishError::new("Internal", "curl stdout unavailable"))?;
            let stderr = child.stderr.take().ok_or_else(|| PublishError::new("Internal", "curl stderr unavailable"))?;

            let (stdout_res, stderr_res) = std::thread::scope(|s| {
                let writer = s.spawn(move || {
                    let _ = stdin.write_all(config.as_bytes());
                });
                let out_reader = s.spawn(move || read_capped(stdout, MAX_STDOUT_BYTES));
                let err_reader = s.spawn(move || read_capped(stderr, MAX_STDERR_BYTES));
                let _ = writer.join();
                (
                    out_reader.join().unwrap_or_else(|_| Err("stdout reader panicked".into())),
                    err_reader.join().unwrap_or_else(|_| Err("stderr reader panicked".into())),
                )
            });

            let (raw_stdout, stdout_truncated) =
                stdout_res.map_err(|e| PublishError::new("NetworkError", format!("Error reading response: {e}")))?;
            if stdout_truncated {
                let _ = child.kill();
                let _ = child.wait();
                return Err(PublishError::new("ResponseTooLarge", "Remote response exceeded 2 MiB safety limit"));
            }

            let status = child
                .wait()
                .map_err(|e| PublishError::new("NetworkError", format!("Failed waiting for curl: {e}")))?;
            if !status.success() {
                if status.code() == Some(28) {
                    return Err(PublishError::new("Timeout", "Remote request timed out"));
                }
                let (err_bytes, _) = stderr_res.unwrap_or_default();
                let msg = String::from_utf8_lossy(&err_bytes).trim().to_string();
                return Err(PublishError::new(
                    "NetworkError",
                    if msg.is_empty() { format!("Request failed (curl exit {:?})", status.code()) } else { format!("Request failed: {msg}") },
                ));
            }
            parse_response(&raw_stdout)
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::collections::BTreeMap;
        use std::io::{BufRead, BufReader};
        use std::net::{Ipv4Addr, Ipv6Addr, TcpListener};
        use std::sync::Mutex;

        static ENV_LOCK: Mutex<()> = Mutex::new(());

        fn read_http_request(mut stream: &std::net::TcpStream) -> (String, String, Vec<u8>) {
            let mut reader = BufReader::new(&mut stream);
            let mut req_line = String::new();
            reader.read_line(&mut req_line).unwrap();
            let mut headers = String::new();
            let mut content_len = 0usize;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" || line == "\n" {
                    break;
                }
                if let Some(v) = line.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case("content-length")).map(|(_, v)| v.trim()) {
                    content_len = v.parse().unwrap_or(0);
                }
                headers.push_str(&line);
            }
            let mut body = vec![0u8; content_len];
            if content_len > 0 {
                let _ = reader.read_exact(&mut body);
            }
            (req_line.trim_end().to_string(), headers, body)
        }

        #[test]
        fn rejects_control_chars_and_raw_nul_before_spawning_curl() {
            let tx = CurlTransport;
            let mut bad_hdr = BTreeMap::new();
            bad_hdr.insert("X-Test".into(), "ok\x0bctrl".into());
            for req in [
                HttpRequest { method: "GET".into(), url: "http://127.0.0.1:9/\r\n".into(), headers: Default::default(), body: None },
                HttpRequest { method: "GET".into(), url: "http://127.0.0.1:9/".into(), headers: bad_hdr, body: None },
                HttpRequest { method: "POST".into(), url: "http://127.0.0.1:9/".into(), headers: Default::default(), body: Some("a\0b".into()) },
            ] {
                assert!(tx.send(&req, &[]).is_err());
            }
        }

        #[test]
        fn loopback_globoff_empty_header_proxy_and_curlrc_isolation() {
            let _guard = ENV_LOCK.lock().unwrap();
            let tmp_home = crate::storage::temp_test_dir("curlrc-iso");
            std::fs::write(tmp_home.join(".curlrc"), "location\nverbose\nheader = \"X-Poison: yes\"\n").unwrap();
            let (prev_proxy, prev_home) = (std::env::var_os("HTTP_PROXY"), std::env::var_os("HOME"));
            std::env::set_var("HTTP_PROXY", "http://127.0.0.1:1");
            std::env::set_var("HOME", &tmp_home);

            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            let addr = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut s, _) = listener.accept().unwrap();
                let (req_line, headers, _) = read_http_request(&s);
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
                (req_line, headers)
            });

            let mut headers = BTreeMap::new();
            headers.insert("X-Empty".into(), String::new());
            let req = HttpRequest {
                method: "GET".into(),
                url: format!("http://127.0.0.1:{}/items?filter=tag:[news,tech]&env={{prod,stage}}", addr.port()),
                headers,
                body: None,
            };
            let res = CurlTransport.send(&req, &[addr]);
            match prev_proxy { Some(v) => std::env::set_var("HTTP_PROXY", v), None => std::env::remove_var("HTTP_PROXY") }
            match prev_home { Some(v) => std::env::set_var("HOME", v), None => std::env::remove_var("HOME") }
            let _ = std::fs::remove_dir_all(&tmp_home);

            let resp = res.unwrap();
            assert_eq!((resp.status, resp.body.as_str()), (200, "ok"));
            let (req_line, recv_headers) = server.join().unwrap();
            assert_eq!(req_line, "GET /items?filter=tag:[news,tech]&env={prod,stage} HTTP/1.1");
            let lower = recv_headers.to_ascii_lowercase();
            assert!(lower.contains("x-empty:") && !lower.contains("x-poison"));
        }

        #[test]
        fn loopback_large_post_no_100_continue_and_exact_2mib_response() {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            let addr = listener.local_addr().unwrap();
            let post_size = 1_250_000;
            let server_body = "x".repeat(MAX_RESPONSE_BYTES);
            let server = std::thread::spawn(move || {
                let (mut s, _) = listener.accept().unwrap();
                let (_, headers, body) = read_http_request(&s);
                let head = format!("HTTP/1.1 200 OK\r\nX-Pad: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", "h".repeat(128), server_body.len());
                let _ = s.write_all(head.as_bytes());
                let _ = s.write_all(server_body.as_bytes());
                (headers, body.len())
            });
            let req = HttpRequest { method: "POST".into(), url: format!("http://127.0.0.1:{}/upload", addr.port()), headers: Default::default(), body: Some("p".repeat(post_size)) };
            let resp = CurlTransport.send(&req, &[addr]).unwrap();
            let (recv_headers, recv_len) = server.join().unwrap();
            assert!(!recv_headers.to_ascii_lowercase().contains("expect: 100-continue"));
            assert_eq!((recv_len, resp.status, resp.body.len()), (post_size, 200, MAX_RESPONSE_BYTES));
        }

        #[test]
        fn loopback_over_2mib_maps_to_response_too_large() {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            let addr = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut s, _) = listener.accept().unwrap();
                let _ = read_http_request(&s);
                let total = MAX_RESPONSE_BYTES + 128 * 1024;
                let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {total}\r\nConnection: close\r\n\r\n").as_bytes());
                let chunk = vec![b'z'; 65536];
                let mut sent = 0;
                while sent < total && s.write_all(&chunk[..chunk.len().min(total - sent)]).is_ok() {
                    sent += chunk.len().min(total - sent);
                }
            });
            let req = HttpRequest { method: "GET".into(), url: format!("http://127.0.0.1:{}/big", addr.port()), headers: Default::default(), body: None };
            let err = CurlTransport.send(&req, &[addr]).unwrap_err();
            let _ = server.join();
            assert_eq!(err.code, "ResponseTooLarge");
        }

        #[test]
        fn loopback_ipv6_literal_omits_resolve_and_succeeds() {
            let Ok(listener) = TcpListener::bind((Ipv6Addr::LOCALHOST, 0)) else { return };
            let addr = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut s, _) = listener.accept().unwrap();
                let _ = read_http_request(&s);
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nipv6");
            });
            let req = HttpRequest { method: "GET".into(), url: format!("http://[::1]:{}/ping", addr.port()), headers: Default::default(), body: None };
            let resp = CurlTransport.send(&req, &[addr]).unwrap();
            server.join().unwrap();
            assert_eq!((resp.status, resp.body.as_str()), (200, "ipv6"));
        }

        #[test]
        fn parse_response_skips_1xx_and_accepts_reasonless_http2() {
            let resp = parse_response(b"HTTP/1.1 100 Continue\r\n\r\nHTTP/2 200\ncontent-type: application/json\n\n{\"ok\":true}").unwrap();
            assert_eq!((resp.status, resp.body.as_str()), (200, "{\"ok\":true}"));
        }
    }
}

#[cfg(feature = "native-publish")]
pub use curl::CurlTransport;
