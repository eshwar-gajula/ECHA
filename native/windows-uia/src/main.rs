#![deny(unsafe_op_in_unsafe_fn)]

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{self, Read};

const MAX_REQUEST_BYTES: usize = 8192;
const MAX_REPLY_BYTES: usize = 65_536;
const MAX_WINDOWS: usize = 100;
const MAX_TREE_NODES: usize = 250;
const MAX_TREE_DEPTH: usize = 8;
const MAX_AUTOMATION_ID_CHARS: usize = 128;
const MAX_CONTROL_NAME_CHARS: usize = 128;
const MAX_WINDOW_TITLE_CHARS: usize = 160;
const MAX_WORKER_PRIVATE_MEMORY_BYTES: usize = 128 * 1024 * 1024;
const MAX_ACTION_VALUE_UNITS: usize = 4096;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    protocol: u8,
    capability: String,
    operation: String,
    #[serde(default)]
    target: Option<WindowIdentity>,
    #[serde(default)]
    action: Option<Action>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Action {
    kind: String,
    control_type: i32,
    automation_id: String,
    expected_name: String,
    expected_bounds: ActionBounds,
    #[serde(default)]
    value: Option<String>,
    #[serde(default)]
    expected_state: Option<i32>,
    #[serde(default)]
    expected_selected: Option<bool>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct ActionBounds {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct WindowIdentity {
    hwnd: String,
    process_id: u32,
    creation_time: String,
    session_id: u32,
}

#[derive(Debug, Serialize)]
struct Reply {
    protocol: u8,
    capability: String,
    operation: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'static str>,
}

fn capability_matches(value: &str, expected: &[u8; 32]) -> bool {
    if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return false;
    }
    let mut difference = 0u8;
    for (index, expected_byte) in expected.iter().enumerate() {
        let high = value.as_bytes()[index * 2];
        let low = value.as_bytes()[index * 2 + 1];
        let actual = (hex_value(high) << 4) | hex_value(low);
        difference |= actual ^ expected_byte;
    }
    difference == 0
}

fn hex_value(byte: u8) -> u8 {
    match byte {
        b'0'..=b'9' => byte - b'0',
        b'a'..=b'f' => byte - b'a' + 10,
        b'A'..=b'F' => byte - b'A' + 10,
        _ => 0,
    }
}

fn read_private_auth_key() -> Result<[u8; 32], &'static str> {
    let pipe = std::env::var("ECHA_UIA_AUTH_PIPE").map_err(|_| "AUTH_CHANNEL_UNAVAILABLE")?;
    let prefix = r"\\.\pipe\echa-windows-uia-";
    let suffix = pipe
        .strip_prefix(prefix)
        .ok_or("AUTH_CHANNEL_UNAVAILABLE")?;
    if suffix.len() != 48 || !suffix.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("AUTH_CHANNEL_UNAVAILABLE");
    }
    let mut channel = std::fs::File::open(pipe).map_err(|_| "AUTH_CHANNEL_UNAVAILABLE")?;
    let mut key = [0u8; 32];
    channel
        .read_exact(&mut key)
        .map_err(|_| "AUTH_CHANNEL_UNAVAILABLE")?;
    Ok(key)
}

fn reply(
    request: Option<&Request>,
    operation: &str,
    result: Option<Value>,
    error: Option<&'static str>,
) -> Reply {
    Reply {
        protocol: 1,
        capability: request.map(|r| r.capability.clone()).unwrap_or_default(),
        operation: operation.to_owned(),
        result,
        error,
    }
}

fn run(request: Request, private_key: &[u8; 32]) -> Reply {
    if request.protocol != 1 {
        return reply(
            Some(&request),
            &request.operation,
            None,
            Some("INVALID_REQUEST"),
        );
    }
    if !capability_matches(&request.capability, private_key) {
        return reply(
            Some(&request),
            &request.operation,
            None,
            Some("AUTHENTICATION_FAILED"),
        );
    }

    #[cfg(not(windows))]
    {
        let _ = &request;
        return reply(
            Some(&request),
            &request.operation,
            None,
            Some("WINDOWS_UIA_UNSUPPORTED"),
        );
    }

    #[cfg(windows)]
    {
        match windows_impl::run(&request) {
            Ok(value)
                if serde_json::to_vec(&value)
                    .map(|bytes| {
                        bytes.len()
                            <= if request.operation == "capture" {
                                4_500_000
                            } else {
                                MAX_REPLY_BYTES - 512
                            }
                    })
                    .unwrap_or(false) =>
            {
                reply(Some(&request), &request.operation, Some(value), None)
            }
            Ok(_) => reply(
                Some(&request),
                &request.operation,
                None,
                Some("UIA_OUTPUT_LIMIT_EXCEEDED"),
            ),
            Err(error) => reply(Some(&request), &request.operation, None, Some(error)),
        }
    }
}

fn main() {
    let mut input = Vec::with_capacity(MAX_REQUEST_BYTES);
    let private_key = read_private_auth_key();
    let result = io::stdin()
        .take((MAX_REQUEST_BYTES + 1) as u64)
        .read_to_end(&mut input);
    let reply = match private_key {
        Err(error) => reply(None, "invalid", None, Some(error)),
        Ok(private_key) => match result {
            Err(_) => reply(None, "invalid", None, Some("INVALID_REQUEST")),
            Ok(size) if size > MAX_REQUEST_BYTES => {
                reply(None, "invalid", None, Some("REQUEST_TOO_LARGE"))
            }
            Ok(_) => match serde_json::from_slice::<Request>(&input) {
                Ok(request) => run(request, &private_key),
                Err(_) => reply(None, "invalid", None, Some("INVALID_REQUEST")),
            },
        },
    };
    let output = serde_json::to_vec(&reply).unwrap_or_else(|_| b"{\"protocol\":1,\"capability\":\"\",\"operation\":\"invalid\",\"error\":\"INTERNAL_ERROR\"}".to_vec());
    use std::io::Write;
    let mut stdout = io::stdout().lock();
    let _ = stdout.write_all(&output);
    let _ = stdout.write_all(b"\n");
    let _ = stdout.flush();
}

#[cfg(windows)]
mod windows_impl {
    mod capture;
    use super::{
        Action, ActionBounds, MAX_ACTION_VALUE_UNITS, MAX_AUTOMATION_ID_CHARS,
        MAX_CONTROL_NAME_CHARS, MAX_TREE_DEPTH, MAX_TREE_NODES, MAX_WINDOW_TITLE_CHARS,
        MAX_WINDOWS, MAX_WORKER_PRIVATE_MEMORY_BYTES, Request, WindowIdentity,
    };
    use serde::Serialize;
    use serde_json::{Value, json};
    use std::time::{Duration, Instant};
    use windows::{
        Win32::{
            Foundation::{CloseHandle, HANDLE, HWND, LPARAM, RECT},
            Security::{
                EqualSid, GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, PSID,
                TOKEN_MANDATORY_LABEL, TOKEN_QUERY, TOKEN_USER, TokenIntegrityLevel, TokenUIAccess,
                TokenUser,
            },
            System::{
                Com::{
                    CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
                    CoUninitialize,
                },
                JobObjects::{
                    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_PROCESS_MEMORY,
                    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
                    SetInformationJobObject,
                },
                RemoteDesktop::{
                    ProcessIdToSessionId, WTS_SESSIONSTATE_UNLOCK, WTSActive, WTSFreeMemory,
                    WTSINFOEX_LEVEL_W, WTSQuerySessionInformationW, WTSSessionInfoEx,
                },
                StationsAndDesktops::{
                    CloseDesktop, DESKTOP_ACCESS_FLAGS, DESKTOP_CONTROL_FLAGS, DESKTOP_READOBJECTS,
                    GetThreadDesktop, GetUserObjectInformationW, HDESK, OpenInputDesktop, UOI_NAME,
                },
                Threading::{
                    GetCurrentProcess, GetCurrentProcessId, GetProcessInformation, GetProcessTimes,
                    OpenProcess, OpenProcessToken, PROCESS_NAME_WIN32,
                    PROCESS_PROTECTION_LEVEL_INFORMATION, PROCESS_QUERY_LIMITED_INFORMATION,
                    PROTECTION_LEVEL_NONE, ProcessProtectionLevelInfo, QueryFullProcessImageNameW,
                },
            },
            UI::{
                Accessibility::{
                    CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationInvokePattern,
                    IUIAutomationLegacyIAccessiblePattern, IUIAutomationSelectionItemPattern,
                    IUIAutomationTogglePattern, IUIAutomationTreeWalker, IUIAutomationValuePattern,
                    UIA_InvokePatternId, UIA_LegacyIAccessiblePatternId,
                    UIA_SelectionItemPatternId, UIA_TogglePatternId, UIA_ValuePatternId,
                },
                WindowsAndMessaging::{
                    EnumWindows, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
                    IsWindow, IsWindowVisible,
                },
            },
        },
        core::{BOOL, BSTR, Interface, PCWSTR},
    };

    const INTERNAL_DEADLINE: Duration = Duration::from_secs(4);
    const FOREGROUND_WAIT: Duration = Duration::from_secs(8);

    struct OwnedHandle(HANDLE);
    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }

    struct OwnedDesktop(HDESK);
    impl Drop for OwnedDesktop {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseDesktop(self.0);
            }
        }
    }

    struct ComApartment;
    impl ComApartment {
        fn initialize() -> Result<Self, &'static str> {
            unsafe {
                CoInitializeEx(None, COINIT_MULTITHREADED)
                    .ok()
                    .map_err(|_| "UIA_COM_UNAVAILABLE")?;
            }
            Ok(Self)
        }
    }
    impl Drop for ComApartment {
        fn drop(&mut self) {
            unsafe {
                CoUninitialize();
            }
        }
    }

    #[derive(Clone, Serialize)]
    struct WindowRecord {
        identity: WindowIdentity,
        process_name: String,
        title: String,
        foreground: bool,
    }

    struct EnumerationState {
        windows: Vec<WindowRecord>,
        current_session: u32,
        truncated: bool,
    }

    pub fn run(request: &Request) -> Result<Value, &'static str> {
        let _memory_limit = establish_process_memory_limit()?;
        let current_session = ensure_interactive_unlocked_session()?;
        match request.operation.as_str() {
            "enumerate" => enumerate_windows(current_session),
            "capture" => capture::capture_window(
                request.target.as_ref().ok_or("INVALID_TARGET")?,
                current_session,
            ),
            "inspect" => inspect_window(
                request.target.as_ref().ok_or("INVALID_TARGET")?,
                current_session,
            ),
            "act" => perform_action(
                request.target.as_ref().ok_or("INVALID_TARGET")?,
                request.action.as_ref().ok_or("INVALID_REQUEST")?,
                current_session,
            ),
            _ => Err("INVALID_OPERATION"),
        }
    }

    fn establish_process_memory_limit() -> Result<OwnedHandle, &'static str> {
        let job = unsafe { CreateJobObjectW(None, PCWSTR::null()) }
            .map_err(|_| "UIA_MEMORY_LIMIT_UNAVAILABLE")?;
        if job.is_invalid() {
            return Err("UIA_MEMORY_LIMIT_UNAVAILABLE");
        }
        let job = OwnedHandle(job);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_PROCESS_MEMORY;
        limits.ProcessMemoryLimit = MAX_WORKER_PRIVATE_MEMORY_BYTES;
        unsafe {
            SetInformationJobObject(
                job.0,
                JobObjectExtendedLimitInformation,
                &limits as *const _ as _,
                std::mem::size_of_val(&limits) as u32,
            )
            .map_err(|_| "UIA_MEMORY_LIMIT_UNAVAILABLE")?;
            AssignProcessToJobObject(job.0, GetCurrentProcess())
                .map_err(|_| "UIA_MEMORY_LIMIT_UNAVAILABLE")?;
        }
        Ok(job)
    }

    fn enumerate_windows(current_session: u32) -> Result<Value, &'static str> {
        let mut state = EnumerationState {
            windows: Vec::new(),
            current_session,
            truncated: false,
        };
        let param = LPARAM((&mut state as *mut EnumerationState) as isize);
        let result = unsafe { EnumWindows(Some(enum_window), param) };
        if result.is_err() && !state.truncated {
            return Err("WINDOW_ENUMERATION_FAILED");
        }
        Ok(json!({ "windows": state.windows, "truncated": state.truncated }))
    }

    unsafe extern "system" fn enum_window(hwnd: HWND, param: LPARAM) -> BOOL {
        let state = unsafe { &mut *(param.0 as *mut EnumerationState) };
        if state.windows.len() >= MAX_WINDOWS {
            state.truncated = true;
            return BOOL(0);
        }
        if !unsafe { IsWindowVisible(hwnd).as_bool() } || !unsafe { IsWindow(Some(hwnd)).as_bool() }
        {
            return BOOL(1);
        }
        match window_record(hwnd, state.current_session) {
            Ok(Some(window)) => state.windows.push(window),
            Ok(None) => {}
            Err(_) => {}
        }
        BOOL(1)
    }

    fn window_record(
        hwnd: HWND,
        current_session: u32,
    ) -> Result<Option<WindowRecord>, &'static str> {
        let mut process_id = 0u32;
        let thread_id = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut process_id)) };
        if process_id == 0 || thread_id == 0 || process_id == unsafe { GetCurrentProcessId() } {
            return Ok(None);
        }
        let identity = validate_window(hwnd, process_id, thread_id, None, current_session)?;
        let process = open_process(process_id)?;
        let process_name = process_image_name(process.0)?;
        let title = window_title(hwnd);
        Ok(Some(WindowRecord {
            identity,
            process_name,
            title,
            foreground: unsafe { GetForegroundWindow() } == hwnd,
        }))
    }

    fn validate_window(
        hwnd: HWND,
        process_id: u32,
        thread_id: u32,
        expected: Option<&WindowIdentity>,
        current_session: u32,
    ) -> Result<WindowIdentity, &'static str> {
        if !unsafe { IsWindow(Some(hwnd)).as_bool() } || !unsafe { IsWindowVisible(hwnd).as_bool() }
        {
            return Err("WINDOW_NOT_AVAILABLE");
        }
        let mut actual_pid = 0u32;
        if unsafe { GetWindowThreadProcessId(hwnd, Some(&mut actual_pid)) } != thread_id
            || actual_pid != process_id
        {
            return Err("WINDOW_IDENTITY_CHANGED");
        }
        let mut session_id = 0u32;
        unsafe {
            ProcessIdToSessionId(process_id, &mut session_id)
                .map_err(|_| "WINDOW_SESSION_UNAVAILABLE")?;
        }
        if session_id == 0 || session_id != current_session {
            return Err("WINDOW_SESSION_MISMATCH");
        }
        let identity = process_identity(hwnd, process_id, session_id)?;
        if expected.is_some_and(|value| {
            value.process_id != identity.process_id
                || value.creation_time != identity.creation_time
                || value.session_id != identity.session_id
                || value.hwnd != identity.hwnd
        }) {
            return Err("WINDOW_IDENTITY_CHANGED");
        }
        ensure_same_safe_user(process_id)?;
        ensure_window_desktop(thread_id)?;
        Ok(identity)
    }

    fn process_identity(
        hwnd: HWND,
        process_id: u32,
        session_id: u32,
    ) -> Result<WindowIdentity, &'static str> {
        let process = open_process(process_id)?;
        let mut creation = windows::Win32::Foundation::FILETIME::default();
        let mut exit = windows::Win32::Foundation::FILETIME::default();
        let mut kernel = windows::Win32::Foundation::FILETIME::default();
        let mut user = windows::Win32::Foundation::FILETIME::default();
        unsafe {
            GetProcessTimes(process.0, &mut creation, &mut exit, &mut kernel, &mut user)
                .map_err(|_| "WINDOW_IDENTITY_UNAVAILABLE")?;
        }
        let ticks = ((creation.dwHighDateTime as u64) << 32) | creation.dwLowDateTime as u64;
        if ticks == 0 {
            return Err("WINDOW_IDENTITY_UNAVAILABLE");
        }
        Ok(WindowIdentity {
            hwnd: (hwnd.0 as usize).to_string(),
            process_id,
            creation_time: ticks.to_string(),
            session_id,
        })
    }

    fn open_process(process_id: u32) -> Result<OwnedHandle, &'static str> {
        let handle = unsafe {
            OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process_id)
                .map_err(|_| "WINDOW_PROCESS_UNAVAILABLE")?
        };
        if handle.is_invalid() {
            return Err("WINDOW_PROCESS_UNAVAILABLE");
        }
        let mut protection = PROCESS_PROTECTION_LEVEL_INFORMATION::default();
        if unsafe {
            GetProcessInformation(
                handle,
                ProcessProtectionLevelInfo,
                &mut protection as *mut _ as _,
                std::mem::size_of_val(&protection) as u32,
            )
        }
        .is_err()
        {
            return Err("WINDOW_PROTECTION_UNKNOWN");
        }
        if protection.ProtectionLevel != PROTECTION_LEVEL_NONE {
            return Err("WINDOW_PROTECTED");
        }
        Ok(OwnedHandle(handle))
    }

    fn process_image_name(process: HANDLE) -> Result<String, &'static str> {
        let mut buffer = [0u16; 1024];
        let mut count = buffer.len() as u32;
        unsafe {
            QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                windows::core::PWSTR(buffer.as_mut_ptr()),
                &mut count,
            )
            .map_err(|_| "WINDOW_NOT_ALLOWED")?;
        }
        let path =
            String::from_utf16(&buffer[..count as usize]).map_err(|_| "WINDOW_NOT_ALLOWED")?;
        Ok(path
            .rsplit(['\\', '/'])
            .next()
            .unwrap_or("application")
            .chars()
            .take(96)
            .collect())
    }

    fn window_title(hwnd: HWND) -> String {
        let mut buffer = [0u16; MAX_WINDOW_TITLE_CHARS + 1];
        let count = unsafe { GetWindowTextW(hwnd, &mut buffer) };
        if count <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buffer[..count as usize])
            .chars()
            .take(MAX_WINDOW_TITLE_CHARS)
            .collect()
    }

    fn ensure_same_safe_user(target_process_id: u32) -> Result<(), &'static str> {
        let current = unsafe { GetCurrentProcess() };
        let current_token = open_token(current)?;
        let target_process = open_process(target_process_id)?;
        let target_token = open_token(target_process.0)?;
        let current_sid_storage = token_info(current_token.0, TokenUser, 2048)?;
        let target_sid_storage = token_info(target_token.0, TokenUser, 2048)?;
        let current_sid = token_user_sid(&current_sid_storage)?;
        let target_sid = token_user_sid(&target_sid_storage)?;
        if let Err(error) = unsafe { EqualSid(current_sid, target_sid) } {
            return Err(if error.code().0 == 0 {
                "WINDOW_USER_MISMATCH"
            } else {
                "WINDOW_TOKEN_COMPARE_FAILED"
            });
        }
        for access_handle in [current_token.0, target_token.0] {
            if token_flag(access_handle, TokenUIAccess)? {
                return Err("ELEVATED_WINDOW_BLOCKED");
            }
            if token_integrity(access_handle)? >= 0x3000 {
                return Err("ELEVATED_WINDOW_BLOCKED");
            }
        }
        Ok(())
    }

    fn open_token(process: HANDLE) -> Result<OwnedHandle, &'static str> {
        let mut access_handle = HANDLE::default();
        unsafe {
            OpenProcessToken(process, TOKEN_QUERY, &mut access_handle)
                .map_err(|_| "WINDOW_TOKEN_OPEN_FAILED")?;
        }
        if access_handle.is_invalid() {
            return Err("WINDOW_TOKEN_OPEN_FAILED");
        }
        Ok(OwnedHandle(access_handle))
    }

    fn token_user_sid(storage: &[usize]) -> Result<PSID, &'static str> {
        let user = unsafe { &*(storage.as_ptr() as *const TOKEN_USER) };
        if user.User.Sid.0.is_null() {
            return Err("WINDOW_TOKEN_USER_INFO_FAILED");
        }
        Ok(user.User.Sid)
    }

    fn token_flag(
        access_handle: HANDLE,
        kind: windows::Win32::Security::TOKEN_INFORMATION_CLASS,
    ) -> Result<bool, &'static str> {
        let storage = token_info(access_handle, kind, 8)?;
        Ok(unsafe { *(storage.as_ptr() as *const u32) != 0 })
    }

    fn token_integrity(access_handle: HANDLE) -> Result<u32, &'static str> {
        let storage = token_info(access_handle, TokenIntegrityLevel, 2048)?;
        let label = unsafe { &*(storage.as_ptr() as *const TOKEN_MANDATORY_LABEL) };
        let sid = label.Label.Sid;
        if sid.0.is_null() {
            return Err("WINDOW_TOKEN_INTEGRITY_FAILED");
        }
        let count = unsafe { GetSidSubAuthorityCount(sid) };
        if count.is_null() || unsafe { *count } == 0 {
            return Err("WINDOW_TOKEN_INTEGRITY_FAILED");
        }
        let rid = unsafe { GetSidSubAuthority(sid, (*count - 1) as u32) };
        if rid.is_null() {
            return Err("WINDOW_TOKEN_INTEGRITY_FAILED");
        }
        Ok(unsafe { *rid })
    }

    fn token_info(
        access_handle: HANDLE,
        kind: windows::Win32::Security::TOKEN_INFORMATION_CLASS,
        bytes: usize,
    ) -> Result<Vec<usize>, &'static str> {
        let words = bytes.div_ceil(std::mem::size_of::<usize>());
        let mut storage = vec![0usize; words];
        let mut returned = 0u32;
        unsafe {
            GetTokenInformation(
                access_handle,
                kind,
                Some(storage.as_mut_ptr() as *mut _),
                (storage.len() * std::mem::size_of::<usize>()) as u32,
                &mut returned,
            )
            .map_err(|_| match kind.0 {
                1 => "WINDOW_TOKEN_USER_INFO_FAILED",
                25 => "WINDOW_TOKEN_INTEGRITY_FAILED",
                26 => "WINDOW_TOKEN_UIACCESS_FAILED",
                _ => "WINDOW_TOKEN_UNAVAILABLE",
            })?;
        }
        if returned as usize > storage.len() * std::mem::size_of::<usize>() {
            return Err("WINDOW_TOKEN_INFO_SIZE_INVALID");
        }
        Ok(storage)
    }

    fn ensure_interactive_unlocked_session() -> Result<u32, &'static str> {
        let mut session_id = 0u32;
        unsafe {
            ProcessIdToSessionId(GetCurrentProcessId(), &mut session_id)
                .map_err(|_| "INTERACTIVE_SESSION_UNAVAILABLE")?;
        }
        if session_id == 0 {
            return Err("INTERACTIVE_SESSION_UNAVAILABLE");
        }
        let mut raw = windows::core::PWSTR::null();
        let mut bytes = 0u32;
        unsafe {
            WTSQuerySessionInformationW(None, session_id, WTSSessionInfoEx, &mut raw, &mut bytes)
                .map_err(|_| "INTERACTIVE_SESSION_UNAVAILABLE")?;
        }
        if raw.is_null() || bytes < std::mem::size_of::<WTSINFOEX_LEVEL_W>() as u32 {
            return Err("INTERACTIVE_SESSION_UNAVAILABLE");
        }
        let status = unsafe {
            let info = &*(raw.0 as *const windows::Win32::System::RemoteDesktop::WTSINFOEXW);
            if info.Level != 1 {
                None
            } else {
                let level = info.Data.WTSInfoExLevel1;
                Some((level.SessionId, level.SessionState, level.SessionFlags))
            }
        };
        unsafe {
            WTSFreeMemory(raw.0 as *mut _);
        }
        let Some((reported_session, state, flags)) = status else {
            return Err("INTERACTIVE_SESSION_UNAVAILABLE");
        };
        if reported_session != session_id
            || state != WTSActive
            || flags != WTS_SESSIONSTATE_UNLOCK as i32
        {
            return Err("INTERACTIVE_SESSION_LOCKED");
        }
        let desktop = unsafe {
            OpenInputDesktop(
                DESKTOP_CONTROL_FLAGS(0),
                false,
                DESKTOP_ACCESS_FLAGS(DESKTOP_READOBJECTS.0),
            )
            .map_err(|_| "INTERACTIVE_DESKTOP_UNAVAILABLE")?
        };
        let desktop = OwnedDesktop(desktop);
        if desktop_name(HANDLE(desktop.0.0))?.to_ascii_lowercase() != "default" {
            return Err("INTERACTIVE_DESKTOP_LOCKED");
        }
        Ok(session_id)
    }

    fn ensure_window_desktop(thread_id: u32) -> Result<(), &'static str> {
        let handle =
            unsafe { GetThreadDesktop(thread_id).map_err(|_| "INTERACTIVE_DESKTOP_UNAVAILABLE")? };
        if desktop_name(HANDLE(handle.0))?.to_ascii_lowercase() != "default" {
            return Err("INTERACTIVE_DESKTOP_LOCKED");
        }
        Ok(())
    }

    fn desktop_name(handle: HANDLE) -> Result<String, &'static str> {
        let mut buffer = [0u16; 128];
        let mut bytes = 0u32;
        unsafe {
            GetUserObjectInformationW(
                handle,
                UOI_NAME,
                Some(buffer.as_mut_ptr() as *mut _),
                (buffer.len() * 2) as u32,
                Some(&mut bytes),
            )
            .map_err(|_| "INTERACTIVE_DESKTOP_UNAVAILABLE")?;
        }
        let count = (bytes as usize / 2).saturating_sub(1).min(buffer.len());
        String::from_utf16(&buffer[..count]).map_err(|_| "INTERACTIVE_DESKTOP_UNAVAILABLE")
    }

    fn inspect_window(
        identity: &WindowIdentity,
        current_session: u32,
    ) -> Result<Value, &'static str> {
        if identity.hwnd.is_empty() || identity.hwnd.len() > 20 || identity.creation_time.len() > 20
        {
            return Err("INVALID_TARGET");
        }
        let raw = identity
            .hwnd
            .parse::<usize>()
            .map_err(|_| "INVALID_TARGET")?;
        let hwnd = HWND(raw as *mut std::ffi::c_void);
        let thread_id = unsafe { GetWindowThreadProcessId(hwnd, None) };
        if thread_id == 0 {
            return Err("WINDOW_NOT_AVAILABLE");
        }
        validate_window(
            hwnd,
            identity.process_id,
            thread_id,
            Some(identity),
            current_session,
        )?;
        let _com = ComApartment::initialize()?;
        let automation: IUIAutomation = unsafe {
            CoCreateInstance(&CUIAutomation, None, CLSCTX_ALL).map_err(|_| "UIA_COM_UNAVAILABLE")?
        };
        if let Ok(automation2) =
            automation.cast::<windows::Win32::UI::Accessibility::IUIAutomation2>()
        {
            unsafe {
                let _ = automation2.SetAutoSetFocus(false);
                let _ = automation2.SetConnectionTimeout(1000);
                let _ = automation2.SetTransactionTimeout(1000);
            }
        }
        let root: IUIAutomationElement = unsafe {
            automation
                .ElementFromHandle(hwnd)
                .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
        };
        if unsafe { root.CurrentProcessId() }.map_err(|_| "UIA_ELEMENT_UNAVAILABLE")? as u32
            != identity.process_id
        {
            return Err("WINDOW_IDENTITY_CHANGED");
        }
        let walker: IUIAutomationTreeWalker = unsafe {
            automation
                .ControlViewWalker()
                .map_err(|_| "UIA_WALKER_UNAVAILABLE")?
        };
        let deadline = Instant::now() + INTERNAL_DEADLINE;
        let mut nodes = Vec::new();
        let mut visited = 0usize;
        let mut truncated = false;
        walk_tree(
            &walker,
            &root,
            identity.process_id,
            0,
            &deadline,
            &mut visited,
            &mut nodes,
            &mut truncated,
        )?;
        // Revalidate after UIA reads in case the HWND was reused while a provider call was in flight.
        validate_window(
            hwnd,
            identity.process_id,
            thread_id,
            Some(identity),
            current_session,
        )?;
        Ok(json!({ "nodes": nodes, "visited": visited, "truncated": truncated }))
    }

    fn perform_action(
        identity: &WindowIdentity,
        action: &Action,
        current_session: u32,
    ) -> Result<Value, &'static str> {
        validate_action(action)?;
        let raw = identity
            .hwnd
            .parse::<usize>()
            .map_err(|_| "INVALID_TARGET")?;
        let hwnd = HWND(raw as *mut std::ffi::c_void);
        let thread_id = unsafe { GetWindowThreadProcessId(hwnd, None) };
        if thread_id == 0 {
            return Err("WINDOW_NOT_AVAILABLE");
        }
        validate_window(
            hwnd,
            identity.process_id,
            thread_id,
            Some(identity),
            current_session,
        )?;
        wait_for_target_foreground(hwnd, thread_id, identity, current_session)?;

        let _com = ComApartment::initialize()?;
        let automation: IUIAutomation = unsafe {
            CoCreateInstance(&CUIAutomation, None, CLSCTX_ALL).map_err(|_| "UIA_COM_UNAVAILABLE")?
        };
        if let Ok(automation2) =
            automation.cast::<windows::Win32::UI::Accessibility::IUIAutomation2>()
        {
            unsafe {
                let _ = automation2.SetAutoSetFocus(false);
                let _ = automation2.SetConnectionTimeout(1000);
                let _ = automation2.SetTransactionTimeout(1000);
            }
        }
        let root: IUIAutomationElement = unsafe {
            automation
                .ElementFromHandle(hwnd)
                .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
        };
        if unsafe { root.CurrentProcessId() }.map_err(|_| "UIA_ELEMENT_UNAVAILABLE")? as u32
            != identity.process_id
        {
            return Err("WINDOW_IDENTITY_CHANGED");
        }
        let walker: IUIAutomationTreeWalker = unsafe {
            automation
                .ControlViewWalker()
                .map_err(|_| "UIA_WALKER_UNAVAILABLE")?
        };
        let deadline = Instant::now() + INTERNAL_DEADLINE;
        let mut visited = 0usize;
        let mut selected = None;
        find_action_element(
            &walker,
            &root,
            identity.process_id,
            action,
            0,
            &deadline,
            &mut visited,
            &mut selected,
        )?;
        let element = selected.ok_or("UIA_ACTION_ELEMENT_NOT_FOUND")?;

        match action.kind.as_str() {
            "set-value" => {
                let value = action.value.as_deref().ok_or("INVALID_REQUEST")?;
                let value_units = value.encode_utf16().count();
                if value_units == 0 || value_units > MAX_ACTION_VALUE_UNITS || value.contains('\0')
                {
                    return Err("INVALID_REQUEST");
                }
                validate_target_before_action(hwnd, thread_id, identity, current_session)?;
                validate_selected_control(&element, identity.process_id, action)?;
                let value_pattern: Result<IUIAutomationValuePattern, _> = unsafe {
                    element.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                };
                let action_result = if let Ok(pattern) = value_pattern {
                    if unsafe { pattern.CurrentIsReadOnly() }
                        .map_err(|_| "UIA_ACTION_FAILED")?
                        .as_bool()
                    {
                        return Err("UIA_ACTION_VALUE_READ_ONLY");
                    }
                    let bstr = BSTR::from(value);
                    unsafe { pattern.SetValue(&bstr) }
                } else if action.control_type == 50030 {
                    let pattern: IUIAutomationLegacyIAccessiblePattern = unsafe {
                        element
                            .GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(
                                UIA_LegacyIAccessiblePatternId,
                            )
                            .map_err(|_| "UIA_ACTION_NOT_SUPPORTED")?
                    };
                    const STATE_SYSTEM_READONLY: u32 = 0x0000_0040;
                    if unsafe { pattern.CurrentState() }.map_err(|_| "UIA_ACTION_FAILED")?
                        & STATE_SYSTEM_READONLY
                        != 0
                    {
                        return Err("UIA_ACTION_VALUE_READ_ONLY");
                    }
                    let wide: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
                    unsafe { pattern.SetValue(PCWSTR(wide.as_ptr())) }
                } else {
                    return Err("UIA_ACTION_NOT_SUPPORTED");
                };
                if action_result.is_err() {
                    return Err("UIA_ACTION_OUTCOME_UNKNOWN");
                }
                if validate_target_before_action(hwnd, thread_id, identity, current_session)
                    .is_err()
                {
                    return Err("UIA_ACTION_OUTCOME_UNKNOWN");
                }
            }
            "invoke" => {
                let pattern: IUIAutomationInvokePattern = unsafe {
                    element
                        .GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)
                        .map_err(|_| "UIA_ACTION_NOT_SUPPORTED")?
                };
                validate_target_before_action(hwnd, thread_id, identity, current_session)?;
                validate_selected_control(&element, identity.process_id, action)?;
                if unsafe { pattern.Invoke() }.is_err() {
                    return Err("UIA_ACTION_OUTCOME_UNKNOWN");
                }
                if validate_target_before_action(hwnd, thread_id, identity, current_session)
                    .is_err()
                {
                    return Err("UIA_ACTION_OUTCOME_UNKNOWN");
                }
            }
            "toggle" => {
                let pattern: IUIAutomationTogglePattern = unsafe {
                    element
                        .GetCurrentPatternAs(UIA_TogglePatternId)
                        .map_err(|_| "UIA_ACTION_NOT_SUPPORTED")?
                };
                validate_target_before_action(hwnd, thread_id, identity, current_session)?;
                validate_selected_control(&element, identity.process_id, action)?;
                let state = unsafe { pattern.CurrentToggleState() }
                    .map_err(|_| "UIA_ACTION_FAILED")?
                    .0;
                if Some(state) != action.expected_state {
                    return Err("UIA_ACTION_STATE_CHANGED");
                }
                if unsafe { pattern.Toggle() }.is_err()
                    || validate_target_before_action(hwnd, thread_id, identity, current_session)
                        .is_err()
                {
                    return Err("UIA_ACTION_OUTCOME_UNKNOWN");
                }
            }
            "select" => {
                let pattern: IUIAutomationSelectionItemPattern = unsafe {
                    element
                        .GetCurrentPatternAs(UIA_SelectionItemPatternId)
                        .map_err(|_| "UIA_ACTION_NOT_SUPPORTED")?
                };
                validate_target_before_action(hwnd, thread_id, identity, current_session)?;
                validate_selected_control(&element, identity.process_id, action)?;
                let selected = unsafe { pattern.CurrentIsSelected() }
                    .map_err(|_| "UIA_ACTION_FAILED")?
                    .as_bool();
                if Some(selected) != action.expected_selected {
                    return Err("UIA_ACTION_STATE_CHANGED");
                }
                if unsafe { pattern.Select() }.is_err()
                    || validate_target_before_action(hwnd, thread_id, identity, current_session)
                        .is_err()
                {
                    return Err("UIA_ACTION_OUTCOME_UNKNOWN");
                }
            }
            _ => return Err("INVALID_OPERATION"),
        }
        Ok(json!({ "kind": action.kind, "performed": true }))
    }

    fn validate_action(action: &Action) -> Result<(), &'static str> {
        if action.automation_id.encode_utf16().count() > MAX_AUTOMATION_ID_CHARS
            || action
                .automation_id
                .chars()
                .any(|character| character.is_control())
            || action.expected_name.encode_utf16().count() > MAX_CONTROL_NAME_CHARS
            || action
                .expected_name
                .chars()
                .any(|character| character.is_control())
            || action.expected_bounds.right <= action.expected_bounds.left
            || action.expected_bounds.bottom <= action.expected_bounds.top
        {
            return Err("INVALID_REQUEST");
        }
        match action.kind.as_str() {
            "set-value"
                if matches!(action.control_type, 50004 | 50030)
                    && action.value.is_some()
                    && action.expected_state.is_none()
                    && action.expected_selected.is_none() =>
            {
                Ok(())
            }
            "invoke"
                if matches!(action.control_type, 50000 | 50011)
                    && action.value.is_none()
                    && action.expected_state.is_none()
                    && action.expected_selected.is_none()
                    && !action.expected_name.is_empty() =>
            {
                Ok(())
            }
            "toggle"
                if action.control_type == 50002
                    && matches!(action.expected_state, Some(0 | 1))
                    && action.expected_selected.is_none()
                    && action.value.is_none()
                    && !action.expected_name.is_empty() =>
            {
                Ok(())
            }
            "select"
                if action.control_type == 50013
                    && action.expected_selected == Some(false)
                    && action.expected_state.is_none()
                    && action.value.is_none()
                    && !action.expected_name.is_empty() =>
            {
                Ok(())
            }
            "set-value" | "invoke" | "toggle" | "select" => Err("INVALID_REQUEST"),
            _ => Err("INVALID_OPERATION"),
        }
    }

    fn wait_for_target_foreground(
        hwnd: HWND,
        thread_id: u32,
        identity: &WindowIdentity,
        current_session: u32,
    ) -> Result<(), &'static str> {
        let deadline = Instant::now() + FOREGROUND_WAIT;
        loop {
            if ensure_interactive_unlocked_session()? != current_session {
                return Err("WINDOW_SESSION_MISMATCH");
            }
            validate_window(
                hwnd,
                identity.process_id,
                thread_id,
                Some(identity),
                current_session,
            )?;
            if unsafe { GetForegroundWindow() } == hwnd {
                return Ok(());
            }
            if Instant::now() >= deadline {
                return Err("UIA_ACTION_FOREGROUND_TIMEOUT");
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    fn validate_target_before_action(
        hwnd: HWND,
        thread_id: u32,
        identity: &WindowIdentity,
        current_session: u32,
    ) -> Result<(), &'static str> {
        validate_window(
            hwnd,
            identity.process_id,
            thread_id,
            Some(identity),
            current_session,
        )?;
        if unsafe { GetForegroundWindow() } != hwnd {
            return Err("FOREGROUND_WINDOW_MISMATCH");
        }
        Ok(())
    }

    fn find_action_element(
        walker: &IUIAutomationTreeWalker,
        element: &IUIAutomationElement,
        expected_pid: u32,
        action: &Action,
        depth: usize,
        deadline: &Instant,
        visited: &mut usize,
        selected: &mut Option<IUIAutomationElement>,
    ) -> Result<(), &'static str> {
        if Instant::now() > *deadline {
            return Err("UIA_DEADLINE_EXCEEDED");
        }
        if *visited >= MAX_TREE_NODES {
            return Err("UIA_ACTION_SELECTOR_AMBIGUOUS");
        }
        *visited += 1;
        let process_id =
            unsafe { element.CurrentProcessId() }.map_err(|_| "UIA_ELEMENT_UNAVAILABLE")? as u32;
        if process_id != expected_pid {
            return Ok(());
        }
        let control_type = unsafe { element.CurrentControlType() }
            .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
            .0;
        let automation_id =
            unsafe { element.CurrentAutomationId() }.map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?;
        let is_password = unsafe { element.CurrentIsPassword() }
            .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
            .as_bool();
        if control_type == action.control_type
            && automation_id.to_string() == action.automation_id
            && is_password
        {
            return Err("UIA_PASSWORD_CONTROL_BLOCKED");
        }
        let current_name = if !is_password
            && matches!(control_type, 50000 | 50002 | 50004 | 50011 | 50013 | 50030)
        {
            unsafe { element.CurrentName() }
                .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
                .to_string()
        } else {
            String::new()
        };
        let bounds =
            unsafe { element.CurrentBoundingRectangle() }.map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?;
        if control_type == action.control_type
            && automation_id.to_string() == action.automation_id
            && current_name == action.expected_name
            && bounds_match(bounds, &action.expected_bounds)
        {
            if !unsafe { element.CurrentIsEnabled() }
                .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
                .as_bool()
            {
                return Err("UIA_ACTION_ELEMENT_DISABLED");
            }
            if selected.is_some() {
                return Err("UIA_ACTION_SELECTOR_AMBIGUOUS");
            }
            *selected = Some(element.clone());
        }
        let mut child = match unsafe { walker.GetFirstChildElement(element) } {
            Ok(value) => Some(value),
            Err(error) if error.code().0 == 0 => None,
            Err(_) => return Err("UIA_TREE_UNAVAILABLE"),
        };
        if depth >= MAX_TREE_DEPTH {
            if child.is_some() {
                return Err("UIA_ACTION_SELECTOR_AMBIGUOUS");
            }
            return Ok(());
        }
        while let Some(current) = child {
            if Instant::now() > *deadline || *visited >= MAX_TREE_NODES {
                return Err("UIA_ACTION_SELECTOR_AMBIGUOUS");
            }
            find_action_element(
                walker,
                &current,
                expected_pid,
                action,
                depth + 1,
                deadline,
                visited,
                selected,
            )?;
            child = match unsafe { walker.GetNextSiblingElement(&current) } {
                Ok(value) => Some(value),
                Err(error) if error.code().0 == 0 => None,
                Err(_) => return Err("UIA_TREE_UNAVAILABLE"),
            };
        }
        Ok(())
    }

    fn validate_selected_control(
        element: &IUIAutomationElement,
        expected_pid: u32,
        action: &Action,
    ) -> Result<(), &'static str> {
        if unsafe { element.CurrentProcessId() }.map_err(|_| "UIA_ELEMENT_UNAVAILABLE")? as u32
            != expected_pid
            || unsafe { element.CurrentControlType() }
                .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
                .0
                != action.control_type
            || unsafe { element.CurrentAutomationId() }
                .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
                .to_string()
                != action.automation_id
            || unsafe { element.CurrentName() }
                .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
                .to_string()
                != action.expected_name
            || !bounds_match(
                unsafe { element.CurrentBoundingRectangle() }
                    .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?,
                &action.expected_bounds,
            )
        {
            return Err("UIA_ACTION_ELEMENT_NOT_FOUND");
        }
        if unsafe { element.CurrentIsPassword() }
            .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
            .as_bool()
        {
            return Err("UIA_PASSWORD_CONTROL_BLOCKED");
        }
        if !unsafe { element.CurrentIsEnabled() }
            .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
            .as_bool()
        {
            return Err("UIA_ACTION_ELEMENT_DISABLED");
        }
        Ok(())
    }

    fn bounds_match(rect: RECT, expected: &ActionBounds) -> bool {
        rect.left == expected.left
            && rect.top == expected.top
            && rect.right == expected.right
            && rect.bottom == expected.bottom
    }

    fn walk_tree(
        walker: &IUIAutomationTreeWalker,
        element: &IUIAutomationElement,
        expected_pid: u32,
        depth: usize,
        deadline: &Instant,
        visited: &mut usize,
        nodes: &mut Vec<Value>,
        truncated: &mut bool,
    ) -> Result<(), &'static str> {
        if Instant::now() > *deadline {
            return Err("UIA_DEADLINE_EXCEEDED");
        }
        if *visited >= MAX_TREE_NODES || nodes.len() >= MAX_TREE_NODES {
            *truncated = true;
            return Ok(());
        }
        *visited += 1;
        let process_id =
            unsafe { element.CurrentProcessId() }.map_err(|_| "UIA_ELEMENT_UNAVAILABLE")? as u32;
        if process_id != expected_pid {
            // A hosted subtree can contain sensitive controls. Do not inspect foreign
            // process data, and do not describe the resulting tree as complete.
            *truncated = true;
            return Ok(());
        }
        let control_type = unsafe { element.CurrentControlType() }
            .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
            .0;
        let automation_id =
            unsafe { element.CurrentAutomationId() }.map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?;
        let bounds: RECT =
            unsafe { element.CurrentBoundingRectangle() }.map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?;
        let focused = unsafe { element.CurrentHasKeyboardFocus() }
            .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
            .as_bool();
        let is_password = unsafe { element.CurrentIsPassword() }
            .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
            .as_bool();
        let safe_id = if is_password {
            String::new()
        } else {
            String::from_utf16_lossy(
                automation_id
                    .iter()
                    .take(MAX_AUTOMATION_ID_CHARS)
                    .copied()
                    .collect::<Vec<_>>()
                    .as_slice(),
            )
        };
        let name = if is_password
            || !matches!(
                control_type,
                50000 | 50002 | 50004 | 50010 | 50011 | 50013 | 50030
            ) {
            String::new()
        } else {
            let raw_name = unsafe { element.CurrentName() }
                .map_err(|_| "UIA_ELEMENT_UNAVAILABLE")?
                .to_string();
            let mut safe_name = String::new();
            for character in raw_name.chars().filter(|character| !character.is_control()) {
                if safe_name.encode_utf16().count() + character.len_utf16() > MAX_CONTROL_NAME_CHARS
                {
                    break;
                }
                safe_name.push(character);
            }
            safe_name
        };
        let mut node = json!({
            "depth": depth,
            "processId": process_id,
            "controlType": control_type,
            "automationId": safe_id,
            "name": name,

            "focused": focused,
            "bounds": { "left": bounds.left, "top": bounds.top, "right": bounds.right, "bottom": bounds.bottom }
        });
        node["password"] = json!(is_password);
        if !is_password && control_type == 50002 {
            if let Ok(pattern) = unsafe {
                element.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId)
            } {
                if let Ok(state) = unsafe { pattern.CurrentToggleState() } {
                    if (0..=2).contains(&state.0) {
                        node["toggleState"] = json!(state.0);
                    }
                }
            }
        }
        if !is_password && control_type == 50013 {
            if let Ok(pattern) = unsafe {
                element.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(
                    UIA_SelectionItemPatternId,
                )
            } {
                if let Ok(selected) = unsafe { pattern.CurrentIsSelected() } {
                    node["selected"] = json!(selected.as_bool());
                }
            }
        }
        nodes.push(node);
        let mut child = match unsafe { walker.GetFirstChildElement(element) } {
            Ok(value) => Some(value),
            Err(error) if error.code().0 == 0 => None,
            Err(_) => return Err("UIA_TREE_UNAVAILABLE"),
        };
        if depth >= MAX_TREE_DEPTH {
            *truncated |= child.is_some();
            return Ok(());
        }
        while let Some(current) = child {
            if Instant::now() > *deadline {
                return Err("UIA_DEADLINE_EXCEEDED");
            }
            if *visited >= MAX_TREE_NODES || nodes.len() >= MAX_TREE_NODES {
                *truncated = true;
                break;
            }
            walk_tree(
                walker,
                &current,
                expected_pid,
                depth + 1,
                deadline,
                visited,
                nodes,
                truncated,
            )?;
            if Instant::now() > *deadline {
                return Err("UIA_DEADLINE_EXCEEDED");
            }
            child = match unsafe { walker.GetNextSiblingElement(&current) } {
                Ok(value) => Some(value),
                Err(error) if error.code().0 == 0 => None,
                Err(_) => return Err("UIA_TREE_UNAVAILABLE"),
            };
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protocol_requires_private_parent_authentication_and_rejects_unknown_fields() {
        let bad = br#"{"protocol":1,"capability":"short","operation":"enumerate"}"#;
        let request: Request = serde_json::from_slice(bad).unwrap();
        assert_eq!(
            run(request, &[0u8; 32]).error,
            Some("AUTHENTICATION_FAILED")
        );
        assert!(capability_matches(&"00".repeat(32), &[0u8; 32]));
        assert!(!capability_matches(&"00".repeat(32), &[1u8; 32]));
        assert!(serde_json::from_slice::<Request>(br#"{"protocol":1,"capability":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","operation":"enumerate","extra":true}"#).is_err());
    }

    #[test]
    fn action_protocol_accepts_the_typed_camel_case_contract() {
        let request = br#"{"protocol":1,"capability":"0000000000000000000000000000000000000000000000000000000000000000","operation":"act","target":{"hwnd":"1","process_id":2,"creation_time":"3","session_id":1},"action":{"kind":"set-value","controlType":50030,"automationId":"","expectedName":"Text editor","expectedBounds":{"left":1,"top":2,"right":100,"bottom":200},"value":"local"}}"#;
        let parsed: Request = serde_json::from_slice(request).expect("typed action must parse");
        let action = parsed.action.expect("action must be present");
        assert_eq!(action.control_type, 50030);
        assert_eq!(action.automation_id, "");
        assert_eq!(action.expected_name, "Text editor");
        assert_eq!(action.expected_bounds.right, 100);
        assert_eq!(action.value.as_deref(), Some("local"));
    }

    #[test]
    fn stateful_actions_parse_expected_state_without_accepting_unknown_fields() {
        for action in [
            r#"{"kind":"toggle","controlType":50002,"automationId":"check","expectedName":"Enable","expectedBounds":{"left":1,"top":2,"right":100,"bottom":200},"expectedState":0}"#,
            r#"{"kind":"select","controlType":50013,"automationId":"radio","expectedName":"Option","expectedBounds":{"left":1,"top":2,"right":100,"bottom":200},"expectedSelected":false}"#,
        ] {
            let parsed: Action = serde_json::from_str(action).unwrap();
            assert!(parsed.expected_state.is_some() || parsed.expected_selected.is_some());
        }
        assert!(serde_json::from_str::<Action>(r#"{"kind":"toggle","controlType":50002,"automationId":"check","expectedName":"Enable","expectedBounds":{"left":1,"top":2,"right":100,"bottom":200},"unexpected":0}"#).is_err());
    }

    #[cfg(not(windows))]
    #[test]
    fn non_windows_build_reports_native_capability_as_unsupported() {
        let request: Request = serde_json::from_slice(br#"{"protocol":1,"capability":"0000000000000000000000000000000000000000000000000000000000000000","operation":"enumerate"}"#).unwrap();
        assert_eq!(
            run(request, &[0u8; 32]).error,
            Some("WINDOWS_UIA_UNSUPPORTED")
        );
    }
}
