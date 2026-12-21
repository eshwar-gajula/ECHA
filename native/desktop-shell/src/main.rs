#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod policy;
mod startup_view;
use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Mutex,
    },
    time::Duration,
};
use tauri::{
    menu::{MenuBuilder, MenuItem},
    Manager, WebviewUrl, WebviewWindowBuilder, Wry,
};

struct Runtime {
    child: Mutex<Option<Child>>,
    closing: AtomicBool,
    startup_failed: AtomicBool,
    retry_item: Mutex<Option<MenuItem<Wry>>>,
}

fn available_port() -> std::io::Result<u16> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    Ok(listener.local_addr()?.port())
}

fn healthy(port: u16) -> bool {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_millis(300)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    if write!(
        stream,
        "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    )
    .is_err()
    {
        return false;
    }
    let mut response = [0u8; 256];
    stream
        .read(&mut response)
        .is_ok_and(|n| response[..n].starts_with(b"HTTP/1.1 200 "))
}

fn launch_runtime(port: u16) -> Result<(Child, mpsc::Receiver<()>), Box<dyn std::error::Error>> {
    if !cfg!(windows) {
        return Err("Windows desktop runtime required".into());
    }
    let directory: PathBuf = std::env::current_exe()?
        .parent()
        .ok_or("Missing executable directory")?
        .into();
    let script = directory.join("manage.ps1");
    if !script.is_file() {
        return Err("Managed ECHA runtime is missing".into());
    }
    let system = std::env::var_os("SystemRoot").ok_or("SystemRoot unavailable")?;
    let powershell = PathBuf::from(system).join("System32/WindowsPowerShell/v1.0/powershell.exe");
    // The existing launcher obtains the user-scoped DPAPI token in its own
    // process. It is never passed through the webview or command line.
    let mut command = Command::new(powershell);
    // PowerShell 7 can inherit a module search path incompatible with Windows
    // PowerShell. Let the latter construct its own standard module paths.
    command.env_remove("PSModulePath");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    command
        .args(["-NoProfile", "-NonInteractive", "-File"])
        .arg(script)
        .args(["-Action", "Start", "-Port", &port.to_string(), "-DesktopControl"]);
    // Custom roots must be supplied together. They are paths, never credentials.
    let install = std::env::var_os("ECHA_DESKTOP_INSTALL_ROOT");
    let data = std::env::var_os("ECHA_DESKTOP_DATA_ROOT");
    match (install, data) {
        (Some(install), Some(data)) => {
            let install = PathBuf::from(install);
            let data = PathBuf::from(data);
            if !install.is_absolute() || !data.is_absolute() {
                return Err("Desktop runtime roots must be absolute".into());
            }
            command
                .arg("-InstallRoot")
                .arg(install)
                .arg("-DataRoot")
                .arg(data);
        }
        (None, None) => {}
        _ => return Err("Both desktop runtime roots are required".into()),
    }
    let mut child = command
        .current_dir(directory)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdout = child.stdout.take().ok_or("Missing launcher output")?;
    if let Some(mut stderr) = child.stderr.take() {
        // Drain without retaining or exposing potentially sensitive launcher output.
        std::thread::spawn(move || {
            let _ = std::io::copy(&mut stderr, &mut std::io::sink());
        });
    }
    let (sender, receiver) = mpsc::channel();
    // Drain the launcher's inherited output without logging it. Only its
    // server-listening marker is used, after the server has bound its port.
    std::thread::spawn(move || {
        let marker = format!("ECHA API listening on 127.0.0.1:{port};").into_bytes();
        let mut tail = Vec::new();
        let mut buffer = [0u8; 4096];
        let mut announced = false;
        while let Ok(count) = stdout.read(&mut buffer) {
            if count == 0 {
                break;
            }
            if !announced {
                tail.extend_from_slice(&buffer[..count]);
                if tail.windows(marker.len()).any(|part| part == marker) {
                    let _ = sender.send(());
                    announced = true;
                    tail.clear();
                } else if tail.len() >= marker.len() {
                    tail.drain(..tail.len() - marker.len() + 1);
                }
            }
        }
    });
    Ok((child, receiver))
}

fn terminate_child(mut child: Child) {
    if child.try_wait().ok().flatten().is_none() {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
            let _ = Command::new(PathBuf::from(root).join("System32/taskkill.exe"))
                .args(["/PID", &child.id().to_string(), "/T", "/F"])
                .creation_flags(0x08000000)
                .status();
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn stop_runtime(runtime: &Runtime) {
    runtime.closing.store(true, Ordering::SeqCst);
    if let Ok(mut guard) = runtime.child.lock() {
        if let Some(child) = guard.take() {
            stop_owned_runtime(child);
        }
    }
}

fn stop_owned_runtime(mut child: Child) {
    // The private inherited pipe is never exposed to the webview. The managed
    // launcher forwards this single-byte request to its own Node process.
    if let Some(mut input) = child.stdin.take() {
        let _ = input.write_all(b"Q");
    }
    let deadline = std::time::Instant::now() + Duration::from_secs(8);
    while std::time::Instant::now() < deadline {
        if child.try_wait().ok().flatten().is_some() {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    terminate_child(child);
}

fn show_startup_error(window: &tauri::WebviewWindow, stage: &str) {
    let runtime = window.state::<Runtime>();
    runtime.startup_failed.store(true, Ordering::SeqCst);
    if let Ok(guard) = runtime.retry_item.lock() {
        if let Some(item) = guard.as_ref() {
            let _ = item.set_enabled(true);
        }
    }
    let _ = window.set_title(&format!("ECHA — local runtime unavailable ({stage})"));
    if let Ok(url) = format!("http://tauri.localhost/error.html?stage={stage}").parse() {
        let _ = window.navigate(url);
    }
}

fn main() {
    let startup_view = match startup_view::parse_startup_view(std::env::args().skip(1)) {
        Ok(view) => view,
        Err(()) => {
            eprintln!("Usage: echa-desktop.exe [--view <workspace>]");
            return;
        }
    };
    let port = available_port().expect("Cannot allocate local runtime port");
    tauri::Builder::default()
        .manage(Runtime {
            child: Mutex::new(None),
            closing: AtomicBool::new(false),
            startup_failed: AtomicBool::new(false),
            retry_item: Mutex::new(None),
        })
        .on_menu_event(|app, event| {
            if event.id() != "retry-local-runtime" {
                return;
            }
            let runtime = app.state::<Runtime>();
            // A native menu action can restart only after the managed runtime
            // failed. The webview has no command or process execution grant.
            if runtime.startup_failed.swap(false, Ordering::SeqCst) {
                stop_runtime(&runtime);
                app.request_restart();
            }
        })
        .setup(move |app| {
            let retry = MenuItem::with_id(
                app,
                "retry-local-runtime",
                "Retry local runtime",
                false,
                None::<&str>,
            )?;
            let menu = MenuBuilder::new(app).item(&retry).build()?;
            app.set_menu(menu)?;
            if let Ok(mut item) = app.state::<Runtime>().retry_item.lock() {
                *item = Some(retry);
            }
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("ECHA")
                    .inner_size(1280.0, 820.0)
                    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                    .on_navigation(move |url| {
                        policy::allow_navigation(url.as_str(), port)
                            || policy::allow_startup_navigation(url.as_str())
                    })
                    .build()?;
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let Ok((child, ready)) = launch_runtime(port) else {
                    show_startup_error(&window, "launcher");
                    return;
                };
                {
                    let runtime = handle.state::<Runtime>();
                    let Ok(mut guard) = runtime.child.lock() else {
                        terminate_child(child);
                        return;
                    };
                    if runtime.closing.load(Ordering::SeqCst) {
                        terminate_child(child);
                        return;
                    }
                    *guard = Some(child);
                }
                // The managed launcher verifies the complete release inventory
                // before binding. Large Windows installations can take minutes.
                if ready.recv_timeout(Duration::from_secs(900)).is_err() {
                    stop_runtime(&handle.state::<Runtime>());
                    show_startup_error(&window, "readiness");
                    return;
                }
                for _ in 0..120 {
                    let running = {
                        let runtime = handle.state::<Runtime>();
                        let Ok(mut guard) = runtime.child.lock() else {
                            return;
                        };
                        guard
                            .as_mut()
                            .is_some_and(|child| child.try_wait().ok().flatten().is_none())
                    };
                    if !running {
                        show_startup_error(&window, "process");
                        return;
                    }
                    if healthy(port) {
                        let suffix = startup_view
                            .map(|view| format!("?view={view}"))
                            .unwrap_or_default();
                        if let Ok(url) = format!("http://127.0.0.1:{port}/{suffix}").parse() {
                            let _ = window.navigate(url);
                        }
                        // Keep ownership of the launcher after navigation so
                        // an unexpected runtime exit is visible to the user.
                        loop {
                            std::thread::sleep(Duration::from_secs(1));
                            let runtime = handle.state::<Runtime>();
                            if runtime.closing.load(Ordering::SeqCst) {
                                return;
                            }
                            let running = runtime.child.lock().ok().is_some_and(|mut guard| {
                                guard
                                    .as_mut()
                                    .is_some_and(|child| child.try_wait().ok().flatten().is_none())
                            });
                            if !running {
                                stop_runtime(&runtime);
                                show_startup_error(&window, "process");
                                return;
                            }
                        }
                    }
                    std::thread::sleep(Duration::from_millis(500));
                }
                stop_runtime(&handle.state::<Runtime>());
                show_startup_error(&window, "health");
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("ECHA desktop startup failed")
        .run(|handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                stop_runtime(&handle.state::<Runtime>());
            }
        });
}
