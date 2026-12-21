use base64::{Engine as _, engine::general_purpose::STANDARD};
use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use serde::Deserialize;
use serde_json::json;
use std::io::{BufRead, Read, Write};
use std::sync::mpsc;
use std::time::Duration;

mod policy_env;

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum Control {
    Input { data: String },
    Resize { cols: u16, rows: u16 },
    Stop,
}

fn emit(value: serde_json::Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{}", value);
    let _ = out.flush();
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    }
}

#[cfg(windows)]
fn contain_process_tree() -> Result<(), Box<dyn std::error::Error>> {
    use windows_sys::Win32::System::JobObjects::*;
    use windows_sys::Win32::System::Threading::GetCurrentProcess;
    // Keep the non-inheritable job handle open until process exit. The host and
    // all descendants are terminated by Windows when its last handle closes.
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return Err("job creation failed".into());
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as _,
            std::mem::size_of_val(&info) as u32,
        ) == 0
            || AssignProcessToJobObject(job, GetCurrentProcess()) == 0
        {
            windows_sys::Win32::Foundation::CloseHandle(job);
            return Err("job assignment failed".into());
        }
    }
    Ok(())
}
#[cfg(not(windows))]
fn contain_process_tree() -> Result<(), Box<dyn std::error::Error>> {
    Err("Windows only".into())
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let first = args.next().ok_or("missing executable")?;
    // This mode performs no process creation or job assignment. Keep the
    // response exact so older helpers fail closed during capability discovery.
    if first == "--capabilities-v1" {
        if args.next().is_some() {
            return Err("unexpected capability arguments".into());
        }
        emit(json!({"type":"capabilities","version":1,"gitPolicy":true}));
        return Ok(());
    }
    // Separate capability and execution modes keep older helpers fail-closed.
    // The helper joins a kill-on-close job before creating any child. Its
    // descendants inherit the job, and closing the helper closes the job.
    if first == "--job-capabilities-v1" {
        if args.next().is_some() {
            return Err("unexpected capability arguments".into());
        }
        emit(json!({"type":"job-capabilities","version":1,"killOnClose":true}));
        return Ok(());
    }
    if first == "--job-run-v1" {
        let executable = args.next().ok_or("missing executable")?;
        let cwd = args.next().ok_or("missing cwd")?;
        if !std::path::Path::new(&executable).is_absolute()
            || !std::path::Path::new(&cwd).is_absolute()
        {
            return Err("absolute paths required".into());
        }
        contain_process_tree()?;
        let mut command = std::process::Command::new(executable);
        command
            .current_dir(cwd)
            .args(args)
            .stdin(std::process::Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let status = command.status()?;
        // Exit closes the job, including any surviving descendants.
        std::process::exit(status.code().unwrap_or(125));
    }
    let git_policy = first == "--git-policy-v1";
    let executable = if git_policy {
        args.next().ok_or("missing executable")?
    } else {
        first
    };
    let cwd = args.next().ok_or("missing cwd")?;
    if !std::path::Path::new(&executable).is_absolute() || !std::path::Path::new(&cwd).is_absolute()
    {
        return Err("absolute paths required".into());
    }
    let args: Vec<_> = args.collect();
    if git_policy
        && (std::path::Path::new(&executable)
            .file_name()
            .and_then(|name| name.to_str())
            .map(|name| name.eq_ignore_ascii_case("git.exe"))
            != Some(true)
            || args.len() != 2
            || args[0] != "cat-file"
            || args[1] != "--batch-check")
    {
        return Err("invalid Git policy command".into());
    }
    contain_process_tree()?;
    let pair = native_pty_system().openpty(size(80, 24))?;
    let mut command = CommandBuilder::new(executable);
    command.env_clear();
    for key in ["PATH", "SystemRoot", "TEMP", "TMP"] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    if git_policy {
        for (key, value) in policy_env::git_policy_environment(std::path::Path::new(&cwd)) {
            command.env(key, value);
        }
    }
    command.cwd(cwd);
    for arg in args {
        command.arg(arg);
    }
    let mut child = pair.slave.spawn_command(command)?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader()?;
    let mut writer = pair.master.take_writer()?;
    let master = pair.master;
    let (write_tx, write_rx) = mpsc::sync_channel::<Vec<u8>>(8);
    let terminal_reply = write_tx.clone();
    let reader_thread = std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut tail = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    // ConPTY requests cursor position during startup. Respond even
                    // when the escape sequence crosses read boundaries.
                    tail.extend_from_slice(&buf[..n]);
                    while let Some(pos) = tail.windows(4).position(|w| w == b"\x1b[6n") {
                        let _ = terminal_reply.try_send(b"\x1b[1;1R".to_vec());
                        tail.drain(..pos + 4);
                    }
                    if tail.len() > 3 {
                        tail.drain(..tail.len() - 3);
                    }
                    emit(json!({"type":"output","data": STANDARD.encode(&buf[..n])}));
                }
            }
        }
    });
    let (control_tx, control_rx) = mpsc::sync_channel(32);
    std::thread::spawn(move || {
        while let Ok(bytes) = write_rx.recv() {
            if writer
                .write_all(&bytes)
                .and_then(|_| writer.flush())
                .is_err()
            {
                break;
            }
        }
    });
    std::thread::spawn(move || {
        // Bound control frames before allocation. Invalid frames terminate the child.
        let stdin = std::io::stdin();
        let mut input = stdin.lock();
        loop {
            let mut line = Vec::new();
            match (&mut input).take(16_385).read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => {
                    let _ = control_tx.send(Control::Stop);
                    break;
                }
                Ok(_) if line.len() > 16_384 || !line.ends_with(b"\n") => {
                    let _ = control_tx.send(Control::Stop);
                    break;
                }
                Ok(_) => {}
            }
            let control = serde_json::from_slice::<Control>(&line).unwrap_or(Control::Stop);
            if control_tx.send(control).is_err() {
                break;
            }
        }
    });
    emit(json!({"type":"ready"}));
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        let valid = match control_rx.recv_timeout(Duration::from_millis(20)) {
            Ok(Control::Input { data }) => STANDARD
                .decode(data)
                .ok()
                .filter(|b| b.len() <= 4096)
                .map(|b| write_tx.try_send(b).is_ok())
                .unwrap_or(false),
            Ok(Control::Resize { cols, rows })
                if (2..=500).contains(&cols) && (2..=200).contains(&rows) =>
            {
                master.resize(size(cols, rows)).is_ok()
            }
            Err(mpsc::RecvTimeoutError::Timeout) => true,
            _ => false,
        };
        if !valid {
            let _ = child.kill();
            break child.wait()?;
        }
    };
    // Closing the pseudoconsole releases the output channel after the process exits.
    drop(master);
    let _ = reader_thread.join();
    emit(json!({"type":"exit","code":status.exit_code()}));
    std::process::exit(status.exit_code() as i32);
}

fn main() {
    if run().is_err() {
        emit(json!({"type":"error"}));
        std::process::exit(1);
    }
}
