/// Permit only the exact loopback origin selected for this managed server.
pub fn allow_navigation(url: &str, port: u16) -> bool {
    let origin = format!("http://127.0.0.1:{port}");
    url == origin
        || url.strip_prefix(&origin).is_some_and(|rest| {
            rest.starts_with('/') && !rest.starts_with("//") && !rest.contains('\\')
        })
}

/// Tauri's bundled startup assets use one of these platform origins.
pub fn allow_startup_navigation(url: &str) -> bool {
    ["tauri://localhost", "http://tauri.localhost"]
        .iter()
        .any(|origin| {
            url == *origin
                || url.strip_prefix(origin).is_some_and(|rest| {
                    rest.starts_with('/') && !rest.starts_with("//") && !rest.contains('\\')
                })
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_is_exact_and_loopback_only() {
        assert!(allow_navigation("http://127.0.0.1:12345/", 12345));
        assert!(allow_navigation(
            "http://127.0.0.1:12345/projects?q=one",
            12345
        ));
        for url in [
            "http://127.0.0.1:123456/",
            "http://127.0.0.1:12345@evil.test/",
            "http://localhost:12345/",
            "https://127.0.0.1:12345/",
            "http://127.0.0.1:12345.evil.test/",
            "file:///C:/private",
            "http://127.0.0.1:12345//evil.test/",
            "http://127.0.0.1:12345/\\evil.test/",
        ] {
            assert!(!allow_navigation(url, 12345), "{url}");
        }
    }

    #[test]
    fn startup_navigation_rejects_lookalike_origins() {
        assert!(allow_startup_navigation(
            "http://tauri.localhost/index.html"
        ));
        assert!(allow_startup_navigation("tauri://localhost/index.html"));
        for url in [
            "http://tauri.localhost.evil.test/",
            "http://tauri.localhost@evil.test/",
            "http://tauri.localhost:1234/",
            "tauri://localhost//evil.test/",
            "file:///index.html",
        ] {
            assert!(!allow_startup_navigation(url), "{url}");
        }
    }
}
