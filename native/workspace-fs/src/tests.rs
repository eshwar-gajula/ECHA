use std::{
    fs,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    sync::{
        Arc, Barrier,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
};

use sha2::{Digest, Sha256};
use windows_sys::Win32::{
    Foundation::{CloseHandle, GENERIC_WRITE, GetLastError, INVALID_HANDLE_VALUE},
    Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, CreateFileW, CreateSymbolicLinkW, FILE_FLAG_BACKUP_SEMANTICS,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ,
        FILE_SHARE_WRITE, FILE_WRITE_ATTRIBUTES, GetFileInformationByHandle, OPEN_EXISTING,
        RemoveDirectoryW,
    },
    System::IO::DeviceIoControl,
};

use super::windows_fs::{
    Cancellation, FsError, MAX_LIST_ENTRIES, MAX_READ_BYTES, MAX_SEARCH_BYTES, MAX_SEARCH_FILES,
    MAX_SEARCH_MATCHES, WorkspaceCapability,
};

static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(0);

const IO_REPARSE_TAG_SYMLINK: u32 = 0xA000_000C;
const IO_REPARSE_TAG_MOUNT_POINT: u32 = 0xA000_0003;
const FSCTL_SET_REPARSE_POINT: u32 = 0x0009_00A4;
const FSCTL_DELETE_REPARSE_POINT: u32 = 0x0009_00A8;

struct TempTree {
    path: PathBuf,
    reparse_points: Vec<(PathBuf, u32)>,
}

impl TempTree {
    fn new() -> Self {
        let id = NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed);
        let path =
            std::env::temp_dir().join(format!("echa-workspace-fs-{}-{id}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Self {
            path,
            reparse_points: Vec::new(),
        }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.path.join(name)
    }

    fn record_reparse(&mut self, path: &Path, tag: u32) {
        self.reparse_points.push((path.to_path_buf(), tag));
    }
}

impl Drop for TempTree {
    fn drop(&mut self) {
        for (path, tag) in self.reparse_points.iter().rev() {
            delete_reparse_point(path, *tag);
        }
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn create_root(tree: &TempTree) -> PathBuf {
    let root = tree.path("workspace");
    fs::create_dir_all(&root).unwrap();
    root
}

fn open_root(path: &Path) -> WorkspaceCapability {
    let (device, inode) = handle_identity(path);
    WorkspaceCapability::open(
        path.to_str().expect("temporary paths are valid Unicode"),
        &device.to_string(),
        &inode.to_string(),
    )
    .unwrap()
}

fn handle_identity(path: &Path) -> (u64, u64) {
    let path_w = wide_path(path);
    // SAFETY: opens the existing directory itself and the path buffer is NUL-terminated.
    let handle = unsafe {
        CreateFileW(
            path_w.as_ptr(),
            FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            std::ptr::null_mut(),
        )
    };
    assert_ne!(handle, INVALID_HANDLE_VALUE, "CreateFileW: {}", unsafe {
        GetLastError()
    });
    let mut information = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the handle is valid and the output structure is writable.
    assert_ne!(
        unsafe { GetFileInformationByHandle(handle, &mut information) },
        0,
        "GetFileInformationByHandle: {}",
        unsafe { GetLastError() }
    );
    // SAFETY: the successful CreateFileW handle is closed once after the information query.
    unsafe { CloseHandle(handle) };
    let inode =
        (u64::from(information.nFileIndexHigh) << 32) | u64::from(information.nFileIndexLow);
    (u64::from(information.dwVolumeSerialNumber), inode)
}

#[test]
fn native_open_rejects_a_mismatched_persisted_root_identity() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    let (device, inode) = handle_identity(&root);
    let absolute = root.to_str().expect("temporary paths are valid Unicode");

    assert!(matches!(
        WorkspaceCapability::open(
            absolute,
            &device.to_string(),
            &(inode.wrapping_add(1)).to_string()
        ),
        Err(FsError::RootIdentityMismatch)
    ));
    assert!(matches!(
        WorkspaceCapability::open(
            absolute,
            &(device.wrapping_add(1)).to_string(),
            &inode.to_string()
        ),
        Err(FsError::RootIdentityMismatch)
    ));
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[test]
fn expected_hash_replace_rejects_conflicts_and_rolls_back_only_expected_content() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    let target = root.join("README.md");
    let original = b"original source";
    let replacement = b"proposed source";
    fs::write(&target, original).unwrap();
    let capability = open_root(&root);
    let cancellation = Cancellation::new();

    let conflict = capability.replace_file(
        "README.md",
        &sha256_hex(b"stale"),
        replacement,
        &cancellation,
    );
    assert_eq!(conflict, Err(FsError::PreconditionFailed));
    assert_eq!(fs::read(&target).unwrap(), original);
    let secret_replacement = format!("API_KEY=sk-{}", "B".repeat(28));
    assert_eq!(
        capability.replace_file(
            "README.md",
            &sha256_hex(original),
            secret_replacement.as_bytes(),
            &cancellation,
        ),
        Err(FsError::PrivateContent)
    );
    assert_eq!(fs::read(&target).unwrap(), original);

    let applied = capability
        .replace_file(
            "README.md",
            &sha256_hex(original),
            replacement,
            &cancellation,
        )
        .unwrap();
    assert_eq!(applied.original_sha256, sha256_hex(original));
    assert_eq!(applied.updated_sha256, sha256_hex(replacement));
    let rollback_id = applied.rollback_id.clone().expect("rollback capability");
    assert_eq!(fs::read(&target).unwrap(), replacement);
    let cancelled = Cancellation::new();
    cancelled.cancel();
    assert_eq!(
        capability.rollback_file(&rollback_id, &sha256_hex(replacement), &cancelled),
        Err(FsError::Cancelled)
    );
    assert_eq!(fs::read(&target).unwrap(), replacement);

    let conflict = capability.rollback_file(
        &rollback_id,
        &sha256_hex(b"third-party update"),
        &cancellation,
    );
    assert_eq!(conflict, Err(FsError::PreconditionFailed));
    assert_eq!(fs::read(&target).unwrap(), replacement);

    let restored = capability
        .rollback_file(&rollback_id, &sha256_hex(replacement), &cancellation)
        .unwrap();
    assert_eq!(restored.original_sha256, sha256_hex(replacement));
    assert_eq!(restored.updated_sha256, sha256_hex(original));
    assert!(restored.rollback_id.is_none());
    assert_eq!(fs::read(&target).unwrap(), original);
    assert_eq!(
        capability.rollback_file(&rollback_id, &sha256_hex(replacement), &cancellation),
        Err(FsError::RollbackNotFound)
    );
    assert!(!fs::read_dir(&root).unwrap().any(|entry| {
        entry
            .ok()
            .is_some_and(|entry| entry.file_name().to_string_lossy().starts_with(".echa-"))
    }));
}

#[test]
fn target_share_lock_blocks_external_content_writes() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    let target = root.join("README.md");
    let original = b"share-locked source";
    let replacement = b"share-locked replacement";
    fs::write(&target, original).unwrap();
    let capability = open_root(&root);
    let cancellation = Cancellation::new();
    let mut content_write_blocked = false;
    let mut try_external_mutation = || {
        content_write_blocked = fs::write(&target, b"racing content").is_err();
    };

    capability
        .replace_file_with_hook(
            "README.md",
            &sha256_hex(original),
            replacement,
            &cancellation,
            &mut try_external_mutation,
        )
        .unwrap();
    assert!(content_write_blocked);
    assert_eq!(fs::read(&target).unwrap(), replacement);
}

#[test]
fn entry_rename_during_staging_fails_the_precommit_hash_check() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    let target = root.join("README.md");
    let moved = root.join("README-moved.md");
    let original = b"precommit source";
    let replacement = b"precommit replacement";
    fs::write(&target, original).unwrap();
    let capability = open_root(&root);
    let cancellation = Cancellation::new();
    let mut entry_was_renamed = false;
    let mut rename_entry = || {
        entry_was_renamed = fs::rename(&target, &moved).is_ok();
    };

    let result = capability.replace_file_with_hook(
        "README.md",
        &sha256_hex(original),
        replacement,
        &cancellation,
        &mut rename_entry,
    );
    assert!(
        entry_was_renamed,
        "the target share mode intentionally allows replacement"
    );
    assert_eq!(result, Err(FsError::PreconditionFailed));
    assert_eq!(fs::read(&moved).unwrap(), original);
    assert!(!target.exists());
    assert!(!fs::read_dir(&root).unwrap().any(|entry| {
        entry
            .ok()
            .is_some_and(|entry| entry.file_name().to_string_lossy().starts_with(".echa-"))
    }));
}

#[test]
fn independent_capabilities_serialize_expected_hash_writes() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    let target = root.join("README.md");
    let original = b"concurrent original";
    fs::write(&target, original).unwrap();
    let left = open_root(&root);
    let right = open_root(&root);
    let barrier = Arc::new(Barrier::new(3));
    let expected = sha256_hex(original);
    let left_barrier = Arc::clone(&barrier);
    let left_expected = expected.clone();
    let left_task = std::thread::spawn(move || {
        left_barrier.wait();
        left.replace_file(
            "README.md",
            &left_expected,
            b"left replacement",
            &Cancellation::new(),
        )
    });
    let right_barrier = Arc::clone(&barrier);
    let right_task = std::thread::spawn(move || {
        right_barrier.wait();
        right.replace_file(
            "README.md",
            &expected,
            b"right replacement",
            &Cancellation::new(),
        )
    });
    barrier.wait();
    let left_result = left_task.join().unwrap();
    let right_result = right_task.join().unwrap();
    let successes = usize::from(left_result.is_ok()) + usize::from(right_result.is_ok());
    assert_eq!(
        successes, 1,
        "only one cooperating native writer may consume the original hash"
    );
    let failure = if left_result.is_err() {
        left_result
    } else {
        right_result
    };
    assert_eq!(failure, Err(FsError::PreconditionFailed));
    let result = fs::read(&target).unwrap();
    assert!(result == b"left replacement" || result == b"right replacement");
}

#[test]
fn expected_hash_replace_rejects_private_paths_hard_links_and_cancelled_operations() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    let original = b"safe source";
    fs::write(root.join("README.md"), original).unwrap();
    fs::write(root.join(".env"), original).unwrap();
    fs::create_dir(root.join("secrets")).unwrap();
    fs::write(root.join("secrets/data.md"), original).unwrap();
    fs::write(root.join("linked.md"), original).unwrap();
    fs::hard_link(root.join("linked.md"), root.join("linked-copy.md")).unwrap();
    let capability = open_root(&root);
    let hash = sha256_hex(original);
    let replacement = b"new source";
    let cancellation = Cancellation::new();

    assert_eq!(
        capability.replace_file(".env", &hash, replacement, &cancellation),
        Err(FsError::PrivatePath)
    );
    assert_eq!(
        capability.replace_file("secrets/data.md", &hash, replacement, &cancellation),
        Err(FsError::PrivatePath)
    );
    assert_eq!(
        capability.replace_file("linked.md", &hash, replacement, &cancellation),
        Err(FsError::HardLinkedFile)
    );
    assert_eq!(
        capability.replace_file("../outside.md", &hash, replacement, &cancellation),
        Err(FsError::InvalidPath)
    );

    let cancelled = Cancellation::new();
    cancelled.cancel();
    assert_eq!(
        capability.replace_file("README.md", &hash, replacement, &cancelled),
        Err(FsError::Cancelled)
    );
    assert_eq!(fs::read(root.join("README.md")).unwrap(), original);
}

#[test]
fn skill_creation_is_exclusive_bounded_and_requires_existing_safe_directory() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    fs::create_dir_all(root.join(".echa/skills/example")).unwrap();
    let capability = open_root(&root);
    let cancellation = Cancellation::new();
    let content = b"---\nname: example\n---\nInstructions\n";
    let hash = capability
        .create_skill_file("example", content, &cancellation)
        .unwrap();
    assert_eq!(hash, sha256_hex(content));
    assert_eq!(
        fs::read(root.join(".echa/skills/example/SKILL.md")).unwrap(),
        content
    );
    assert_eq!(
        capability.create_skill_file("example", b"replacement", &cancellation),
        Err(FsError::PreconditionFailed)
    );
    assert_eq!(
        fs::read(root.join(".echa/skills/example/SKILL.md")).unwrap(),
        content
    );
    for name in ["../outside", "a/b", "A", "", "a:b", "-bad"] {
        assert_eq!(
            capability.create_skill_file(name, content, &cancellation),
            Err(FsError::InvalidPath)
        );
    }
    assert_eq!(
        capability
            .create_skill_file("missing", content, &cancellation)
            .unwrap(),
        sha256_hex(content)
    );
    assert_eq!(
        fs::read(root.join(".echa/skills/missing/SKILL.md")).unwrap(),
        content
    );
    assert_eq!(
        capability.create_skill_file("example", &vec![b'x'; 65_537], &cancellation),
        Err(FsError::LimitExceeded)
    );
    let cancelled = Cancellation::new();
    cancelled.cancel();
    assert_eq!(
        capability.create_skill_file("example", content, &cancelled),
        Err(FsError::Cancelled)
    );
    assert_eq!(
        fs::read_dir(root.join(".echa/skills/example"))
            .unwrap()
            .count(),
        1,
        "temporary files are cleaned up"
    );
}

#[test]
fn created_files_are_exclusive_and_rollback_checks_identity_and_content() {
    let mut tree = TempTree::new();
    let root = create_root(&tree);
    fs::create_dir_all(root.join("src")).unwrap();
    let outside = tree.path("outside");
    fs::create_dir_all(&outside).unwrap();
    create_junction(&mut tree, &root.join("linked"), &outside);
    let capability = open_root(&root);
    let cancellation = Cancellation::new();
    let (hash, identity) = capability.create_file("src/new.ts", b"export const x = 1;", &cancellation).unwrap();
    assert_eq!(hash, sha256_hex(b"export const x = 1;"));
    assert!(capability.create_file("src/new.ts", b"overwrite", &cancellation).is_err());
    assert!(capability.create_file("../outside/new.ts", b"bad", &cancellation).is_err());
    assert!(capability.create_file("linked/new.ts", b"bad", &cancellation).is_err());
    assert!(!outside.join("new.ts").exists());
    assert_eq!(capability.remove_created_file("src/new.ts", &sha256_hex(b"changed"), &identity, &cancellation), Err(FsError::PreconditionFailed));
    assert_eq!(capability.remove_created_file("src/new.ts", &hash, "0:0", &cancellation), Err(FsError::PreconditionFailed));
    fs::rename(root.join("src/new.ts"), root.join("src/original.ts")).unwrap();
    fs::write(root.join("src/new.ts"), b"export const x = 1;").unwrap();
    assert_eq!(capability.remove_created_file("src/new.ts", &hash, &identity, &cancellation), Err(FsError::PreconditionFailed));
    fs::remove_file(root.join("src/new.ts")).unwrap();
    fs::rename(root.join("src/original.ts"), root.join("src/new.ts")).unwrap();
    capability.remove_created_file("src/new.ts", &hash, &identity, &cancellation).unwrap();
    assert!(!root.join("src/new.ts").exists());
}

#[test]
fn skill_creation_refuses_existing_hardlink_and_reparse_directory() {
    let mut tree = TempTree::new();
    let root = create_root(&tree);
    let outside = tree.path("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::create_dir_all(root.join(".echa/skills/example")).unwrap();
    fs::write(outside.join("original.md"), b"original").unwrap();
    fs::hard_link(
        outside.join("original.md"),
        root.join(".echa/skills/example/SKILL.md"),
    )
    .unwrap();
    create_junction(&mut tree, &root.join(".echa/skills/linked"), &outside);
    let capability = open_root(&root);
    assert!(
        capability
            .create_skill_file("example", b"new", &Cancellation::new())
            .is_err()
    );
    assert_eq!(fs::read(outside.join("original.md")).unwrap(), b"original");
    assert_eq!(
        capability.create_skill_file("linked", b"new", &Cancellation::new()),
        Err(FsError::ReparsePoint)
    );
    assert!(!outside.join("SKILL.md").exists());
}

#[test]
fn concurrent_skill_creators_publish_exactly_one_complete_file() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    let first = open_root(&root);
    let second = open_root(&root);
    let barrier = Arc::new(Barrier::new(2));
    let other = barrier.clone();
    let left = std::thread::spawn(move || {
        barrier.wait();
        first.create_skill_file("concurrent", b"first complete", &Cancellation::new())
    });
    let right = std::thread::spawn(move || {
        other.wait();
        second.create_skill_file("concurrent", b"second complete", &Cancellation::new())
    });
    let outcomes = [left.join().unwrap(), right.join().unwrap()];
    assert_eq!(outcomes.iter().filter(|outcome| outcome.is_ok()).count(), 1);
    let content = fs::read(root.join(".echa/skills/concurrent/SKILL.md")).unwrap();
    assert!(content == b"first complete" || content == b"second complete");
    assert_eq!(
        fs::read_dir(root.join(".echa/skills/concurrent"))
            .unwrap()
            .count(),
        1
    );
}

fn create_directory_symlink(tree: &mut TempTree, link: &Path, target: &Path) {
    let link_w = wide_path(link);
    let target_w = wide_path(target);
    let flags = 1_u32 | 2_u32; // SYMBOLIC_LINK_FLAG_DIRECTORY | unprivileged create
    // SAFETY: both paths are nul-terminated UTF-16 strings owned for the call.
    let ok = unsafe { CreateSymbolicLinkW(link_w.as_ptr(), target_w.as_ptr(), flags) };
    assert!(ok, "CreateSymbolicLinkW failed with {}", unsafe {
        GetLastError()
    });
    tree.record_reparse(link, IO_REPARSE_TAG_SYMLINK);
}

fn create_junction(tree: &mut TempTree, link: &Path, target: &Path) {
    fs::create_dir(link).unwrap();
    let link_w = wide_path(link);
    // SAFETY: CreateFileW receives a live nul-terminated path and requests a reparse-point handle.
    let handle = unsafe {
        CreateFileW(
            link_w.as_ptr(),
            GENERIC_WRITE | FILE_WRITE_ATTRIBUTES,
            0,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            std::ptr::null_mut(),
        )
    };
    assert_ne!(
        handle,
        INVALID_HANDLE_VALUE,
        "CreateFileW failed with {}",
        unsafe { GetLastError() }
    );
    let (substitute, printable) = junction_names(target);
    let substitute: Vec<u16> = substitute.encode_utf16().collect();
    let printable: Vec<u16> = printable.encode_utf16().collect();
    let substitute_bytes = (substitute.len() * 2) as u16;
    let printable_bytes = (printable.len() * 2) as u16;
    // NTFS junction buffers contain a UTF-16 NUL between the substitute and
    // printable names. The name lengths themselves exclude their terminators.
    let printable_offset = substitute_bytes + 2;
    let path_bytes = (printable_offset + printable_bytes + 2) as usize;
    let data_length = 8 + path_bytes;
    let mut data = vec![0_u8; 16 + path_bytes];
    put_u32(&mut data, 0, IO_REPARSE_TAG_MOUNT_POINT);
    put_u16(&mut data, 4, data_length as u16);
    put_u16(&mut data, 6, 0);
    put_u16(&mut data, 8, 0);
    put_u16(&mut data, 10, substitute_bytes);
    put_u16(&mut data, 12, printable_offset);
    put_u16(&mut data, 14, printable_bytes);
    for (index, unit) in substitute.iter().enumerate() {
        put_u16(&mut data, 16 + index * 2, *unit);
    }
    for (index, unit) in printable.iter().enumerate() {
        put_u16(&mut data, 16 + printable_offset as usize + index * 2, *unit);
    }
    let mut returned = 0_u32;
    // SAFETY: the buffer follows REPARSE_DATA_BUFFER layout and is writable for the call duration.
    let ok = unsafe {
        DeviceIoControl(
            handle,
            FSCTL_SET_REPARSE_POINT,
            data.as_ptr().cast(),
            data.len() as u32,
            std::ptr::null_mut(),
            0,
            &mut returned,
            std::ptr::null_mut(),
        )
    };
    // SAFETY: handle came from CreateFileW and is closed exactly once here.
    unsafe {
        CloseHandle(handle);
    }
    assert_ne!(ok, 0, "FSCTL_SET_REPARSE_POINT failed with {}", unsafe {
        GetLastError()
    });
    tree.record_reparse(link, IO_REPARSE_TAG_MOUNT_POINT);
}

fn junction_names(target: &Path) -> (String, String) {
    let canonical = fs::canonicalize(target)
        .unwrap()
        .to_string_lossy()
        .into_owned();
    let printable = canonical
        .strip_prefix("\\\\?\\")
        .unwrap_or(&canonical)
        .to_owned();
    let substitute = if printable.starts_with("\\") {
        format!("\\??{printable}")
    } else {
        format!("\\??\\{printable}")
    };
    (substitute, printable)
}

fn delete_reparse_point(path: &Path, tag: u32) {
    let path_w = wide_path(path);
    // SAFETY: opens the named reparse object itself and never follows it.
    let handle = unsafe {
        CreateFileW(
            path_w.as_ptr(),
            GENERIC_WRITE | FILE_WRITE_ATTRIBUTES,
            0,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            std::ptr::null_mut(),
        )
    };
    if handle != INVALID_HANDLE_VALUE {
        let mut header = [0_u8; 8];
        put_u32(&mut header, 0, tag);
        put_u16(&mut header, 4, 0);
        put_u16(&mut header, 6, 0);
        let mut returned = 0_u32;
        // SAFETY: the buffer is an REPARSE_GUID_DATA_BUFFER header for the selected tag.
        unsafe {
            DeviceIoControl(
                handle,
                FSCTL_DELETE_REPARSE_POINT,
                header.as_ptr().cast(),
                header.len() as u32,
                std::ptr::null_mut(),
                0,
                &mut returned,
                std::ptr::null_mut(),
            );
            CloseHandle(handle);
        }
        // SAFETY: removes a directory symlink or an emptied directory junction after tag deletion.
        unsafe {
            RemoveDirectoryW(path_w.as_ptr());
        }
    }
}

fn wide_path(path: &Path) -> Vec<u16> {
    path.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn put_u16(buffer: &mut [u8], offset: usize, value: u16) {
    buffer[offset..offset + 2].copy_from_slice(&value.to_le_bytes());
}

fn put_u32(buffer: &mut [u8], offset: usize, value: u32) {
    buffer[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
}

#[test]
fn retained_root_handle_does_not_follow_root_rename_and_replacement() {
    let tree = TempTree::new();
    let root_path = create_root(&tree);
    fs::write(root_path.join("marker.txt"), "original-root").unwrap();
    let capability = open_root(&root_path);
    let held_path = tree.path("workspace-held");
    fs::rename(&root_path, &held_path).unwrap();
    fs::create_dir(&root_path).unwrap();
    fs::write(root_path.join("marker.txt"), "replacement-root").unwrap();

    let contents = capability
        .read_file("marker.txt", 64, &Cancellation::new())
        .unwrap();
    assert_eq!(contents, b"original-root");
}

#[test]
fn rejects_traversal_absolute_paths_and_alternate_data_stream_syntax() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    fs::write(root.join("note.txt"), "safe").unwrap();
    fs::write(tree.path("secret.txt"), "outside").unwrap();
    let capability = open_root(&root);
    let cancellation = Cancellation::new();

    assert_eq!(
        capability.read_file("..\\secret.txt", 128, &cancellation),
        Err(FsError::InvalidPath)
    );
    assert_eq!(
        capability.read_file("C:\\secret.txt", 128, &cancellation),
        Err(FsError::InvalidPath)
    );
    assert_eq!(
        capability.read_file("note.txt:secret", 128, &cancellation),
        Err(FsError::InvalidPath)
    );
    assert_eq!(
        capability.list_directory("\\outside", 10, &cancellation),
        Err(FsError::InvalidPath)
    );
}

#[test]
fn missing_paths_are_distinguished_from_files_and_invalid_paths() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    fs::write(root.join("note.txt"), "example").unwrap();
    let capability = open_root(&root);
    let cancellation = Cancellation::new();
    assert_eq!(
        capability.list_directory("missing", 10, &cancellation),
        Err(FsError::PathNotFound)
    );
    assert_eq!(
        capability.read_file("missing.txt", 128, &cancellation),
        Err(FsError::PathNotFound)
    );
    assert_eq!(
        capability.read_file("missing/note.txt", 128, &cancellation),
        Err(FsError::PathNotFound)
    );
    assert_eq!(
        capability.list_directory("note.txt", 10, &cancellation),
        Err(FsError::NotDirectory)
    );
    assert_eq!(
        capability.list_directory("../missing", 10, &cancellation),
        Err(FsError::InvalidPath)
    );
    assert_eq!(
        capability
            .read_file("note.txt", 128, &cancellation)
            .unwrap(),
        b"example"
    );
}

#[test]
fn bounded_reads_listing_search_and_cancellation_fail_closed() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    let docs = root.join("docs");
    fs::create_dir_all(&docs).unwrap();
    fs::write(docs.join("one.txt"), "needle in one\nsecond line").unwrap();
    fs::write(docs.join("two.txt"), "needle in two").unwrap();
    fs::write(docs.join("large.txt"), vec![b'x'; 64]).unwrap();
    let capability = open_root(&root);
    let cancellation = Cancellation::new();

    assert_eq!(
        capability
            .read_file("docs/one.txt", 128, &cancellation)
            .unwrap(),
        b"needle in one\nsecond line"
    );
    assert_eq!(
        capability.read_file("docs/large.txt", 8, &cancellation),
        Err(FsError::LimitExceeded)
    );
    assert_eq!(
        capability.read_file("docs/large.txt", MAX_READ_BYTES + 1, &cancellation),
        Err(FsError::LimitExceeded)
    );

    let page = capability.list_directory("docs", 1, &cancellation).unwrap();
    assert_eq!(page.entries.len(), 1);
    assert!(page.truncated);
    assert!(MAX_LIST_ENTRIES >= page.entries.len());

    let search = capability
        .search_text("needle", 1, 1024, 1, &cancellation)
        .unwrap();
    assert!(search.files_scanned <= 1);
    assert!(search.matches.len() <= 1);
    assert!(search.truncated);
    assert!(search.bytes_scanned <= 1024);
    assert!(MAX_SEARCH_BYTES >= search.bytes_scanned as usize);
    assert!(MAX_SEARCH_FILES >= search.files_scanned as usize);
    assert!(MAX_SEARCH_MATCHES >= search.matches.len());

    let cancelled = Cancellation::new();
    cancelled.cancel();
    assert_eq!(
        capability.list_directory("docs", 10, &cancelled),
        Err(FsError::Cancelled)
    );

    let during_search = Cancellation::new();
    let cancellation_handle = during_search.clone();
    let cancel_after_first_file =
        Box::new(move || cancellation_handle.cancel()) as Box<dyn FnMut()>;
    let result = capability.search_text_with_hook(
        "needle",
        10,
        1024,
        10,
        &during_search,
        Some(cancel_after_first_file),
    );
    assert_eq!(result, Err(FsError::Cancelled));
}

#[test]
fn search_excludes_private_generated_and_non_text_content() {
    let tree = TempTree::new();
    let root = create_root(&tree);
    let mut markers = Vec::new();
    let mut next_marker = 0_usize;

    for filename in [
        ".env",
        ".env.local",
        ".env.production.secret",
        ".npmrc",
        ".pypirc",
        "credentials.json",
        "client_secret.toml",
        "password.txt",
        "api-token.md",
        "private-key.pem",
        "id_rsa",
        "id_ed25519",
    ] {
        let marker = format!("ECHA_PRIVATE_FILENAME_MARKER_{next_marker:03}");
        next_marker += 1;
        fs::write(root.join(filename), &marker).unwrap();
        markers.push(marker);
    }

    for directory in [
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
        "ssh",
        "aws",
        "azure",
        "kube",
        "gnupg",
        "secrets",
        "credentials",
        "private",
        "tokens",
        "keys",
        "private-data",
    ] {
        let directory_path = root.join(directory);
        fs::create_dir_all(&directory_path).unwrap();
        let marker = format!("ECHA_PRIVATE_DIRECTORY_MARKER_{next_marker:03}");
        next_marker += 1;
        fs::write(directory_path.join("notes.md"), &marker).unwrap();
        markers.push(marker);
    }

    for filename in ["payload.bin", "runtime.log"] {
        let marker = format!("ECHA_UNINDEXED_EXTENSION_MARKER_{next_marker:03}");
        next_marker += 1;
        fs::write(root.join(filename), &marker).unwrap();
        markers.push(marker);
    }

    let bearer_marker = "ECHA_SECRET_CONTENT_BEARER_MARKER";
    let api_key_marker = "ECHA_SECRET_CONTENT_API_KEY_MARKER";
    let bearer_token = "A".repeat(40);
    // Construct a synthetic credential pattern for the content-rejection test.
    let synthetic_value = format!("sk-{}", "B".repeat(28));
    fs::write(
        root.join("source.ts"),
        format!("{bearer_marker}=Bearer {bearer_token}\n{api_key_marker}={synthetic_value}"),
    )
    .unwrap();
    markers.push(bearer_marker.to_owned());
    markers.push(api_key_marker.to_owned());

    let safe_marker = "ECHA_SAFE_MARKDOWN_MARKER";
    fs::write(
        root.join("README.md"),
        format!("# Workspace\n{safe_marker}\n"),
    )
    .unwrap();
    let text_marker = "ECHA_SAFE_TEXT_MARKER";
    fs::write(root.join("notes.txt"), text_marker).unwrap();
    let basename_marker = "ECHA_APPROVED_BASENAME_MARKER";
    fs::write(root.join("Dockerfile"), basename_marker).unwrap();
    let capability = open_root(&root);
    let cancellation = Cancellation::new();

    for marker in markers {
        let result = capability
            .search_text(
                &marker,
                MAX_SEARCH_FILES,
                MAX_SEARCH_BYTES,
                MAX_SEARCH_MATCHES,
                &cancellation,
            )
            .unwrap();
        assert!(
            result.matches.is_empty(),
            "private or unsupported content leaked for {marker}"
        );
    }

    let safe = capability
        .search_text(
            safe_marker,
            MAX_SEARCH_FILES,
            MAX_SEARCH_BYTES,
            MAX_SEARCH_MATCHES,
            &cancellation,
        )
        .unwrap();
    assert_eq!(safe.matches.len(), 1);
    assert_eq!(safe.matches[0].path, "README.md");

    let text = capability
        .search_text(
            text_marker,
            MAX_SEARCH_FILES,
            MAX_SEARCH_BYTES,
            MAX_SEARCH_MATCHES,
            &cancellation,
        )
        .unwrap();
    assert_eq!(text.matches.len(), 1);
    assert_eq!(text.matches[0].path, "notes.txt");

    let approved_basename = capability
        .search_text(
            basename_marker,
            MAX_SEARCH_FILES,
            MAX_SEARCH_BYTES,
            MAX_SEARCH_MATCHES,
            &cancellation,
        )
        .unwrap();
    assert_eq!(approved_basename.matches.len(), 1);
    assert_eq!(approved_basename.matches[0].path, "Dockerfile");
}

#[test]
fn existing_symlink_is_never_followed_for_reads_or_search() {
    let mut tree = TempTree::new();
    let root = create_root(&tree);
    let outside = tree.path("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("secret.txt"), "unique-outside-secret").unwrap();
    fs::write(outside.join("public.txt"), "outside public content").unwrap();
    create_directory_symlink(&mut tree, &root.join("linked"), &outside);
    let capability = open_root(&root);
    let cancellation = Cancellation::new();

    assert_eq!(
        capability.read_file("linked/secret.txt", 128, &cancellation),
        Err(FsError::ReparsePoint)
    );
    assert_eq!(
        capability.replace_file(
            "linked/public.txt",
            &sha256_hex(b"outside public content"),
            b"replacement",
            &cancellation,
        ),
        Err(FsError::ReparsePoint)
    );
    assert_eq!(
        fs::read(outside.join("public.txt")).unwrap(),
        b"outside public content"
    );
    let search = capability
        .search_text("unique-outside-secret", 10, 1024, 10, &cancellation)
        .unwrap();
    assert!(search.matches.is_empty());
}

#[test]
fn symlink_swap_after_parent_open_is_blocked_and_candidate_is_rejected() {
    let mut tree = TempTree::new();
    let root_path = create_root(&tree);
    let safe_path = root_path.join("safe");
    let outside = tree.path("outside");
    fs::create_dir(&safe_path).unwrap();
    fs::create_dir(&outside).unwrap();
    fs::write(safe_path.join("data.txt"), "from-held-directory").unwrap();
    fs::write(outside.join("data.txt"), "from-symlink-target").unwrap();
    create_directory_symlink(&mut tree, &root_path.join("replacement-link"), &outside);
    let capability = open_root(&root_path);
    let safe_original = tree.path("safe-original");
    let link_for_hook = safe_path.clone();
    let original_for_hook = safe_original.clone();
    let blocked = Arc::new(AtomicBool::new(false));
    let blocked_in_hook = Arc::clone(&blocked);
    let hook = Box::new(move |component: &str| {
        if component == "safe" {
            blocked_in_hook.store(
                fs::rename(&link_for_hook, &original_for_hook).is_err(),
                Ordering::Release,
            );
        }
    }) as Box<dyn FnMut(&str)>;
    let contents = capability
        .read_file_with_hook("safe/data.txt", 128, &Cancellation::new(), Some(hook))
        .unwrap();
    assert_eq!(contents, b"from-held-directory");
    assert!(
        blocked.load(Ordering::Acquire),
        "an open descendant must block its symlink swap"
    );
    assert_eq!(
        capability
            .read_file("safe/data.txt", 128, &Cancellation::new())
            .unwrap(),
        b"from-held-directory"
    );
    assert_eq!(
        capability.read_file("replacement-link/data.txt", 128, &Cancellation::new()),
        Err(FsError::ReparsePoint)
    );
}

#[test]
fn junction_swap_after_parent_open_is_blocked_and_candidate_is_rejected() {
    let mut tree = TempTree::new();
    let root_path = create_root(&tree);
    let safe_path = root_path.join("safe");
    let outside = tree.path("junction-target");
    fs::create_dir(&safe_path).unwrap();
    fs::create_dir(&outside).unwrap();
    fs::write(safe_path.join("data.txt"), "from-held-directory").unwrap();
    fs::write(outside.join("data.txt"), "from-junction-target").unwrap();
    create_junction(&mut tree, &root_path.join("replacement-junction"), &outside);
    let capability = open_root(&root_path);
    let safe_original = tree.path("safe-junction-original");
    let link_for_hook = safe_path.clone();
    let original_for_hook = safe_original.clone();
    let blocked = Arc::new(AtomicBool::new(false));
    let blocked_in_hook = Arc::clone(&blocked);
    let hook = Box::new(move |component: &str| {
        if component == "safe" {
            blocked_in_hook.store(
                fs::rename(&link_for_hook, &original_for_hook).is_err(),
                Ordering::Release,
            );
        }
    }) as Box<dyn FnMut(&str)>;
    let contents = capability
        .read_file_with_hook("safe/data.txt", 128, &Cancellation::new(), Some(hook))
        .unwrap();
    assert_eq!(contents, b"from-held-directory");
    assert!(
        blocked.load(Ordering::Acquire),
        "an open descendant must block its junction swap"
    );
    assert_eq!(
        capability
            .read_file("safe/data.txt", 128, &Cancellation::new())
            .unwrap(),
        b"from-held-directory"
    );
    assert_eq!(
        capability.read_file("replacement-junction/data.txt", 128, &Cancellation::new()),
        Err(FsError::ReparsePoint)
    );
}
