/// A cooperatively cancellable native workspace operation token.
export declare class CancellationToken {
  constructor();
  cancel(): void;
}

export interface NativeDirectoryEntry {
  name: string;
  kind: "file" | "directory" | "reparse";
  size: number;
}

export interface NativeDirectoryPage {
  entries: NativeDirectoryEntry[];
  truncated: boolean;
}

export interface NativeSearchMatch {
  path: string;
  line: number;
  excerpt: string;
}

export interface NativeSearchPage {
  matches: NativeSearchMatch[];
  filesScanned: number;
  bytesScanned: number;
  truncated: boolean;
}

export interface NativeReplaceResult {
  originalSha256: string;
  updatedSha256: string;
  rollbackId?: string;
}

/** Opaque capability to one already-authorized local workspace root. */
export declare class WorkspaceRoot {
  readFile(relativePath: string, maxBytes?: number, cancellation?: CancellationToken): Promise<Buffer>;
  listDirectory(relativePath?: string, maxEntries?: number, cancellation?: CancellationToken): Promise<NativeDirectoryPage>;
  searchText(query: string, maxFiles?: number, maxBytes?: number, maxMatches?: number, cancellation?: CancellationToken): Promise<NativeSearchPage>;
  replaceFile(relativePath: string, expectedSha256: string, replacement: Buffer, cancellation?: CancellationToken): Promise<NativeReplaceResult>;
  /** Atomically creates .echa/skills/<name>/SKILL.md, provisioning safe directories. Returns its SHA-256. */
  createSkillFile(name: string, content: Buffer, cancellation?: CancellationToken): Promise<string>;
  rollbackFile(rollbackId: string, expectedCurrentSha256: string, cancellation?: CancellationToken): Promise<NativeReplaceResult>;
  close(): void;
}

/**
 * Open a local drive path, verify the held directory handle against its persisted volume and
 * file identity, and retain that handle as the workspace capability.
 */
export declare function openWorkspaceRoot(
  absoluteRoot: string,
  expectedDevice: string,
  expectedInode: string,
): WorkspaceRoot;
