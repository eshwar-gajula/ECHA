use super::{WindowIdentity, inspect_window, validate_window, wait_for_target_foreground};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use windows::Win32::{
    Foundation::{HWND, RECT},
    Graphics::{
        Dwm::DwmIsCompositionEnabled,
        Gdi::{
            BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, CreateDIBSection,
            DIB_RGB_COLORS, DeleteDC, DeleteObject, HBITMAP, HDC, HGDIOBJ, SelectObject,
        },
    },
    Storage::Xps::PrintWindow,
    UI::{
        HiDpi::{
            DPI_AWARENESS_CONTEXT, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForWindow,
            SetThreadDpiAwarenessContext,
        },
        WindowsAndMessaging::{GetForegroundWindow, GetWindowDisplayAffinity, GetWindowRect},
    },
};

const MAX_WIDTH: i32 = 1024;
const MAX_HEIGHT: i32 = 768;
const MAX_PNG_BYTES: usize = 3_200_000;

struct DpiContext(DPI_AWARENESS_CONTEXT);
impl Drop for DpiContext {
    fn drop(&mut self) {
        unsafe {
            let _ = SetThreadDpiAwarenessContext(self.0);
        }
    }
}
struct BitmapContext {
    dc: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
}
impl Drop for BitmapContext {
    fn drop(&mut self) {
        unsafe {
            let _ = SelectObject(self.dc, self.previous);
            let _ = DeleteObject(HGDIOBJ(self.bitmap.0));
            let _ = DeleteDC(self.dc);
        }
    }
}

fn check_target(
    hwnd: HWND,
    thread_id: u32,
    identity: &WindowIdentity,
    session: u32,
) -> Result<(), &'static str> {
    validate_window(
        hwnd,
        identity.process_id,
        thread_id,
        Some(identity),
        session,
    )?;
    if unsafe { GetForegroundWindow() } != hwnd {
        return Err("FOREGROUND_WINDOW_MISMATCH");
    }
    // A failed query leaves protection unknown. Never attempt an alternate capture path.
    let mut affinity = 0u32;
    if unsafe { GetWindowDisplayAffinity(hwnd, &mut affinity) }.is_err() || affinity != 0 {
        return Err("WINDOW_CAPTURE_PROTECTION_UNKNOWN");
    }
    if !unsafe { DwmIsCompositionEnabled() }
        .map_err(|_| "WINDOW_CAPTURE_PROTECTION_UNKNOWN")?
        .as_bool()
    {
        return Err("WINDOW_CAPTURE_PROTECTION_UNKNOWN");
    }
    Ok(())
}

fn check_accessibility(identity: &WindowIdentity, session: u32) -> Result<(), &'static str> {
    // A password field or incomplete accessibility tree makes the entire window ineligible.
    let tree = inspect_window(identity, session)?;
    validate_capture_tree(&tree)
}

fn validate_capture_tree(tree: &Value) -> Result<(), &'static str> {
    let nodes = tree["nodes"].as_array().ok_or("UIA_TREE_UNAVAILABLE")?;
    if tree["truncated"] != false
        || nodes.is_empty()
        || nodes.iter().any(|node| node["password"] != false)
    {
        return Err("UIA_PASSWORD_CONTROL_BLOCKED");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn control_node(is_protected: bool) -> Value {
        let mut node = serde_json::Map::new();
        node.insert("password".into(), Value::Bool(is_protected));
        Value::Object(node)
    }

    #[test]
    fn capture_requires_complete_nonempty_tree_with_explicit_nonpassword_nodes() {
        assert!(
            validate_capture_tree(&json!({ "truncated": false, "nodes": [control_node(false)] }))
                .is_ok()
        );
        for tree in [
            json!({ "truncated": true, "nodes": [control_node(false)] }),
            json!({ "truncated": false, "nodes": [] }),
            json!({ "truncated": false, "nodes": [control_node(true)] }),
            json!({ "truncated": false, "nodes": [{}] }),
            json!({ "nodes": [control_node(false)] }),
        ] {
            assert_eq!(
                validate_capture_tree(&tree),
                Err("UIA_PASSWORD_CONTROL_BLOCKED")
            );
        }
        assert_eq!(
            validate_capture_tree(&json!({ "truncated": false })),
            Err("UIA_TREE_UNAVAILABLE")
        );
    }
}

pub(super) fn capture_window(
    identity: &WindowIdentity,
    session: u32,
) -> Result<Value, &'static str> {
    let raw = identity
        .hwnd
        .parse::<usize>()
        .map_err(|_| "INVALID_TARGET")?;
    if raw == 0 {
        return Err("INVALID_TARGET");
    }
    let hwnd = HWND(raw as *mut std::ffi::c_void);
    let thread_id =
        unsafe { windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(hwnd, None) };
    if thread_id == 0 {
        return Err("WINDOW_NOT_AVAILABLE");
    }
    wait_for_target_foreground(hwnd, thread_id, identity, session)?;
    check_target(hwnd, thread_id, identity, session)?;
    check_accessibility(identity, session)?;
    let old = unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    if old.0.is_null() {
        return Err("WINDOW_CAPTURE_DPI_UNAVAILABLE");
    }
    let _dpi_context = DpiContext(old);
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    if !(48..=768).contains(&dpi) {
        return Err("WINDOW_CAPTURE_DPI_UNAVAILABLE");
    }
    let mut rect = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut rect) }.map_err(|_| "WINDOW_CAPTURE_UNAVAILABLE")?;
    let width = rect
        .right
        .checked_sub(rect.left)
        .ok_or("WINDOW_CAPTURE_SIZE_INVALID")?;
    let height = rect
        .bottom
        .checked_sub(rect.top)
        .ok_or("WINDOW_CAPTURE_SIZE_INVALID")?;
    if width <= 0 || height <= 0 || width > MAX_WIDTH || height > MAX_HEIGHT {
        return Err("WINDOW_CAPTURE_SIZE_INVALID");
    }
    let dc = unsafe { CreateCompatibleDC(None) };
    if dc.0.is_null() {
        return Err("WINDOW_CAPTURE_UNAVAILABLE");
    }
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
    let bitmap =
        match unsafe { CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) } {
            Ok(bitmap) if !bits.is_null() => bitmap,
            Ok(bitmap) => {
                unsafe {
                    let _ = DeleteObject(HGDIOBJ(bitmap.0));
                    let _ = DeleteDC(dc);
                }
                return Err("WINDOW_CAPTURE_UNAVAILABLE");
            }
            Err(_) => {
                unsafe {
                    let _ = DeleteDC(dc);
                }
                return Err("WINDOW_CAPTURE_UNAVAILABLE");
            }
        };
    let previous = unsafe { SelectObject(dc, HGDIOBJ(bitmap.0)) };
    if previous.0.is_null() {
        unsafe {
            let _ = DeleteObject(HGDIOBJ(bitmap.0));
            let _ = DeleteDC(dc);
        }
        return Err("WINDOW_CAPTURE_UNAVAILABLE");
    }
    let _resources = BitmapContext {
        dc,
        bitmap,
        previous,
    };
    let length = (width as usize) * (height as usize) * 4;
    unsafe {
        std::ptr::write_bytes(bits as *mut u8, 0, length);
    }
    check_target(hwnd, thread_id, identity, session)?;
    // PrintWindow can block. The parent owns and times out this isolated worker.
    if !unsafe { PrintWindow(hwnd, dc, Default::default()) }.as_bool() {
        return Err("WINDOW_CAPTURE_UNAVAILABLE");
    }
    check_target(hwnd, thread_id, identity, session)?;
    check_accessibility(identity, session)?;
    let mut after = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut after) }.map_err(|_| "WINDOW_CAPTURE_UNAVAILABLE")?;
    if after.left != rect.left
        || after.top != rect.top
        || after.right != rect.right
        || after.bottom != rect.bottom
        || unsafe { GetDpiForWindow(hwnd) } != dpi
    {
        return Err("WINDOW_IDENTITY_CHANGED");
    }
    // GDI supplies BGRX pixels. Encode only RGB and discard the unused alpha channel.
    let pixels = unsafe { std::slice::from_raw_parts(bits as *const u8, length) };
    let mut rgb = Vec::with_capacity(length / 4 * 3);
    for pixel in pixels.chunks_exact(4) {
        rgb.extend_from_slice(&[pixel[2], pixel[1], pixel[0]]);
    }
    let mut png_bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png_bytes, width as u32, height as u32);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|_| "WINDOW_CAPTURE_ENCODING_FAILED")?;
        writer
            .write_image_data(&rgb)
            .map_err(|_| "WINDOW_CAPTURE_ENCODING_FAILED")?;
    }
    if png_bytes.len() > MAX_PNG_BYTES {
        return Err("WINDOW_CAPTURE_SIZE_INVALID");
    }
    Ok(
        json!({ "format": "png", "width": width, "height": height, "dpi": dpi,
        "data": STANDARD.encode(png_bytes) }),
    )
}
