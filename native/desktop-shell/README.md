# ECHA Windows desktop shell

This Tauri v2 application opens the existing ECHA workspace in a native Windows WebView2 window. It launches the managed PowerShell runtime beside the executable and waits for the runtime's listening announcement and health response before opening the selected loopback origin. The launcher retrieves the existing user-scoped DPAPI token. The web workspace still requires the user to unlock it with the token from `manage.ps1 -Action ShowToken`. The shell does not put tokens in arguments, webview storage, or logs.

Navigation is limited to the selected loopback origin and bundled startup assets. New windows are denied. No Tauri commands or remote capabilities are granted. On exit, a private inherited pipe asks the managed Node service to close its resources and database. The shell waits up to eight seconds, then terminates its owned process tree if the launcher has not exited. Interrupted-work reconciliation remains necessary after forced termination.

If startup or the managed runtime fails, the desktop menu enables **Retry local runtime**. The action stops the owned launcher and restarts the same desktop executable with its original validated view arguments. The menu action is disabled during normal operation and is handled natively without granting the webview process execution or access to credentials.

## Build and verify

With the Windows Rust MSVC toolchain, WebView2 prerequisites, and Node installed, run from the repository root

```powershell
cargo test --locked --manifest-path native/desktop-shell/Cargo.toml
cargo build --locked --release --manifest-path native/desktop-shell/Cargo.toml
```

The executable is produced under `native/desktop-shell/target/release`. The Windows release pipeline builds it, includes it beside `manage.ps1` and `ReleaseFiles.cs`, and inventories its Cargo dependencies in `sbom/desktop-shell.cdx.json`. After installation, open `echa-desktop.exe` from the active version directory named by the installation root's `current.json`. The launcher uses the default per-user installation and data locations. Set both `ECHA_DESKTOP_INSTALL_ROOT` and `ECHA_DESKTOP_DATA_ROOT` to absolute paths to use a custom installation. Use `manage.ps1 -Action ShowToken` from the release directory with the same data root to unlock the web workspace. Native window acceptance requires a successful installed-runtime smoke test.

The icon source is `scripts/generate-icon.cjs`. Run it with Node to regenerate the checked-in PNG and ICO assets.

Local launchers may request an initial workspace using
`echa-desktop.exe --view developer`. Supported views are home, activity, tasks,
projects, memory, artifacts, apps, inbox, agents, chat, developer and settings.
The workspace still requires normal authentication. The handoff accepts no
credentials, paths, commands or URLs.
