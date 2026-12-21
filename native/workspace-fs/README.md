# ECHA native workspace filesystem

This Windows-only N-API capability provides an opaque, retained directory handle and bounded read, list, and literal text search operations. It has no process, shell, mutation, plugin-loading, or network API. The crate uses `napi` 3.16.3, `napi-derive` 3.7.2, `napi-build` 2.7.0, and `windows-sys` 0.61.2.

## Build and test

On Windows with the MSVC Rust target and Node.js 24 or newer:

```powershell
cargo test --manifest-path native/workspace-fs/Cargo.toml
cargo build --release --manifest-path native/workspace-fs/Cargo.toml
Copy-Item native/workspace-fs/target/release/echa_workspace_fs.dll native/workspace-fs/target/release/echa_workspace_fs.node
node native/workspace-fs/smoke-test.cjs
```

Cargo emits `native/workspace-fs/target/release/echa_workspace_fs.dll`. For Node.js, package it with a `.node` extension (for example `echa_workspace_fs.win32-x64-msvc.node`) and load it from trusted server-side code. Do not load it in the renderer. `smoke-test.cjs` exercises the compiled N-API read/list/search surface, path rejection, and cancellation.

## N-API surface

```ts
import { CancellationToken, openWorkspaceRoot } from './echa_workspace_fs.win32-x64-msvc.node';
import { statSync } from 'node:fs';

const identity = statSync(canonicalWorkspacePath, { bigint: true });
const root = openWorkspaceRoot(canonicalWorkspacePath, identity.dev.toString(), identity.ino.toString());
// Native open compares the retained handle's volume serial and file ID with this persisted identity.
const cancel = new CancellationToken();
const bytes: Buffer = await root.readFile('src/index.ts', 1_048_576, cancel);
const page = await root.listDirectory('src', 200, cancel);
const matches = await root.searchText('workspace boundary', 128, 8_388_608, 100, cancel);
cancel.cancel();
root.close(); // release the root handle when the authorized task ends
```

`readFile` caps reads at 1 MiB; `listDirectory` returns at most 512 entries and indicates truncation; `searchText` caps traversal at 128 files, 256 KiB per file, 8 MiB total, and 100 matches. Lower limits are accepted. Relative paths are required, and traversal, drive/UNC prefixes, device paths, NULs, and alternate data stream syntax are rejected. Search and list results are bounded. Cancellation is checked between component opens, directory batches, files, matches, and read chunks.

The server must select and authorize the workspace before calling `openWorkspaceRoot`; it must pass the persisted device and inode identity captured for that selected root. The native module compares those values with the actual retained directory handle before returning the capability. Keep the `WorkspaceRoot` object alive for the grant's lifetime and discard it when the grant is revoked. The returned object does not expose its native handle or accepted absolute path.

## Windows implementation

The root is opened from a local drive volume root through `NtCreateFile`. Every subsequent path component is opened as a single name relative to the already-held parent directory handle with `FILE_OPEN_REPARSE_POINT`; the returned handle is queried for reparse and object-type attributes before it can be used as the next parent. Files are opened and read through the resulting handle, never reopened by a reconstructed absolute path. Multi-link files are rejected. Descendant directory handles deny delete sharing while an operation uses them as a relative-open anchor, which blocks a concurrent symlink or junction rename-and-replace attempt; the deterministic tests verify both swap attempts fail closed. Root rename/replacement leaves the capability bound to the original open directory object.

Writes validate the expected SHA-256, block ordinary concurrent content-write opens, stage a bounded temporary file relative to the held parent, recheck the destination hash, then atomically rename the temporary file into place. A per-directory named mutex serializes cooperating ECHA writers across processes in the same logon session. This is not a filesystem compare-and-swap: Windows' handle-relative rename API has no expected-hash or expected-file-ID condition. A non-cooperating process can rename or replace the destination in the short interval after the final hash check and before rename; the post-rename verification detects unexpected installed bytes but cannot recover a destination entry overwritten during that race. Attempts to hold a deny-delete target handle through commit fail with `STATUS_SHARING_VIOLATION`, so the capability does not claim protection against that final namespace race.

All APIs fail closed on unsupported roots, identity mismatches, reparse points, invalid paths, oversized operations, and cancellation. This module is a capability primitive; it does not perform authentication, project authorization, auditing, or task grants and must be called only after the authenticated service has established those policies.
