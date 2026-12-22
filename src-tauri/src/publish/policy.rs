//! Strict outbound URL/IP security policy (std-only, zero external URL crates).
//! Blocks SSRF, userinfo, non-HTTPS (unless allow_localhost + loopback), wildcards, and private IPs.
use crate::publish::PublishError;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedUrl {
    pub raw: String,
    pub scheme: String,
    pub host: String,
    pub port: u16,
    pub path_and_query: String,
}

pub fn is_loopback_host(host: &str) -> bool {
    let h = host.trim_matches(|c| c == '[' || c == ']').to_ascii_lowercase();
    if h == "localhost" {
        return true;
    }
    h.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

pub fn validate_allowed_hosts(hosts: &[String]) -> Result<Vec<String>, PublishError> {
    if hosts.is_empty() {
        return Err(PublishError::new("PolicyBlocked", "allowedHosts must contain at least one exact hostname"));
    }
    let mut out = Vec::with_capacity(hosts.len());
    for raw in hosts {
        let h = raw.trim().to_ascii_lowercase();
        if h.is_empty() || h.contains('*') || h.contains('/') || h.contains('@') || h.contains('\\') || h.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(PublishError::new("PolicyBlocked", format!("Invalid allowed host entry: {raw}")));
        }
        out.push(h);
    }
    Ok(out)
}

pub fn parse_and_validate_url(
    raw: &str,
    allowed_hosts: &[String],
    allow_localhost: bool,
) -> Result<ValidatedUrl, PublishError> {
    let s = raw.trim();
    if s.is_empty() || s.len() > 2048 {
        return Err(PublishError::new("PolicyBlocked", "URL is empty or exceeds 2048 characters"));
    }
    if s.contains('\\') || s.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(PublishError::new("PolicyBlocked", "URL contains invalid characters"));
    }
    let (scheme, rest) = s
        .split_once("://")
        .ok_or_else(|| PublishError::new("PolicyBlocked", "URL must include scheme://"))?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "https" && scheme != "http" {
        return Err(PublishError::new("PolicyBlocked", "Only https:// URLs are permitted (http:// only with allowLocalhost)"));
    }
    if rest.contains('#') {
        return Err(PublishError::new("PolicyBlocked", "URL fragments are not permitted"));
    }
    let (authority, path_and_query) = match rest.find(|c| c == '/' || c == '?') {
        Some(idx) => (&rest[..idx], {
            let tail = &rest[idx..];
            if tail.starts_with('?') {
                format!("/{tail}")
            } else {
                tail.to_string()
            }
        }),
        None => (rest, "/".to_string()),
    };
    if authority.is_empty() || authority.contains('@') {
        return Err(PublishError::new("PolicyBlocked", "URL userinfo (@) or empty host is forbidden"));
    }

    let (host, port) = if authority.starts_with('[') {
        let end = authority
            .find(']')
            .ok_or_else(|| PublishError::new("PolicyBlocked", "Unclosed IPv6 literal"))?;
        let ipv6_host = &authority[1..end];
        let after = &authority[end + 1..];
        let port = if after.is_empty() {
            if scheme == "https" { 443 } else { 80 }
        } else if let Some(pstr) = after.strip_prefix(':') {
            pstr.parse::<u16>()
                .map_err(|_| PublishError::new("PolicyBlocked", "Invalid port"))?
        } else {
            return Err(PublishError::new("PolicyBlocked", "Invalid IPv6 authority"));
        };
        (ipv6_host.to_ascii_lowercase(), port)
    } else if let Some((h, pstr)) = authority.rsplit_once(':') {
        let port = pstr
            .parse::<u16>()
            .map_err(|_| PublishError::new("PolicyBlocked", "Invalid port"))?;
        (h.to_ascii_lowercase(), port)
    } else {
        (
            authority.to_ascii_lowercase(),
            if scheme == "https" { 443 } else { 80 },
        )
    };

    if host.is_empty() || host.contains('*') || port == 0 {
        return Err(PublishError::new("PolicyBlocked", "Invalid URL host or port"));
    }

    if scheme == "http" && !(allow_localhost && is_loopback_host(&host)) {
        return Err(PublishError::new("PolicyBlocked", "Plain HTTP is blocked except for localhost when allowLocalhost is enabled"));
    }

    let allowed = validate_allowed_hosts(allowed_hosts)?;
    if !allowed.iter().any(|a| a == &host || a.trim_matches(|c| c == '[' || c == ']') == host) {
        return Err(PublishError::new("PolicyBlocked", format!("Host '{host}' is not in connector allowedHosts")));
    }

    Ok(ValidatedUrl {
        raw: s.to_string(),
        scheme,
        host,
        port,
        path_and_query,
    })
}

fn is_forbidden_v4(ip: Ipv4Addr, allow_localhost: bool) -> bool {
    let o = ip.octets();
    if ip.is_unspecified() || ip.is_broadcast() || ip.is_multicast() {
        return true;
    }
    if ip.is_loopback() {
        return !allow_localhost;
    }
    // RFC 1918 private networks
    if o[0] == 10 || (o[0] == 172 && (16..=31).contains(&o[1])) || (o[0] == 192 && o[1] == 168) {
        return true;
    }
    // Link-local / cloud metadata (169.254.0.0/16)
    if o[0] == 169 && o[1] == 254 {
        return true;
    }
    // CGNAT (100.64.0.0/10)
    if o[0] == 100 && (64..=127).contains(&o[1]) {
        return true;
    }
    // 0.0.0.0/8
    if o[0] == 0 {
        return true;
    }
    false
}

pub fn is_forbidden_ip(ip: IpAddr, allow_localhost: bool) -> bool {
    match ip {
        IpAddr::V4(v4) => is_forbidden_v4(v4, allow_localhost),
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_forbidden_v4(mapped, allow_localhost);
            }
            if v6.is_unspecified() || v6.is_multicast() {
                return true;
            }
            if v6.is_loopback() {
                return !allow_localhost;
            }
            let seg = v6.segments();
            // Link-local fe80::/10
            if (seg[0] & 0xffc0) == 0xfe80 {
                return true;
            }
            // Unique Local Address fc00::/7
            if (seg[0] & 0xfe00) == 0xfc00 {
                return true;
            }
            let _ = Ipv6Addr::LOCALHOST;
            false
        }
    }
}

pub fn resolve_and_pin(url: &ValidatedUrl, allow_localhost: bool) -> Result<Vec<SocketAddr>, PublishError> {
    if let Ok(ip) = url.host.parse::<IpAddr>() {
        if is_forbidden_ip(ip, allow_localhost) {
            return Err(PublishError::new("PolicyBlocked", format!("Target IP {ip} is blocked by security policy")));
        }
        return Ok(vec![SocketAddr::new(ip, url.port)]);
    }
    let addrs: Vec<SocketAddr> = (url.host.as_str(), url.port)
        .to_socket_addrs()
        .map_err(|e| PublishError::new("DnsFailed", format!("Could not resolve {}: {e}", url.host)))?
        .collect();
    if addrs.is_empty() {
        return Err(PublishError::new("DnsFailed", format!("No IP addresses resolved for {}", url.host)));
    }
    for addr in &addrs {
        if is_forbidden_ip(addr.ip(), allow_localhost) {
            return Err(PublishError::new(
                "PolicyBlocked",
                format!("Host {} resolved to blocked IP {}", url.host, addr.ip()),
            ));
        }
    }
    Ok(addrs)
}

pub fn validate_external_https_url(url: &str) -> Result<String, String> {
    let s = url.trim();
    if s.is_empty() || s.len() > 2048 {
        return Err("External URL must be 1–2048 characters".into());
    }
    if !s.starts_with("https://") && !s.starts_with("HTTPS://") {
        return Err("Only https:// external URLs may be opened".into());
    }
    if s.chars().any(|c| c.is_whitespace() || c.is_control() || matches!(c, '\\' | '"' | '\'' | '`' | ';' | '|' | '<' | '>')) {
        return Err("External URL contains unsafe characters".into());
    }
    let rest = &s[8..];
    let authority = rest.split('/').next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err("External URL authority is invalid".into());
    }
    Ok(s.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_ssrf_userinfo_wildcards_http_and_bad_ips() {
        assert!(parse_and_validate_url("https://api.x.com/2/tweets", &["api.x.com".into()], false).is_ok());
        assert!(parse_and_validate_url("http://api.x.com/2/tweets", &["api.x.com".into()], false).is_err());
        assert!(parse_and_validate_url("https://user:pass@api.x.com/2/tweets", &["api.x.com".into()], false).is_err());
        assert!(parse_and_validate_url("https://api.x.com/2/tweets", &["*.x.com".into()], false).is_err());
        assert!(parse_and_validate_url("https://evil.com/x", &["api.x.com".into()], false).is_err());
        assert!(parse_and_validate_url("http://127.0.0.1:2368/ghost", &["127.0.0.1".into()], false).is_err());
        assert!(parse_and_validate_url("http://127.0.0.1:2368/ghost", &["127.0.0.1".into()], true).is_ok());

        // IP blocking
        assert!(is_forbidden_ip("169.254.169.254".parse().unwrap(), true));
        assert!(is_forbidden_ip("10.0.0.1".parse().unwrap(), true));
        assert!(is_forbidden_ip("172.16.0.1".parse().unwrap(), true));
        assert!(is_forbidden_ip("192.168.1.1".parse().unwrap(), true));
        assert!(is_forbidden_ip("100.64.0.1".parse().unwrap(), true));
        assert!(is_forbidden_ip("::ffff:127.0.0.1".parse().unwrap(), false));
        assert!(is_forbidden_ip("::ffff:169.254.169.254".parse().unwrap(), true));
        assert!(is_forbidden_ip("fe80::1".parse().unwrap(), true));
        assert!(is_forbidden_ip("fc00::1".parse().unwrap(), true));
        assert!(is_forbidden_ip("127.0.0.1".parse().unwrap(), false));
        assert!(!is_forbidden_ip("127.0.0.1".parse().unwrap(), true));
        assert!(!is_forbidden_ip("93.184.216.34".parse().unwrap(), false));

        // External URL validator
        assert!(validate_external_https_url("https://x.com/user/status/123").is_ok());
        assert!(validate_external_https_url("http://x.com/user/status/123").is_err());
        assert!(validate_external_https_url("javascript:alert(1)").is_err());
        assert!(validate_external_https_url("https://evil.com/`id`").is_err());
    }
}
