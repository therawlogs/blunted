//! Minimal zero-crate native clipboard writer for UTF-8 plain text and HTML.
//! - macOS: NSPasteboard via typed non-variadic Objective-C runtime calls (UTF-8 <meta> HTML wrapper).
//! - Windows: Win32 OpenClipboard retry loop, CF_UNICODETEXT, and 5-line UTF-8-byte-offset CF_HTML.
//! - Linux/other: spawns wl-copy or xclip if installed; otherwise returns Err (JS falls back to Web API).

pub fn write_text(text: &str) -> Result<(), String> {
    platform::write_text(text)
}

pub fn write_html(html: &str, alt_text: Option<&str>) -> Result<(), String> {
    platform::write_html(html, alt_text)
}

#[cfg(any(target_os = "windows", test))]
pub(crate) fn format_cf_html(html: &str) -> Vec<u8> {
    const PREFIX: &str = "<html><body><!--StartFragment-->";
    const SUFFIX: &str = "<!--EndFragment--></body></html>";
    // Fixed-width 5-line header with 10-digit zero-padded UTF-8 byte offsets.
    let header_len = "Version:0.9\r\nStartHTML:0000000000\r\nEndHTML:0000000000\r\nStartFragment:0000000000\r\nEndFragment:0000000000\r\n".len();
    let start_html = header_len;
    let start_frag = start_html + PREFIX.len();
    let end_frag = start_frag + html.len();
    let end_html = end_frag + SUFFIX.len();
    let mut out = String::with_capacity(end_html + 1);
    out.push_str(&format!(
        "Version:0.9\r\nStartHTML:{start_html:010}\r\nEndHTML:{end_html:010}\r\nStartFragment:{start_frag:010}\r\nEndFragment:{end_frag:010}\r\n{PREFIX}{html}{SUFFIX}\0"
    ));
    out.into_bytes()
}

#[cfg(target_os = "macos")]
mod platform {
    use std::ffi::{c_char, c_void};

    type Id = *mut c_void;
    type Sel = *mut c_void;
    const NS_UTF8_STRING_ENCODING: usize = 4;

    #[link(name = "objc")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> Id;
        fn sel_registerName(name: *const c_char) -> Sel;
        fn objc_msgSend();
        fn objc_autoreleasePoolPush() -> *mut c_void;
        fn objc_autoreleasePoolPop(pool: *mut c_void);
    }

    struct AutoreleasePool(*mut c_void);
    impl AutoreleasePool {
        fn new() -> Self {
            unsafe { Self(objc_autoreleasePoolPush()) }
        }
    }
    impl Drop for AutoreleasePool {
        fn drop(&mut self) {
            unsafe { objc_autoreleasePoolPop(self.0) }
        }
    }

    unsafe fn msg0(obj: Id, sel: Sel) -> Id {
        let f: unsafe extern "C" fn(Id, Sel) -> Id = std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel)
    }

    unsafe fn msg_void0(obj: Id, sel: Sel) {
        let f: unsafe extern "C" fn(Id, Sel) = std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel);
    }

    unsafe fn msg_set_string(obj: Id, sel: Sel, s: Id, kind: Id) -> bool {
        let f: unsafe extern "C" fn(Id, Sel, Id, Id) -> bool = std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel, s, kind)
    }

    unsafe fn ns_string(s: &str) -> Id {
        let cls = objc_getClass(c"NSString".as_ptr());
        let alloc = msg0(cls, sel_registerName(c"alloc".as_ptr()));
        let init: unsafe extern "C" fn(Id, Sel, *const u8, usize, usize) -> Id =
            std::mem::transmute(objc_msgSend as *const ());
        init(
            alloc,
            sel_registerName(c"initWithBytes:length:encoding:".as_ptr()),
            s.as_ptr(),
            s.len(),
            NS_UTF8_STRING_ENCODING,
        )
    }

    unsafe fn set_pasteboard(entries: &[(&str, String)]) -> Result<(), String> {
        let _pool = AutoreleasePool::new();
        let pb_cls = objc_getClass(c"NSPasteboard".as_ptr());
        let pb = msg0(pb_cls, sel_registerName(c"generalPasteboard".as_ptr()));
        if pb.is_null() {
            return Err("Could not access macOS pasteboard.".into());
        }
        msg_void0(pb, sel_registerName(c"clearContents".as_ptr()));
        let set_sel = sel_registerName(c"setString:forType:".as_ptr());
        let rel_sel = sel_registerName(c"release".as_ptr());
        for (uti, value) in entries {
            let ns_val = ns_string(value);
            let ns_uti = ns_string(uti);
            let ok = msg_set_string(pb, set_sel, ns_val, ns_uti);
            msg_void0(ns_uti, rel_sel);
            msg_void0(ns_val, rel_sel);
            if !ok {
                return Err(format!("Pasteboard write failed for {uti}."));
            }
        }
        Ok(())
    }

    pub fn write_text(text: &str) -> Result<(), String> {
        unsafe { set_pasteboard(&[("public.utf8-plain-text", text.to_string())]) }
    }

    pub fn write_html(html: &str, alt_text: Option<&str>) -> Result<(), String> {
        let wrapped = format!(
            "<html><head><meta http-equiv=\"content-type\" content=\"text/html; charset=utf-8\"></head><body>{html}</body></html>"
        );
        let mut entries = vec![("public.html", wrapped)];
        if let Some(t) = alt_text {
            entries.push(("public.utf8-plain-text", t.to_string()));
        }
        unsafe { set_pasteboard(&entries) }
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use super::format_cf_html;
    use std::ffi::c_void;
    use std::ptr;
    use std::thread;
    use std::time::Duration;

    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(hwnd: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(format: u32, mem: *mut c_void) -> *mut c_void;
        fn RegisterClipboardFormatW(name: *const u16) -> u32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> *mut c_void;
        fn GlobalLock(mem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(mem: *mut c_void) -> i32;
        fn GlobalFree(mem: *mut c_void) -> *mut c_void;
    }

    struct ClipboardGuard;
    impl ClipboardGuard {
        fn open() -> Result<Self, String> {
            for attempt in 0..10 {
                if unsafe { OpenClipboard(ptr::null_mut()) } != 0 {
                    return Ok(Self);
                }
                if attempt < 9 {
                    thread::sleep(Duration::from_millis(8));
                }
            }
            Err("Could not open Windows clipboard.".into())
        }
    }
    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            unsafe {
                CloseClipboard();
            }
        }
    }

    unsafe fn set_bytes(format: u32, bytes: &[u8]) -> Result<(), String> {
        let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
        if hmem.is_null() {
            return Err("Clipboard memory allocation failed.".into());
        }
        let dst = GlobalLock(hmem);
        if dst.is_null() {
            GlobalFree(hmem);
            return Err("Clipboard memory lock failed.".into());
        }
        ptr::copy_nonoverlapping(bytes.as_ptr(), dst as *mut u8, bytes.len());
        GlobalUnlock(hmem);
        if SetClipboardData(format, hmem).is_null() {
            GlobalFree(hmem);
            return Err("SetClipboardData failed.".into());
        }
        Ok(())
    }

    fn utf16_nul(s: &str) -> Vec<u8> {
        let mut out = Vec::with_capacity((s.len() + 1) * 2);
        for unit in s.encode_utf16().chain(std::iter::once(0)) {
            out.extend_from_slice(&unit.to_le_bytes());
        }
        out
    }

    pub fn write_text(text: &str) -> Result<(), String> {
        let _guard = ClipboardGuard::open()?;
        unsafe {
            if EmptyClipboard() == 0 {
                return Err("EmptyClipboard failed.".into());
            }
            set_bytes(CF_UNICODETEXT, &utf16_nul(text))
        }
    }

    pub fn write_html(html: &str, alt_text: Option<&str>) -> Result<(), String> {
        let _guard = ClipboardGuard::open()?;
        unsafe {
            if EmptyClipboard() == 0 {
                return Err("EmptyClipboard failed.".into());
            }
            let fmt_name: Vec<u16> = "HTML Format\0".encode_utf16().collect();
            let cf_html = RegisterClipboardFormatW(fmt_name.as_ptr());
            if cf_html == 0 {
                return Err("RegisterClipboardFormatW(HTML Format) failed.".into());
            }
            set_bytes(cf_html, &format_cf_html(html))?;
            if let Some(t) = alt_text {
                set_bytes(CF_UNICODETEXT, &utf16_nul(t))?;
            }
            Ok(())
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod platform {
    use std::io::Write;
    use std::process::{Command, Stdio};

    fn pipe(bin: &str, args: &[&str], data: &str) -> Result<(), String> {
        let mut child = Command::new(bin)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("{bin} unavailable: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
        }
        let status = child.wait().map_err(|e| e.to_string())?;
        if status.success() {
            Ok(())
        } else {
            Err(format!("{bin} exited with {status}"))
        }
    }

    pub fn write_text(text: &str) -> Result<(), String> {
        if std::env::var_os("WAYLAND_DISPLAY").is_some() {
            pipe("wl-copy", &[], text)
        } else {
            pipe("xclip", &["-selection", "clipboard"], text)
        }
    }

    pub fn write_html(html: &str, _alt_text: Option<&str>) -> Result<(), String> {
        if std::env::var_os("WAYLAND_DISPLAY").is_some() {
            pipe("wl-copy", &["--type", "text/html"], html)
        } else {
            pipe("xclip", &["-selection", "clipboard", "-t", "text/html"], html)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::format_cf_html;

    #[test]
    fn cf_html_uses_exact_utf8_byte_offsets() {
        let html = "<p>“Hi” — 🐦</p>";
        let raw = format_cf_html(html);
        assert_eq!(raw.last(), Some(&0));
        let s = std::str::from_utf8(&raw[..raw.len() - 1]).unwrap();
        let field = |name: &str| -> usize {
            s.lines()
                .find_map(|line| line.strip_prefix(&format!("{name}:")))
                .unwrap()
                .parse()
                .unwrap()
        };
        let (sh, eh, sf, ef) = (field("StartHTML"), field("EndHTML"), field("StartFragment"), field("EndFragment"));
        assert_eq!(&s[sh..eh], format!("<html><body><!--StartFragment-->{html}<!--EndFragment--></body></html>"));
        assert_eq!(&s[sf..ef], html);
        assert_eq!(eh, s.len());
    }
}
