use std::{
    collections::HashMap,
    ffi::OsStr,
    fmt::Write as FmtWrite,
    mem::{offset_of, size_of},
    os::windows::ffi::OsStrExt,
    path::{Component, Path, Prefix},
    ptr::{null, null_mut},
    slice,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use regex::RegexSet;
use sha2::{Digest, Sha256};
use windows_sys::{
    Wdk::{
        Foundation::{NtClose, OBJECT_ATTRIBUTES},
        Storage::FileSystem::{
            FILE_CREATE, FILE_DIRECTORY_FILE, FILE_DIRECTORY_INFORMATION,
            FILE_INTERNAL_INFORMATION, FILE_NON_DIRECTORY_FILE, FILE_OPEN, FILE_OPEN_IF,
            FILE_OPEN_REPARSE_POINT, FILE_RENAME_INFORMATION, FILE_RENAME_POSIX_SEMANTICS,
            FILE_RENAME_REPLACE_IF_EXISTS, FILE_SYNCHRONOUS_IO_NONALERT,
            FileAttributeTagInformation, FileDirectoryInformation, FileInternalInformation,
            FileIsRemoteDeviceInformation, FileRenameInformationEx, FileStandardInformation,
            NtCreateFile, NtQueryDirectoryFile, NtQueryInformationFile, NtSetInformationFile,
        },
        System::SystemServices::{
            FILE_ATTRIBUTE_TAG_INFORMATION, FILE_IS_REMOTE_DEVICE_INFORMATION,
        },
    },
    Win32::Security::Cryptography::{BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom},
    Win32::{
        Foundation::{
            GetLastError, HANDLE, NTSTATUS, OBJ_CASE_INSENSITIVE, STATUS_NO_MORE_FILES,
            STATUS_OBJECT_NAME_NOT_FOUND, STATUS_OBJECT_PATH_NOT_FOUND, UNICODE_STRING,
            WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT,
        },
        Storage::FileSystem::{
            DELETE, FILE_ADD_FILE, FILE_ADD_SUBDIRECTORY, FILE_ATTRIBUTE_DIRECTORY,
            FILE_ATTRIBUTE_REPARSE_POINT, FILE_DELETE_CHILD, FILE_DISPOSITION_INFO,
            FILE_LIST_DIRECTORY, FILE_READ_ATTRIBUTES, FILE_READ_DATA, FILE_SHARE_DELETE,
            FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_TRAVERSE, FILE_WRITE_DATA, FileDispositionInfo,
            FlushFileBuffers, ReadFile, SYNCHRONIZE, SetFileInformationByHandle, WriteFile,
        },
        System::IO::IO_STATUS_BLOCK,
        System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
    },
};

pub(super) const MAX_READ_BYTES: usize = 1_048_576;
pub(super) const MAX_LIST_ENTRIES: usize = 512;
pub(super) const MAX_SEARCH_FILES: usize = 128;
pub(super) const MAX_SEARCH_FILE_BYTES: usize = 262_144;
pub(super) const MAX_SEARCH_BYTES: usize = 8_388_608;
pub(super) const MAX_SEARCH_MATCHES: usize = 100;
pub(super) const MAX_MUTATION_BYTES: usize = 65_536;
const MAX_ROLLBACKS_PER_ROOT: usize = 32;
const MUTATION_LOCK_TIMEOUT: Duration = Duration::from_secs(30);
const MUTATION_LOCK_POLL_MS: u32 = 50;
const MAX_PATH_UNITS: usize = 32_760;
const MAX_COMPONENT_UNITS: usize = 255;
const DIRECTORY_BUFFER_BYTES: usize = 64 * 1024;
const READ_CHUNK_BYTES: usize = 64 * 1024;
const INDEXED_EXTENSIONS: &[&str] = &[
    ".md",
    ".mdx",
    ".txt",
    ".rst",
    ".adoc",
    ".json",
    ".jsonc",
    ".yaml",
    ".yml",
    ".toml",
    ".ini",
    ".cfg",
    ".conf",
    ".xml",
    ".csv",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".mts",
    ".cts",
    ".py",
    ".rs",
    ".go",
    ".java",
    ".cs",
    ".c",
    ".h",
    ".cpp",
    ".hpp",
    ".sh",
    ".ps1",
    ".bat",
    ".cmd",
    ".css",
    ".scss",
    ".html",
    ".sql",
    ".properties",
    ".gradle",
    ".graphql",
    ".proto",
];
const APPROVED_BASENAMES: &[&str] = &[
    "readme",
    "makefile",
    "dockerfile",
    ".gitignore",
    ".dockerignore",
];
const IGNORED_DIRECTORIES: &[&str] = &[
    ".git",
    ".hg",
    ".svn",
    ".data",
    "node_modules",
    "dist",
    "build",
    "coverage",
    ".next",
    ".turbo",
    "target",
    ".venv",
    "venv",
    "vendor",
    "bin",
    "obj",
    ".cache",
    "tmp",
    "temp",
];
const PRIVATE_NAME_WORDS: &[&str] = &[
    "credential",
    "credentials",
    "secret",
    "secrets",
    "password",
    "token",
    "private",
    "id_rsa",
    "id_ed25519",
];
const PRIVATE_DIRECTORY_WORDS: &[&str] = &[
    "data",
    "ssh",
    "aws",
    "azure",
    "kube",
    "gnupg",
    "secret",
    "secrets",
    "credential",
    "credentials",
    "private",
    "token",
    "tokens",
    "key",
    "keys",
];
const LIKELY_SECRET_PATTERNS: &[&str] = &[
    r"(?i)-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----",
    r"\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{20,})\b",
    r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b",
    r#"(?i)\b(?:authorization\s*[:=]\s*[\"']?\s*)?bearer\s+[A-Za-z0-9._~+/-]+"#,
    r#"(?i)\bauthorization\s*[:=]\s*[\"']?\s*basic\s+[A-Za-z0-9+/=]+"#,
    r#"(?i)\b(?:api[_-]?(?:key|token)|(?:access|refresh)[_-]?token|token|secret|password|client[_-]?secret)\b[\"']?\s*[:=]\s*[\"']?(?:bearer\s+)?[^\s\"'`,;]+"#,
];
static LIKELY_SECRET_REGEX: OnceLock<Option<RegexSet>> = OnceLock::new();

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum FsError {
    InvalidPath,
    UnsupportedRoot,
    ReparsePoint,
    NotDirectory,
    NotFile,
    PathNotFound,
    RemoteRoot,
    HardLinkedFile,
    WriteUnavailable,
    RootIdentityMismatch,
    LimitExceeded,
    Cancelled,
    PreconditionFailed,
    PrivatePath,
    PrivateContent,
    NotUtf8,
    RollbackNotFound,
    InvalidHash,
    Io,
}

impl FsError {
    pub(super) fn code(self) -> &'static str {
        match self {
            Self::InvalidPath => "INVALID_WORKSPACE_PATH",
            Self::UnsupportedRoot => "UNSUPPORTED_WORKSPACE_ROOT",
            Self::ReparsePoint => "WORKSPACE_REPARSE_POINT_REJECTED",
            Self::NotDirectory => "WORKSPACE_NOT_DIRECTORY",
            Self::NotFile => "WORKSPACE_NOT_FILE",
            Self::PathNotFound => "WORKSPACE_PATH_NOT_FOUND",
            Self::RemoteRoot => "WORKSPACE_REMOTE_ROOT_REJECTED",
            Self::HardLinkedFile => "WORKSPACE_HARD_LINK_REJECTED",
            Self::WriteUnavailable => "WORKSPACE_WRITE_UNAVAILABLE",
            Self::RootIdentityMismatch => "WORKSPACE_ROOT_CHANGED",
            Self::LimitExceeded => "WORKSPACE_LIMIT_EXCEEDED",
            Self::Cancelled => "WORKSPACE_OPERATION_CANCELLED",
            Self::PreconditionFailed => "WORKSPACE_PATCH_PRECONDITION_FAILED",
            Self::PrivatePath => "WORKSPACE_PRIVATE_PATH_REJECTED",
            Self::PrivateContent => "WORKSPACE_PRIVATE_CONTENT_REJECTED",
            Self::NotUtf8 => "WORKSPACE_NOT_UTF8",
            Self::RollbackNotFound => "WORKSPACE_ROLLBACK_NOT_FOUND",
            Self::InvalidHash => "INVALID_SHA256",
            Self::Io => "WORKSPACE_FILESYSTEM_UNAVAILABLE",
        }
    }
}

pub(super) type FsResult<T> = Result<T, FsError>;
pub(super) type ComponentHook = Option<Box<dyn FnMut(&str)>>;
type SearchHook = Option<Box<dyn FnMut()>>;

#[derive(Clone)]
pub(super) struct Cancellation {
    cancelled: Arc<AtomicBool>,
}

impl Cancellation {
    pub(super) fn new() -> Self {
        Self {
            cancelled: Arc::new(AtomicBool::new(false)),
        }
    }

    pub(super) fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
    }

    fn check(&self) -> FsResult<()> {
        if self.cancelled.load(Ordering::Acquire) {
            Err(FsError::Cancelled)
        } else {
            Ok(())
        }
    }
}

struct OwnedHandle(HANDLE);

impl OwnedHandle {
    fn raw(&self) -> HANDLE {
        self.0
    }
}

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: This wrapper uniquely owns the valid handle returned by NtCreateFile.
            unsafe {
                NtClose(self.0);
            }
            self.0 = null_mut();
        }
    }
}

// SAFETY: The root handle is used only as NtCreateFile's immutable RootDirectory capability.
// Each list/read operation opens a distinct child handle, so no shared file-position state exists.
unsafe impl Send for OwnedHandle {}
// SAFETY: Concurrent child opens relative to one held directory handle do not mutate that handle.
unsafe impl Sync for OwnedHandle {}

struct DirectoryLease {
    raw: HANDLE,
    _owned: Option<OwnedHandle>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct DirectoryEntry {
    pub(super) name: String,
    pub(super) kind: &'static str,
    pub(super) size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirectoryPage {
    pub(super) entries: Vec<DirectoryEntry>,
    pub(super) truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct SearchMatch {
    pub(super) path: String,
    pub(super) line: u32,
    pub(super) excerpt: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchPage {
    pub(super) matches: Vec<SearchMatch>,
    pub(super) files_scanned: u32,
    pub(super) bytes_scanned: u64,
    pub(super) truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReplaceOutcome {
    pub(super) original_sha256: String,
    pub(super) updated_sha256: String,
    pub(super) rollback_id: Option<String>,
}

#[derive(Clone)]
struct RollbackRecord {
    relative_path: String,
    original_content: Vec<u8>,
    original_sha256: String,
    proposed_sha256: String,
}

pub(super) struct WorkspaceCapability {
    root: OwnedHandle,
    root_drive: u8,
    root_components: Vec<String>,
    mutation_lock: Mutex<()>,
    rollbacks: Mutex<HashMap<String, RollbackRecord>>,
}

impl WorkspaceCapability {
    pub(super) fn open(
        absolute_root: &str,
        expected_device: &str,
        expected_inode: &str,
    ) -> FsResult<Self> {
        let expected_device = expected_device
            .parse::<u64>()
            .map_err(|_| FsError::RootIdentityMismatch)?;
        let expected_inode = expected_inode
            .parse::<u64>()
            .map_err(|_| FsError::RootIdentityMismatch)?;
        let (drive, components) = absolute_drive_components(absolute_root)?;
        let volume_path = format!("\\??\\{}:\\", drive as char);
        let volume_handle = nt_open(
            null_mut(),
            &wide_string(&volume_path)?,
            directory_access(),
            true,
        )?;
        validate_directory(volume_handle.raw())?;
        if query_remote(volume_handle.raw())? {
            return Err(FsError::RemoteRoot);
        }
        let mut current = volume_handle;
        for component in &components {
            let next = open_directory_component(current.raw(), component, true)?;
            current = next;
        }
        let root = current;
        let (actual_device, actual_inode) = query_handle_identity(root.raw())?;
        if u64::from(actual_device) != expected_device || actual_inode != expected_inode {
            return Err(FsError::RootIdentityMismatch);
        }
        Ok(Self {
            root,
            root_drive: drive,
            root_components: components,
            mutation_lock: Mutex::new(()),
            rollbacks: Mutex::new(HashMap::new()),
        })
    }

    pub(super) fn read_file(
        &self,
        relative_path: &str,
        max_bytes: usize,
        cancellation: &Cancellation,
    ) -> FsResult<Vec<u8>> {
        self.read_file_with_hook(relative_path, max_bytes, cancellation, None)
    }

    pub(super) fn read_file_with_hook(
        &self,
        relative_path: &str,
        max_bytes: usize,
        cancellation: &Cancellation,
        after_component: ComponentHook,
    ) -> FsResult<Vec<u8>> {
        if max_bytes == 0 || max_bytes > MAX_READ_BYTES {
            return Err(FsError::LimitExceeded);
        }
        let components = relative_components(relative_path, false)?;
        cancellation.check()?;
        let (parent, final_component) = components.split_at(components.len() - 1);
        let parent = self.directory_lease(parent, cancellation, after_component)?;
        cancellation.check()?;
        let file = open_file_component(parent.raw, &final_component[0])?;
        read_open_file(file.raw(), max_bytes, cancellation)
    }

    pub(super) fn list_directory(
        &self,
        relative_path: &str,
        max_entries: usize,
        cancellation: &Cancellation,
    ) -> FsResult<DirectoryPage> {
        if max_entries == 0 {
            return Err(FsError::LimitExceeded);
        }
        let limit = max_entries.min(MAX_LIST_ENTRIES);
        let components = relative_components(relative_path, true)?;
        let directory = self.directory_lease(&components, cancellation, None)?;
        enumerate_directory(directory.raw, limit, cancellation)
    }

    pub(super) fn replace_file(
        &self,
        relative_path: &str,
        expected_sha256: &str,
        replacement: &[u8],
        cancellation: &Cancellation,
    ) -> FsResult<ReplaceOutcome> {
        validate_sha256(expected_sha256)?;
        validate_replacement(replacement)?;
        let components = relative_components(relative_path, false)?;
        validate_mutation_path(&components)?;
        cancellation.check()?;

        let _mutation = self.mutation_lock.lock().map_err(|_| FsError::Io)?;
        let mut rollbacks = self.rollbacks.lock().map_err(|_| FsError::Io)?;
        if rollbacks.len() >= MAX_ROLLBACKS_PER_ROOT {
            return Err(FsError::LimitExceeded);
        }
        let rollback_id = random_hex_token()?;
        let relative_path = components.join("\\");
        let outcome = self.replace_file_inner(
            &components,
            expected_sha256,
            replacement,
            cancellation,
            None,
        )?;
        rollbacks.insert(
            rollback_id.clone(),
            RollbackRecord {
                relative_path,
                original_content: outcome.0,
                original_sha256: outcome.1.clone(),
                proposed_sha256: outcome.2.clone(),
            },
        );
        Ok(ReplaceOutcome {
            original_sha256: outcome.1,
            updated_sha256: outcome.2,
            rollback_id: Some(rollback_id),
        })
    }

    /// Publish a complete text file in an existing workspace directory without replacing an entry.
    pub(super) fn create_file(&self, relative_path: &str, content: &[u8], cancellation: &Cancellation) -> FsResult<(String, String)> {
        validate_replacement(content)?;
        let components = relative_components(relative_path, false)?;
        validate_mutation_path(&components)?;
        cancellation.check()?;
        let _mutation = self.mutation_lock.lock().map_err(|_| FsError::Io)?;
        let (parents, name) = components.split_at(components.len() - 1);
        let read_parent = self.directory_lease(parents, cancellation, None)?;
        let parent_index = query_directory_index(read_parent.raw)?;
        drop(read_parent);
        let _directory_lock = acquire_directory_mutation_lock(parent_index, cancellation)?;
        let parent = self.mutation_directory_lease(parents, parent_index, cancellation)?;
        cancellation.check()?;
        let (_, temporary) = create_temporary_file_with_sharing(parent.raw, 0)?;
        let result = (|| {
            write_and_flush(temporary.raw(), content, cancellation)?;
            let info = query_standard(temporary.raw())?;
            if info.Directory || info.NumberOfLinks != 1 { return Err(FsError::HardLinkedFile); }
            let (volume, index) = query_handle_identity(temporary.raw())?;
            cancellation.check()?;
            rename_file_relative_with_mode(temporary.raw(), parent.raw, &name[0], false)?;
            Ok((sha256_hex(content), format!("{volume}:{index}")))
        })();
        if result.is_err() { delete_open_file(temporary.raw()); }
        result
    }

    /// Remove a newly created file only while its exact contents are held without write or delete sharing.
    pub(super) fn remove_created_file(&self, relative_path: &str, expected_sha256: &str, expected_identity: &str, cancellation: &Cancellation) -> FsResult<()> {
        validate_sha256(expected_sha256)?;
        let components = relative_components(relative_path, false)?;
        validate_mutation_path(&components)?;
        cancellation.check()?;
        let _mutation = self.mutation_lock.lock().map_err(|_| FsError::Io)?;
        let (parents, name) = components.split_at(components.len() - 1);
        let read_parent = self.directory_lease(parents, cancellation, None)?;
        let parent_index = query_directory_index(read_parent.raw)?;
        drop(read_parent);
        let _directory_lock = acquire_directory_mutation_lock(parent_index, cancellation)?;
        let parent = self.mutation_directory_lease(parents, parent_index, cancellation)?;
        let target = nt_open_with_options(parent.raw, &component_wide(&name[0])?,
            DELETE | FILE_READ_DATA | FILE_READ_ATTRIBUTES | SYNCHRONIZE, FILE_SHARE_READ, FILE_OPEN,
            FILE_NON_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT)?;
        let attributes = query_attributes(target.raw())?;
        if attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 { return Err(FsError::ReparsePoint); }
        let info = query_standard(target.raw())?;
        if info.Directory { return Err(FsError::NotFile); }
        if info.NumberOfLinks != 1 { return Err(FsError::HardLinkedFile); }
        let (volume, index) = query_handle_identity(target.raw())?;
        if format!("{volume}:{index}") != expected_identity { return Err(FsError::PreconditionFailed); }
        let bytes = read_open_file(target.raw(), MAX_MUTATION_BYTES, cancellation)?;
        if !sha256_hex(&bytes).eq_ignore_ascii_case(expected_sha256) { return Err(FsError::PreconditionFailed); }
        cancellation.check()?;
        let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
        // SAFETY: target has DELETE access and the disposition remains live for the call.
        if unsafe { SetFileInformationByHandle(target.raw(), FileDispositionInfo,
            &disposition as *const FILE_DISPOSITION_INFO as *const _, size_of::<FILE_DISPOSITION_INFO>() as u32) } == 0 {
            return Err(FsError::Io);
        }
        Ok(())
    }

    /// Create only .echa/skills/<name>/SKILL.md. Never replace an entry or follow a reparse point.
    pub(super) fn create_skill_file(
        &self,
        name: &str,
        content: &[u8],
        cancellation: &Cancellation,
    ) -> FsResult<String> {
        if name.is_empty()
            || name.len() > 64
            || !name.as_bytes()[0].is_ascii_lowercase() && !name.as_bytes()[0].is_ascii_digit()
            || !name
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        {
            return Err(FsError::InvalidPath);
        }
        if content.is_empty() {
            return Err(FsError::LimitExceeded);
        }
        validate_replacement(content)?;
        let components = relative_components(&format!(".echa\\skills\\{name}\\SKILL.md"), false)?;
        validate_mutation_path(&components)?;
        cancellation.check()?;
        let _mutation = self.mutation_lock.lock().map_err(|_| FsError::Io)?;
        // Retain each no-delete-sharing ancestor until publication. Each open is relative to
        // the previous verified handle, and FILE_OPEN_IF never replaces an existing entry.
        let root = open_mutation_root(
            self.root_drive,
            &self.root_components,
            self.root.raw(),
            true,
            true,
        )?;
        let mut directories = Vec::new();
        let mut parent_raw = root.raw();
        for (index, component) in components[..components.len() - 1].iter().enumerate() {
            cancellation.check()?;
            let wide = component_wide(component)?;
            let access = directory_access()
                | if index + 1 == components.len() - 1 {
                    FILE_ADD_FILE
                } else {
                    FILE_ADD_SUBDIRECTORY
                };
            let directory = nt_open_with_options(
                parent_raw,
                &wide,
                access,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                FILE_OPEN_IF,
                FILE_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
            )?;
            validate_directory(directory.raw())?;
            parent_raw = directory.raw();
            directories.push(directory);
        }
        let parent_index = query_directory_index(parent_raw)?;
        let _directory_lock = acquire_directory_mutation_lock(parent_index, cancellation)?;
        cancellation.check()?;
        let (_, temporary) = create_temporary_file_with_sharing(parent_raw, 0)?;
        let result = (|| {
            write_and_flush(temporary.raw(), content, cancellation)?;
            let info = query_standard(temporary.raw())?;
            if info.Directory || info.NumberOfLinks != 1 {
                return Err(FsError::HardLinkedFile);
            }
            cancellation.check()?;
            // A no-replace rename publishes the complete file atomically. Existing files,
            // directories, hard links and reparse points all cause the rename to fail.
            rename_file_relative_with_mode(temporary.raw(), parent_raw, "SKILL.md", false)?;
            Ok(sha256_hex(content))
        })();
        if result.is_err() {
            delete_open_file(temporary.raw());
        }
        // Cancellation after publication cannot undo the committed file.
        result
    }

    pub(super) fn rollback_file(
        &self,
        rollback_id: &str,
        expected_current_sha256: &str,
        cancellation: &Cancellation,
    ) -> FsResult<ReplaceOutcome> {
        validate_sha256(expected_current_sha256)?;
        if rollback_id.len() != 64 || !rollback_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(FsError::RollbackNotFound);
        }
        cancellation.check()?;
        let _mutation = self.mutation_lock.lock().map_err(|_| FsError::Io)?;
        let mut rollbacks = self.rollbacks.lock().map_err(|_| FsError::Io)?;
        let record = rollbacks
            .get(rollback_id)
            .cloned()
            .ok_or(FsError::RollbackNotFound)?;
        if !record
            .proposed_sha256
            .eq_ignore_ascii_case(expected_current_sha256)
        {
            return Err(FsError::PreconditionFailed);
        }
        let components = relative_components(&record.relative_path, false)?;
        validate_mutation_path(&components)?;
        let (_, original_sha256, updated_sha256) = self.replace_file_inner(
            &components,
            expected_current_sha256,
            &record.original_content,
            cancellation,
            None,
        )?;
        if !updated_sha256.eq_ignore_ascii_case(&record.original_sha256) {
            return Err(FsError::Io);
        }
        rollbacks.remove(rollback_id);
        Ok(ReplaceOutcome {
            original_sha256,
            updated_sha256,
            rollback_id: None,
        })
    }

    fn replace_file_inner(
        &self,
        components: &[String],
        expected_sha256: &str,
        replacement: &[u8],
        cancellation: &Cancellation,
        mut after_target_open: Option<&mut dyn FnMut()>,
    ) -> FsResult<(Vec<u8>, String, String)> {
        validate_replacement(replacement)?;
        cancellation.check()?;
        let (parent_components, final_component) = components.split_at(components.len() - 1);
        let target_name = &final_component[0];
        let read_parent = self.directory_lease(parent_components, cancellation, None)?;
        let parent_index = query_directory_index(read_parent.raw)?;
        drop(read_parent);
        let _directory_lock = acquire_directory_mutation_lock(parent_index, cancellation)?;
        let parent =
            self.mutation_directory_lease(parent_components, parent_index, cancellation)?;
        cancellation.check()?;

        let target = open_mutation_target(parent.raw, target_name)?;
        if let Some(hook) = after_target_open.as_mut() {
            hook();
        }
        let info = query_standard(target.raw())?;
        if info.Directory {
            return Err(FsError::NotFile);
        }
        if info.NumberOfLinks > 1 {
            return Err(FsError::HardLinkedFile);
        }
        if info.EndOfFile < 0 || info.EndOfFile as usize > MAX_MUTATION_BYTES {
            return Err(FsError::LimitExceeded);
        }
        let original = read_open_file(target.raw(), MAX_MUTATION_BYTES, cancellation)?;
        let original_sha256 = sha256_hex(&original);
        if !original_sha256.eq_ignore_ascii_case(expected_sha256) {
            return Err(FsError::PreconditionFailed);
        }
        validate_replacement(&original)?;
        let updated_sha256 = sha256_hex(replacement);
        cancellation.check()?;

        let (temporary_name, temporary) = create_temporary_file(parent.raw)?;
        let mut renamed = false;
        let result = (|| {
            write_and_flush(temporary.raw(), replacement, cancellation)?;
            cancellation.check()?;
            // Re-open the directory entry after staging. This catches intervening edits or
            // replacements that happened while the bounded temporary was written.
            let current = open_mutation_target(parent.raw, target_name).map_err(|error| {
                if matches!(error, FsError::Io | FsError::PathNotFound) {
                    FsError::PreconditionFailed
                } else {
                    error
                }
            })?;
            let current_bytes = read_open_file(current.raw(), MAX_MUTATION_BYTES, cancellation)?;
            if !sha256_hex(&current_bytes).eq_ignore_ascii_case(expected_sha256) {
                return Err(FsError::PreconditionFailed);
            }
            cancellation.check()?;
            // This is a precommit guard, not a filesystem compare-and-swap. Windows' rename
            // information class has no expected-hash or expected-file-ID condition. A
            // non-cooperating process can replace the destination after this check and before
            // rename; the post-rename hash check verifies our installed bytes but cannot recover
            // an entry that raced into the destination during that interval.
            // The source handle and the target directory handle are both retained for this
            // handle-relative rename. Windows performs the directory entry replacement atomically.
            rename_file_relative(temporary.raw(), parent.raw, target_name)?;
            renamed = true;
            Ok(())
        })();
        if result.is_err() && !renamed {
            delete_open_file(temporary.raw());
            let _ = temporary_name;
        }
        result?;
        drop(temporary);
        let installed = open_mutation_target(parent.raw, target_name)?;
        let installed_bytes = read_open_file(installed.raw(), MAX_MUTATION_BYTES, cancellation)?;
        if !sha256_hex(&installed_bytes).eq_ignore_ascii_case(&updated_sha256) {
            return Err(FsError::PreconditionFailed);
        }
        Ok((original, original_sha256, updated_sha256))
    }

    #[cfg(test)]
    pub(super) fn replace_file_with_hook(
        &self,
        relative_path: &str,
        expected_sha256: &str,
        replacement: &[u8],
        cancellation: &Cancellation,
        after_target_open: &mut dyn FnMut(),
    ) -> FsResult<ReplaceOutcome> {
        validate_sha256(expected_sha256)?;
        validate_replacement(replacement)?;
        let components = relative_components(relative_path, false)?;
        validate_mutation_path(&components)?;
        let _mutation = self.mutation_lock.lock().map_err(|_| FsError::Io)?;
        let (_, original_sha256, updated_sha256) = self.replace_file_inner(
            &components,
            expected_sha256,
            replacement,
            cancellation,
            Some(after_target_open),
        )?;
        Ok(ReplaceOutcome {
            original_sha256,
            updated_sha256,
            rollback_id: None,
        })
    }

    fn mutation_directory_lease(
        &self,
        components: &[String],
        expected_index: i64,
        cancellation: &Cancellation,
    ) -> FsResult<DirectoryLease> {
        cancellation.check()?;
        let mutation_access = directory_access() | FILE_ADD_FILE | FILE_DELETE_CHILD;
        let root = open_mutation_root(
            self.root_drive,
            &self.root_components,
            self.root.raw(),
            components.is_empty(),
            false,
        )?;
        let mut current_raw = root.raw();
        let mut owned = None;
        for (index, component) in components.iter().enumerate() {
            cancellation.check()?;
            let access = if index + 1 == components.len() {
                mutation_access
            } else {
                directory_access()
            };
            let next = open_directory_component_with_access(current_raw, component, false, access)?;
            current_raw = next.raw();
            owned = Some(next);
        }
        if query_directory_index(current_raw)? != expected_index {
            return Err(FsError::InvalidPath);
        }
        if components.is_empty() {
            return Ok(DirectoryLease {
                raw: root.raw(),
                _owned: Some(root),
            });
        }
        Ok(DirectoryLease {
            raw: current_raw,
            _owned: owned,
        })
    }

    pub(super) fn search_text(
        &self,
        query: &str,
        max_files: usize,
        max_bytes: usize,
        max_matches: usize,
        cancellation: &Cancellation,
    ) -> FsResult<SearchPage> {
        self.search_text_with_hook(query, max_files, max_bytes, max_matches, cancellation, None)
    }

    pub(super) fn search_text_with_hook(
        &self,
        query: &str,
        max_files: usize,
        max_bytes: usize,
        max_matches: usize,
        cancellation: &Cancellation,
        mut after_file: SearchHook,
    ) -> FsResult<SearchPage> {
        if query.is_empty()
            || query.len() > 256
            || query.contains('\0')
            || max_files == 0
            || max_bytes == 0
            || max_matches == 0
        {
            return Err(FsError::InvalidPath);
        }
        let file_limit = max_files.min(MAX_SEARCH_FILES);
        let byte_limit = max_bytes.min(MAX_SEARCH_BYTES);
        let match_limit = max_matches.min(MAX_SEARCH_MATCHES);
        let query = query.to_lowercase();
        let mut pending = vec![String::new()];
        let mut result = SearchPage {
            matches: Vec::new(),
            files_scanned: 0,
            bytes_scanned: 0,
            truncated: false,
        };
        let mut visited_directories = 0_usize;

        while let Some(directory_path) = pending.pop() {
            cancellation.check()?;
            visited_directories += 1;
            if visited_directories > MAX_SEARCH_FILES {
                result.truncated = true;
                break;
            }
            let page = match self.list_directory(&directory_path, MAX_LIST_ENTRIES, cancellation) {
                Ok(page) => page,
                Err(FsError::ReparsePoint) => {
                    result.truncated = true;
                    continue;
                }
                Err(error) => return Err(error),
            };
            result.truncated |= page.truncated;
            for entry in page.entries {
                cancellation.check()?;
                if entry.kind == "reparse" {
                    continue;
                }
                if entry.kind == "directory" {
                    if is_private_directory(&entry.name) {
                        continue;
                    }
                    let path = if directory_path.is_empty() {
                        entry.name.clone()
                    } else {
                        format!("{directory_path}\\{}", entry.name)
                    };
                    if pending.len() + visited_directories >= MAX_SEARCH_FILES {
                        result.truncated = true;
                    } else {
                        pending.push(path);
                    }
                    continue;
                }
                if entry.kind != "file" {
                    continue;
                }
                if !is_searchable_file_name(&entry.name) {
                    continue;
                }
                if result.files_scanned as usize >= file_limit {
                    result.truncated = true;
                    break;
                }
                let path = if directory_path.is_empty() {
                    entry.name.clone()
                } else {
                    format!("{directory_path}\\{}", entry.name)
                };
                let remaining_bytes = byte_limit.saturating_sub(result.bytes_scanned as usize);
                if remaining_bytes == 0 {
                    result.truncated = true;
                    break;
                }
                let per_file_limit = MAX_SEARCH_FILE_BYTES.min(remaining_bytes);
                let contents = match self.read_file(&path, per_file_limit, cancellation) {
                    Ok(contents) => contents,
                    Err(
                        FsError::LimitExceeded | FsError::HardLinkedFile | FsError::ReparsePoint,
                    ) => {
                        result.truncated = true;
                        continue;
                    }
                    Err(error) => return Err(error),
                };
                result.files_scanned += 1;
                result.bytes_scanned += contents.len() as u64;
                if let Some(hook) = after_file.as_mut() {
                    hook();
                }
                let Ok(text) = String::from_utf8(contents) else {
                    continue;
                };
                if text.contains('\0') || contains_likely_secret(&text) {
                    continue;
                }
                for (index, line) in text.lines().enumerate() {
                    cancellation.check()?;
                    if line.to_lowercase().contains(&query) {
                        if result.matches.len() >= match_limit {
                            result.truncated = true;
                            return Ok(result);
                        }
                        result.matches.push(SearchMatch {
                            path: path.clone(),
                            line: u32::try_from(index + 1).unwrap_or(u32::MAX),
                            excerpt: line.chars().take(512).collect(),
                        });
                    }
                }
            }
            if result.files_scanned as usize >= file_limit && !pending.is_empty() {
                result.truncated = true;
                break;
            }
        }
        cancellation.check()?;
        Ok(result)
    }

    fn directory_lease(
        &self,
        components: &[String],
        cancellation: &Cancellation,
        mut after_component: ComponentHook,
    ) -> FsResult<DirectoryLease> {
        cancellation.check()?;
        if components.is_empty() {
            return Ok(DirectoryLease {
                raw: self.root.raw(),
                _owned: None,
            });
        }
        let mut current_raw = self.root.raw();
        let mut owned: Option<OwnedHandle> = None;
        for component in components {
            cancellation.check()?;
            // Refuse delete/rename sharing while this descendant handle is being used as
            // a relative-open anchor. Otherwise Windows can mark a renamed directory
            // delete-pending and a later child open no longer has reliable semantics.
            let next = open_directory_component(current_raw, component, false)?;
            current_raw = next.raw();
            owned = Some(next);
            if let Some(hook) = after_component.as_mut() {
                hook(component);
            }
        }
        Ok(DirectoryLease {
            raw: current_raw,
            _owned: owned,
        })
    }
}

fn directory_access() -> u32 {
    FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_READ_ATTRIBUTES | SYNCHRONIZE
}

fn open_mutation_root(
    drive: u8,
    components: &[String],
    expected_root: HANDLE,
    root_is_mutation_parent: bool,
    create_directories: bool,
) -> FsResult<OwnedHandle> {
    let mutation_access = if create_directories {
        directory_access() | FILE_ADD_SUBDIRECTORY
    } else {
        directory_access() | FILE_ADD_FILE | FILE_DELETE_CHILD
    };
    let volume_path = format!("\\??\\{}:\\", drive as char);
    let mut current = if components.is_empty() {
        let name = wide_string(&volume_path)?;
        let (access, sharing) = if root_is_mutation_parent {
            (mutation_access, FILE_SHARE_READ | FILE_SHARE_WRITE)
        } else {
            (
                directory_access(),
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            )
        };
        let root = nt_open_with_options(
            null_mut(),
            &name,
            access,
            sharing,
            FILE_OPEN,
            FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
        )?;
        validate_directory(root.raw())?;
        root
    } else {
        let volume = nt_open(
            null_mut(),
            &wide_string(&volume_path)?,
            directory_access(),
            true,
        )?;
        validate_directory(volume.raw())?;
        volume
    };
    for (index, component) in components.iter().enumerate() {
        current = if root_is_mutation_parent && index + 1 == components.len() {
            open_directory_component_with_access(current.raw(), component, false, mutation_access)?
        } else {
            open_directory_component(current.raw(), component, true)?
        };
    }
    if query_directory_index(current.raw())? != query_directory_index(expected_root)? {
        return Err(FsError::InvalidPath);
    }
    Ok(current)
}

fn query_directory_index(handle: HANDLE) -> FsResult<i64> {
    let mut info = FILE_INTERNAL_INFORMATION::default();
    let mut io_status = IO_STATUS_BLOCK::default();
    // SAFETY: `info` is writable for its declared size and both handles remain live.
    let status = unsafe {
        NtQueryInformationFile(
            handle,
            &mut io_status,
            &mut info as *mut FILE_INTERNAL_INFORMATION as *mut _,
            size_of::<FILE_INTERNAL_INFORMATION>() as u32,
            FileInternalInformation,
        )
    };
    if nt_success(status) {
        Ok(info.IndexNumber)
    } else {
        Err(FsError::Io)
    }
}

fn query_handle_identity(handle: HANDLE) -> FsResult<(u32, u64)> {
    let mut information =
        windows_sys::Win32::Storage::FileSystem::BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the held directory handle remains valid and the output structure is writable.
    if unsafe {
        windows_sys::Win32::Storage::FileSystem::GetFileInformationByHandle(
            handle,
            &mut information,
        )
    } == 0
    {
        return Err(FsError::Io);
    }
    let file_index =
        (u64::from(information.nFileIndexHigh) << 32) | u64::from(information.nFileIndexLow);
    Ok((information.dwVolumeSerialNumber, file_index))
}

fn read_open_file(
    handle: HANDLE,
    max_bytes: usize,
    cancellation: &Cancellation,
) -> FsResult<Vec<u8>> {
    let info = query_standard(handle)?;
    if info.Directory {
        return Err(FsError::NotFile);
    }
    if info.NumberOfLinks > 1 {
        return Err(FsError::HardLinkedFile);
    }
    if info.EndOfFile < 0 || info.EndOfFile as usize > max_bytes {
        return Err(FsError::LimitExceeded);
    }
    let max_with_probe = max_bytes.checked_add(1).ok_or(FsError::LimitExceeded)?;
    let mut output = Vec::with_capacity((info.EndOfFile as usize).min(max_bytes));
    while output.len() < max_with_probe {
        cancellation.check()?;
        let request = (max_with_probe - output.len()).min(READ_CHUNK_BYTES) as u32;
        let mut chunk = vec![0_u8; request as usize];
        let mut read = 0_u32;
        // SAFETY: handle is synchronous and chunk is writable for request bytes.
        let success =
            unsafe { ReadFile(handle, chunk.as_mut_ptr(), request, &mut read, null_mut()) };
        if success == 0 {
            let _error = unsafe { GetLastError() };
            return Err(FsError::Io);
        }
        if read == 0 {
            break;
        }
        output.extend_from_slice(&chunk[..read as usize]);
        if output.len() > max_bytes {
            return Err(FsError::LimitExceeded);
        }
    }
    cancellation.check()?;
    Ok(output)
}

fn open_mutation_target(parent: HANDLE, component: &str) -> FsResult<OwnedHandle> {
    let name = component_wide(component)?;
    let file = nt_open_with_options(
        parent,
        &name,
        FILE_READ_DATA | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_DELETE,
        FILE_OPEN,
        FILE_NON_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
    )?;
    let attributes = query_attributes(file.raw())?;
    if attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(FsError::ReparsePoint);
    }
    if attributes & FILE_ATTRIBUTE_DIRECTORY != 0 {
        return Err(FsError::NotFile);
    }
    Ok(file)
}

struct DirectoryMutationLock(OwnedHandle);

impl Drop for DirectoryMutationLock {
    fn drop(&mut self) {
        // SAFETY: this handle is owned by the current thread after a successful mutex wait.
        unsafe {
            ReleaseMutex(self.0.raw());
        }
    }
}

fn acquire_directory_mutation_lock(
    directory_index: i64,
    cancellation: &Cancellation,
) -> FsResult<DirectoryMutationLock> {
    let lock_name = format!(
        "Local\\ECHA.Workspace.Mutation.{}",
        sha256_hex(&directory_index.to_le_bytes())
    );
    let mut lock_name: Vec<u16> = lock_name.encode_utf16().collect();
    lock_name.push(0);
    // SAFETY: name is explicitly NUL-terminated and remains alive through CreateMutexW.
    let handle = unsafe { CreateMutexW(null(), 0, lock_name.as_ptr()) };
    if handle.is_null() {
        return Err(FsError::Io);
    }
    let mutex = OwnedHandle(handle);
    let deadline = Instant::now() + MUTATION_LOCK_TIMEOUT;
    loop {
        cancellation.check()?;
        // SAFETY: mutex is a valid open handle and the timeout keeps cancellation responsive.
        match unsafe { WaitForSingleObject(mutex.raw(), MUTATION_LOCK_POLL_MS) } {
            WAIT_OBJECT_0 | WAIT_ABANDONED => {
                return Ok(DirectoryMutationLock(mutex));
            }
            WAIT_TIMEOUT if Instant::now() < deadline => continue,
            WAIT_TIMEOUT => return Err(FsError::WriteUnavailable),
            _ => return Err(FsError::Io),
        }
    }
}

fn create_temporary_file(parent: HANDLE) -> FsResult<(String, OwnedHandle)> {
    create_temporary_file_with_sharing(parent, FILE_SHARE_READ | FILE_SHARE_DELETE)
}

fn create_temporary_file_with_sharing(
    parent: HANDLE,
    sharing: u32,
) -> FsResult<(String, OwnedHandle)> {
    let name = format!(".echa-{}.tmp", random_hex_token()?);
    let wide = component_wide(&name)?;
    let handle = nt_open_with_options(
        parent,
        &wide,
        DELETE | FILE_READ_DATA | FILE_WRITE_DATA | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
        sharing,
        FILE_CREATE,
        FILE_NON_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
    )?;
    let attributes = query_attributes(handle.raw())?;
    if attributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY) != 0 {
        delete_open_file(handle.raw());
        return Err(FsError::ReparsePoint);
    }
    Ok((name, handle))
}

fn write_and_flush(handle: HANDLE, bytes: &[u8], cancellation: &Cancellation) -> FsResult<()> {
    cancellation.check()?;
    if !bytes.is_empty() {
        let mut written = 0_u32;
        // SAFETY: handle is a synchronous writable file and bytes remains live for the call.
        let success = unsafe {
            WriteFile(
                handle,
                bytes.as_ptr(),
                u32::try_from(bytes.len()).map_err(|_| FsError::LimitExceeded)?,
                &mut written,
                null_mut(),
            )
        };
        if success == 0 || written as usize != bytes.len() {
            return Err(FsError::Io);
        }
    }
    cancellation.check()?;
    // SAFETY: handle is a valid writable file handle returned by NtCreateFile.
    if unsafe { FlushFileBuffers(handle) } == 0 {
        return Err(FsError::Io);
    }
    Ok(())
}

fn rename_file_relative(source: HANDLE, parent: HANDLE, target_component: &str) -> FsResult<()> {
    rename_file_relative_with_mode(source, parent, target_component, true)
}

fn rename_file_relative_with_mode(
    source: HANDLE,
    parent: HANDLE,
    target_component: &str,
    replace: bool,
) -> FsResult<()> {
    let file_name = component_wide(target_component)?;
    let file_name_bytes = file_name
        .len()
        .checked_mul(size_of::<u16>())
        .and_then(|length| u32::try_from(length).ok())
        .ok_or(FsError::InvalidPath)?;
    let name_offset = offset_of!(FILE_RENAME_INFORMATION, FileName);
    let buffer_bytes = name_offset
        .checked_add(file_name_bytes as usize)
        .ok_or(FsError::InvalidPath)?;
    let word_count = buffer_bytes
        .checked_add(size_of::<u64>() - 1)
        .ok_or(FsError::InvalidPath)?
        / size_of::<u64>();
    let mut aligned_storage = vec![0_u64; word_count];
    let buffer = aligned_storage.as_mut_ptr().cast::<u8>();
    // SAFETY: buffer is u64-aligned and sized to the FILE_RENAME_INFORMATION header plus UTF-16 name.
    unsafe {
        let information = buffer.cast::<FILE_RENAME_INFORMATION>();
        (*information).Anonymous.Flags = if replace {
            FILE_RENAME_REPLACE_IF_EXISTS | FILE_RENAME_POSIX_SEMANTICS
        } else {
            0
        };
        (*information).RootDirectory = parent;
        (*information).FileNameLength = file_name_bytes;
        std::ptr::copy_nonoverlapping(
            file_name.as_ptr(),
            buffer.add(name_offset).cast::<u16>(),
            file_name.len(),
        );
    }
    let mut io_status = IO_STATUS_BLOCK::default();
    // SAFETY: source has DELETE access and the structure contains a single name relative to parent.
    let status = unsafe {
        NtSetInformationFile(
            source,
            &mut io_status,
            buffer.cast(),
            u32::try_from(buffer_bytes).map_err(|_| FsError::InvalidPath)?,
            FileRenameInformationEx,
        )
    };
    if status as u32 == 0xC000_0035 {
        return Err(FsError::PreconditionFailed);
    }
    if !nt_success(status) {
        return Err(FsError::Io);
    }
    Ok(())
}

fn delete_open_file(handle: HANDLE) {
    let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
    // SAFETY: handle has DELETE access and disposition points to a live structure.
    unsafe {
        SetFileInformationByHandle(
            handle,
            FileDispositionInfo,
            &disposition as *const FILE_DISPOSITION_INFO as *const _,
            size_of::<FILE_DISPOSITION_INFO>() as u32,
        );
    }
}

fn nt_open(
    root_directory: HANDLE,
    name: &[u16],
    desired_access: u32,
    share_delete: bool,
) -> FsResult<OwnedHandle> {
    let share_access =
        FILE_SHARE_READ | FILE_SHARE_WRITE | if share_delete { FILE_SHARE_DELETE } else { 0 };
    nt_open_with_options(
        root_directory,
        name,
        desired_access,
        share_access,
        FILE_OPEN,
        FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
    )
}

fn nt_open_with_options(
    root_directory: HANDLE,
    name: &[u16],
    desired_access: u32,
    share_access: u32,
    create_disposition: u32,
    create_options: u32,
) -> FsResult<OwnedHandle> {
    if name.is_empty() || name.len() > MAX_PATH_UNITS {
        return Err(FsError::InvalidPath);
    }
    let length_bytes = name
        .len()
        .checked_mul(size_of::<u16>())
        .ok_or(FsError::InvalidPath)?;
    let length = u16::try_from(length_bytes).map_err(|_| FsError::InvalidPath)?;
    let mut name_buffer = name.to_vec();
    let unicode_name = UNICODE_STRING {
        Length: length,
        MaximumLength: length,
        Buffer: name_buffer.as_mut_ptr(),
    };
    let object_attributes = OBJECT_ATTRIBUTES {
        Length: size_of::<OBJECT_ATTRIBUTES>() as u32,
        RootDirectory: root_directory,
        ObjectName: &unicode_name,
        Attributes: OBJ_CASE_INSENSITIVE,
        ..Default::default()
    };
    let mut io_status = IO_STATUS_BLOCK::default();
    let mut handle = null_mut();
    // SAFETY: All input structures and buffers are live and correctly sized for the call.
    let status = unsafe {
        NtCreateFile(
            &mut handle,
            desired_access,
            &object_attributes,
            &mut io_status,
            null(),
            0,
            share_access,
            create_disposition,
            create_options,
            null(),
            0,
        )
    };
    if status == STATUS_OBJECT_NAME_NOT_FOUND || status == STATUS_OBJECT_PATH_NOT_FOUND {
        return Err(FsError::PathNotFound);
    }
    if !nt_success(status) || handle.is_null() {
        return Err(FsError::Io);
    }
    Ok(OwnedHandle(handle))
}

fn open_directory_component(
    parent: HANDLE,
    component: &str,
    share_delete: bool,
) -> FsResult<OwnedHandle> {
    open_directory_component_with_access(parent, component, share_delete, directory_access())
}

fn open_directory_component_with_access(
    parent: HANDLE,
    component: &str,
    share_delete: bool,
    desired_access: u32,
) -> FsResult<OwnedHandle> {
    let name = component_wide(component)?;
    let directory = nt_open(parent, &name, desired_access, share_delete)?;
    validate_directory(directory.raw())?;
    Ok(directory)
}

fn open_file_component(parent: HANDLE, component: &str) -> FsResult<OwnedHandle> {
    let name = component_wide(component)?;
    let file = nt_open(
        parent,
        &name,
        FILE_READ_DATA | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
        true,
    )?;
    let attributes = query_attributes(file.raw())?;
    if attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(FsError::ReparsePoint);
    }
    if attributes & FILE_ATTRIBUTE_DIRECTORY != 0 {
        return Err(FsError::NotFile);
    }
    Ok(file)
}

fn validate_directory(handle: HANDLE) -> FsResult<()> {
    let attributes = query_attributes(handle)?;
    if attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(FsError::ReparsePoint);
    }
    if attributes & FILE_ATTRIBUTE_DIRECTORY == 0 {
        return Err(FsError::NotDirectory);
    }
    Ok(())
}

fn query_attributes(handle: HANDLE) -> FsResult<u32> {
    let mut information = FILE_ATTRIBUTE_TAG_INFORMATION::default();
    query_information(
        handle,
        &mut information as *mut FILE_ATTRIBUTE_TAG_INFORMATION as *mut _,
        size_of::<FILE_ATTRIBUTE_TAG_INFORMATION>(),
        FileAttributeTagInformation,
    )?;
    Ok(information.FileAttributes)
}

fn query_standard(
    handle: HANDLE,
) -> FsResult<windows_sys::Wdk::Storage::FileSystem::FILE_STANDARD_INFORMATION> {
    let mut information =
        windows_sys::Wdk::Storage::FileSystem::FILE_STANDARD_INFORMATION::default();
    query_information(
        handle,
        &mut information as *mut _ as *mut _,
        size_of_val(&information),
        FileStandardInformation,
    )?;
    Ok(information)
}

fn query_remote(handle: HANDLE) -> FsResult<bool> {
    let mut information = FILE_IS_REMOTE_DEVICE_INFORMATION::default();
    query_information(
        handle,
        &mut information as *mut FILE_IS_REMOTE_DEVICE_INFORMATION as *mut _,
        size_of_val(&information),
        FileIsRemoteDeviceInformation,
    )?;
    Ok(information.IsRemote)
}

fn query_information(
    handle: HANDLE,
    output: *mut core::ffi::c_void,
    length: usize,
    information_class: i32,
) -> FsResult<()> {
    let mut io_status = IO_STATUS_BLOCK::default();
    // SAFETY: output points to a live, writable information structure of `length` bytes.
    let status = unsafe {
        NtQueryInformationFile(
            handle,
            &mut io_status,
            output,
            length as u32,
            information_class,
        )
    };
    if nt_success(status) {
        Ok(())
    } else {
        Err(FsError::Io)
    }
}

fn query_directory(
    handle: HANDLE,
    max_entries: usize,
    cancellation: &Cancellation,
) -> FsResult<DirectoryPage> {
    let mut storage = vec![0_u64; DIRECTORY_BUFFER_BYTES / size_of::<u64>()];
    let buffer = storage.as_mut_ptr().cast::<u8>();
    let buffer_length = (storage.len() * size_of::<u64>()) as u32;
    let mut entries = Vec::with_capacity(max_entries.min(64));
    let mut restart = true;
    let mut truncated = false;
    loop {
        cancellation.check()?;
        let mut io_status = IO_STATUS_BLOCK::default();
        // SAFETY: buffer is aligned, writable, and has buffer_length bytes for NtQueryDirectoryFile.
        let status = unsafe {
            NtQueryDirectoryFile(
                handle,
                null_mut(),
                None,
                null(),
                &mut io_status,
                buffer.cast(),
                buffer_length,
                FileDirectoryInformation,
                false,
                null(),
                restart,
            )
        };
        restart = false;
        if status == STATUS_NO_MORE_FILES || io_status.Information == 0 {
            break;
        }
        if !nt_success(status) {
            return Err(FsError::Io);
        }
        if io_status.Information > buffer_length as usize {
            return Err(FsError::Io);
        }
        let bytes_written = io_status.Information;
        let name_offset = offset_of!(FILE_DIRECTORY_INFORMATION, FileName);
        let mut offset = 0_usize;
        while offset < bytes_written {
            cancellation.check()?;
            let remaining = bytes_written - offset;
            if remaining < name_offset {
                return Err(FsError::Io);
            }
            // SAFETY: offset is within the checked buffer range and storage is naturally aligned.
            let entry = unsafe { &*(buffer.add(offset).cast::<FILE_DIRECTORY_INFORMATION>()) };
            let name_bytes = entry.FileNameLength as usize;
            if name_bytes & 1 != 0
                || name_bytes / 2 > MAX_COMPONENT_UNITS
                || name_offset + name_bytes > remaining
            {
                return Err(FsError::Io);
            }
            if name_bytes > 0 {
                // SAFETY: the name length was checked against the remaining buffer bytes.
                let units = unsafe {
                    slice::from_raw_parts(
                        buffer.add(offset + name_offset).cast::<u16>(),
                        name_bytes / 2,
                    )
                };
                let name = String::from_utf16(units).map_err(|_| FsError::Io)?;
                if name != "." && name != ".." {
                    if entries.len() >= max_entries {
                        truncated = true;
                        return Ok(DirectoryPage { entries, truncated });
                    }
                    let kind = if entry.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                        "reparse"
                    } else if entry.FileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0 {
                        "directory"
                    } else {
                        "file"
                    };
                    entries.push(DirectoryEntry {
                        name,
                        kind,
                        size: entry.EndOfFile.max(0) as u64,
                    });
                }
            }
            if entry.NextEntryOffset == 0 {
                break;
            }
            let step = entry.NextEntryOffset as usize;
            if step < name_offset + name_bytes || step > remaining {
                return Err(FsError::Io);
            }
            offset = offset.checked_add(step).ok_or(FsError::Io)?;
        }
    }
    Ok(DirectoryPage { entries, truncated })
}

fn enumerate_directory(
    handle: HANDLE,
    max_entries: usize,
    cancellation: &Cancellation,
) -> FsResult<DirectoryPage> {
    query_directory(handle, max_entries, cancellation)
}

fn absolute_drive_components(path: &str) -> FsResult<(u8, Vec<String>)> {
    if path.is_empty() || path.len() > MAX_PATH_UNITS || path.contains('\0') {
        return Err(FsError::InvalidPath);
    }
    let mut components = Path::new(path).components();
    let drive = match components.next() {
        Some(Component::Prefix(prefix)) => match prefix.kind() {
            Prefix::Disk(letter) => (letter as char).to_ascii_uppercase() as u8,
            _ => return Err(FsError::UnsupportedRoot),
        },
        _ => return Err(FsError::UnsupportedRoot),
    };
    if !matches!(components.next(), Some(Component::RootDir)) {
        return Err(FsError::UnsupportedRoot);
    }
    let mut relative = Vec::new();
    for component in components {
        match component {
            Component::Normal(value) => relative.push(component_string(value)?),
            _ => return Err(FsError::InvalidPath),
        }
    }
    Ok((drive, relative))
}

fn relative_components(path: &str, allow_empty: bool) -> FsResult<Vec<String>> {
    if path.is_empty() {
        return if allow_empty {
            Ok(Vec::new())
        } else {
            Err(FsError::InvalidPath)
        };
    }
    if path.len() > MAX_PATH_UNITS
        || path.contains('\0')
        || path.starts_with(['\\', '/'])
        || path.contains(':')
    {
        return Err(FsError::InvalidPath);
    }
    let mut components = Vec::new();
    for component in path.split(['\\', '/']) {
        components.push(component_string(OsStr::new(component))?);
    }
    Ok(components)
}

fn component_string(component: &OsStr) -> FsResult<String> {
    let value = component.to_string_lossy();
    if value.is_empty()
        || value == "."
        || value == ".."
        || value.contains(['\\', '/', ':', '\0'])
        || value.chars().any(|character| character < ' ')
    {
        return Err(FsError::InvalidPath);
    }
    let units: Vec<u16> = component.encode_wide().collect();
    if units.is_empty() || units.len() > MAX_COMPONENT_UNITS {
        return Err(FsError::InvalidPath);
    }
    String::from_utf16(&units).map_err(|_| FsError::InvalidPath)
}

fn component_wide(component: &str) -> FsResult<Vec<u16>> {
    let checked = component_string(OsStr::new(component))?;
    Ok(checked.encode_utf16().collect())
}

fn validate_mutation_path(components: &[String]) -> FsResult<()> {
    if components.is_empty() {
        return Err(FsError::InvalidPath);
    }
    for (index, component) in components.iter().enumerate() {
        if is_private_name(component)
            || (index + 1 < components.len() && is_private_directory(component))
        {
            return Err(FsError::PrivatePath);
        }
    }
    Ok(())
}

fn validate_sha256(value: &str) -> FsResult<()> {
    if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(FsError::InvalidHash);
    }
    Ok(())
}

fn validate_replacement(bytes: &[u8]) -> FsResult<()> {
    if bytes.len() > MAX_MUTATION_BYTES {
        return Err(FsError::LimitExceeded);
    }
    let text = std::str::from_utf8(bytes).map_err(|_| FsError::NotUtf8)?;
    if text.contains('\0') {
        return Err(FsError::NotUtf8);
    }
    if contains_likely_secret(text) {
        return Err(FsError::PrivateContent);
    }
    Ok(())
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut output = String::with_capacity(64);
    for byte in digest {
        let _ = write!(output, "{byte:02x}");
    }
    output
}

fn random_hex_token() -> FsResult<String> {
    let mut bytes = [0_u8; 32];
    // SAFETY: bytes is a writable buffer and the system-preferred RNG is requested by flag.
    let status = unsafe {
        BCryptGenRandom(
            null_mut(),
            bytes.as_mut_ptr(),
            bytes.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if !nt_success(status) {
        return Err(FsError::Io);
    }
    let mut output = String::with_capacity(64);
    for byte in bytes {
        let _ = write!(output, "{byte:02x}");
    }
    Ok(output)
}

fn wide_string(value: &str) -> FsResult<Vec<u16>> {
    if value.is_empty() || value.len() > MAX_PATH_UNITS || value.contains('\0') {
        return Err(FsError::InvalidPath);
    }
    let units: Vec<u16> = value.encode_utf16().collect();
    if units.len() > MAX_PATH_UNITS {
        return Err(FsError::InvalidPath);
    }
    Ok(units)
}

fn nt_success(status: NTSTATUS) -> bool {
    status >= 0
}

fn has_delimited_word(value: &str, word: &str) -> bool {
    let lower = value.to_lowercase();
    lower.match_indices(word).any(|(start, matched)| {
        let end = start + matched.len();
        let before = lower[..start].chars().next_back();
        let after = lower[end..].chars().next();
        before.is_none_or(is_name_delimiter) && after.is_none_or(is_name_delimiter)
    })
}

fn is_name_delimiter(value: char) -> bool {
    matches!(value, '.' | '_' | '-')
}

fn is_private_name(value: &str) -> bool {
    let lower = value.to_lowercase();
    lower.starts_with(".env")
        || matches!(lower.as_str(), ".npmrc" | ".pypirc")
        || PRIVATE_NAME_WORDS
            .iter()
            .any(|word| has_delimited_word(&lower, word))
}

fn is_private_directory(value: &str) -> bool {
    let lower = value.to_lowercase();
    IGNORED_DIRECTORIES.contains(&lower.as_str())
        || PRIVATE_NAME_WORDS
            .iter()
            .any(|word| has_delimited_word(&lower, word))
        || PRIVATE_DIRECTORY_WORDS
            .iter()
            .any(|word| has_delimited_word(&lower, word))
}

fn is_searchable_file_name(value: &str) -> bool {
    if is_private_name(value) {
        return false;
    }
    let lower = value.to_lowercase();
    if APPROVED_BASENAMES.contains(&lower.as_str()) {
        return true;
    }
    Path::new(value)
        .extension()
        .and_then(OsStr::to_str)
        .map(|extension| format!(".{}", extension.to_lowercase()))
        .is_some_and(|extension| INDEXED_EXTENSIONS.contains(&extension.as_str()))
}

fn contains_likely_secret(content: &str) -> bool {
    LIKELY_SECRET_REGEX
        .get_or_init(|| RegexSet::new(LIKELY_SECRET_PATTERNS).ok())
        .as_ref()
        .is_none_or(|patterns| patterns.is_match(content))
}
