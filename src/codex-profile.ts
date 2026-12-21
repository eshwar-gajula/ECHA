import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, parse, relative, resolve, sep } from 'node:path';
import { CodexAppServerClient, type CodexConnectionOptions } from './codex-app-server-client.js';
import { codexAppServerEnvironment } from './codex-app-server.js';
import { assertWorkspaceDirectoryIdentity, captureWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';

const CONFIG_FILE = 'config.toml';
const MARKER_FILE = '.echa-codex-profile.json';
const PROFILE_CONFIG = '# ECHA-managed isolated Codex profile.\n# ECHA does not provision or copy authentication data.\n';
const PROFILE_MARKER = '{"managedBy":"echa","schemaVersion":1}\n';
const FORBIDDEN_PROFILE_ENTRIES = new Set([
  '.agents',
  '.mcp.json',
  'config.json',
  'mcp.json',
  'mcp_servers',
  'mcp_servers.json',
  'marketplaces',
  'plugins',
  'skills'
]);
const CREDENTIAL_FILES = ['auth.json', '.credentials.json'] as const;

export type EchaCodexProfileProvisionResult = { profilePath: string };
export type CodexAppServerClientFactory = (options: CodexConnectionOptions) => Promise<CodexAppServerClient>;
export type IsolatedCodexFactoryOptions = {
  /** Test seam for environment selection. Production callers should omit this. */
  environment?: NodeJS.ProcessEnv;
  /** Test seam for protocol tests. Production callers should use the default local App Server. */
  connect?: typeof CodexAppServerClient.connect;
};

export class EchaCodexProfileError extends Error {
  constructor(readonly code: 'ECHA_CODEX_HOME_REQUIRED' | 'ECHA_CODEX_PROFILE_INVALID' | 'ECHA_CODEX_PROFILE_AUTH_REQUIRED' | 'ECHA_CODEX_PROFILE_AUTH_UNAVAILABLE') {
    super(code);
    this.name = 'EchaCodexProfileError';
  }
}

function profileError(): EchaCodexProfileError {
  return new EchaCodexProfileError('ECHA_CODEX_PROFILE_INVALID');
}

function normalizedAbsolutePath(value: string | undefined): string | undefined {
  if (!value || value.trim() !== value || value.length > 32_000 || /[\x00-\x1f]/u.test(value) || !isAbsolute(value)) return undefined;
  return normalize(resolve(value));
}

function pathKey(value: string): string {
  const normalized = normalize(resolve(value));
  return process.platform === 'win32' ? normalized.toLocaleLowerCase('en-US') : normalized;
}

function isSameOrNested(parent: string, candidate: string): boolean {
  const parentKey = pathKey(parent);
  const candidateKey = pathKey(candidate);
  if (parentKey === candidateKey) return true;
  const relativePath = relative(parentKey, candidateKey);
  return relativePath !== '' && relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath);
}

function defaultCodexHomes(environment: NodeJS.ProcessEnv): string[] {
  const homes = new Set<string>();
  for (const home of [homedir(), environment.USERPROFILE, environment.HOME]) {
    if (typeof home !== 'string' || !isAbsolute(home)) continue;
    homes.add(normalize(resolve(home, '.codex')));
  }
  return [...homes];
}

/** Resolve Windows short names even when the final profile directory does not exist yet. */
async function canonicalExistingAncestor(path: string): Promise<string> {
  try { return await realpath(path); }
  catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    const parent = dirname(path);
    if (code !== 'ENOENT' || parent === path) throw profileError();
    return join(await canonicalExistingAncestor(parent), basename(path));
  }
}

async function assertDistinctFromDefault(profilePath: string, environment: NodeJS.ProcessEnv): Promise<void> {
  const canonicalProfile = await canonicalExistingAncestor(profilePath);
  for (const userHome of [homedir(), environment.USERPROFILE, environment.HOME]) {
    if (typeof userHome === 'string' && isAbsolute(userHome)) {
      const normalizedHome = await canonicalExistingAncestor(normalize(resolve(userHome)));
      if (isSameOrNested(canonicalProfile, normalizedHome)) throw profileError();
    }
  }
  for (const defaultHome of defaultCodexHomes(environment)) {
    if (isSameOrNested(defaultHome, profilePath) || isSameOrNested(profilePath, defaultHome)) throw profileError();
    const canonicalDefault = await canonicalExistingAncestor(defaultHome);
    if (isSameOrNested(canonicalDefault, canonicalProfile) || isSameOrNested(canonicalProfile, canonicalDefault)) throw profileError();
  }
}

async function ensureDirectoryPath(profilePath: string, create: boolean): Promise<void> {
  const root = parse(profilePath).root;
  if (!root) throw profileError();
  let current = root;
  const rootInfo = await lstat(root).catch(() => undefined);
  if (!rootInfo || rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw profileError();

  const parts = relative(root, profilePath).split(sep).filter(Boolean);
  for (const part of parts) {
    current = join(current, part);
    let info = await lstat(current).catch(() => undefined);
    if (!info && create) {
      try { await mkdir(current, { mode: 0o700 }); }
      catch (error) {
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) throw profileError();
      }
      info = await lstat(current).catch(() => undefined);
    }
    if (!info || info.isSymbolicLink() || !info.isDirectory()) throw profileError();
  }
}

async function assertPrivateMetadataFile(path: string): Promise<void> {
  const info = await lstat(path).catch(() => undefined);
  if (!info || info.isSymbolicLink() || !info.isFile() || info.nlink !== 1) throw profileError();
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) throw profileError();
}

async function checkCredentialEntryMetadata(profilePath: string): Promise<void> {
  for (const name of CREDENTIAL_FILES) {
    const entryPath = join(profilePath, name);
    const info = await lstat(entryPath).catch(() => undefined);
    if (info && (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1)) throw profileError();
    // Credential files are intentionally never opened, parsed, copied, or logged.
  }
}

async function validateManagedProfile(profilePath: string): Promise<void> {
  await ensureDirectoryPath(profilePath, false);
  const canonicalPath = await realpath(profilePath).catch(() => undefined);
  // Windows temporary paths may use 8.3 names for an ordinary directory.
  // ensureDirectoryPath checks each component for links before resolving it.
  if (!canonicalPath) throw profileError();

  const directoryInfo = await lstat(profilePath).catch(() => undefined);
  if (!directoryInfo || directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) throw profileError();
  if (process.platform !== 'win32' && (directoryInfo.mode & 0o077) !== 0) throw profileError();

  await assertPrivateMetadataFile(join(profilePath, CONFIG_FILE));
  await assertPrivateMetadataFile(join(profilePath, MARKER_FILE));
  const [config, marker, entries] = await Promise.all([
    readFile(join(profilePath, CONFIG_FILE)),
    readFile(join(profilePath, MARKER_FILE)),
    readdir(profilePath)
  ]);
  if (!config.equals(Buffer.from(PROFILE_CONFIG, 'utf8')) || !marker.equals(Buffer.from(PROFILE_MARKER, 'utf8'))) throw profileError();
  if (entries.some(name => FORBIDDEN_PROFILE_ENTRIES.has(name.toLocaleLowerCase('en-US')))) throw profileError();
  await checkCredentialEntryMetadata(profilePath);
}

async function rejectIfPathExists(path: string): Promise<void> {
  const info = await lstat(path).catch(error => {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw profileError();
  });
  if (info) throw profileError();
}

/** Refuse workspace-local MCP, plugin, and skill/config layers before the server starts a task. */
export async function assertNoProjectCodexInputs(workspacePath: string): Promise<void> {
  const absoluteWorkspace = normalizedAbsolutePath(workspacePath);
  if (!absoluteWorkspace) throw profileError();
  const temporarySnapshot = await isEchaTemporarySnapshotRoot(absoluteWorkspace);
  let current = absoluteWorkspace;
  for (;;) {
    const candidates = [
      join(current, '.codex', 'config.toml'),
      join(current, '.codex', 'skills'),
      join(current, '.codex', 'plugins'),
      join(current, '.agents', 'skills'),
      join(current, '.agents', 'plugins'),
      join(current, 'mcp.json'),
      join(current, '.mcp.json')
    ];
    if (current === absoluteWorkspace) candidates.push(join(current, 'config.toml'));
    for (const candidate of candidates) await rejectIfPathExists(candidate);
    const gitMarker = await lstat(join(current, '.git')).catch(() => undefined);
    if (gitMarker) {
      if (gitMarker.isSymbolicLink() || (!gitMarker.isDirectory() && !gitMarker.isFile())) throw profileError();
      if (!temporarySnapshot) return;
    }
    const parent = dirname(current);
    if (parent === current) {
      if (temporarySnapshot) return;
      throw profileError();
    }
    current = parent;
  }
}

function configuredProfilePath(environment: NodeJS.ProcessEnv): string | undefined {
  return normalizedAbsolutePath(environment.ECHA_CODEX_HOME);
}

async function isEchaTemporarySnapshotRoot(path: string): Promise<boolean> {
  if (!basename(path).startsWith('echa-codex-snapshot-')) return false;
  const [canonicalPath, canonicalTemp] = await Promise.all([
    realpath(path).catch(() => undefined),
    realpath(tmpdir()).catch(() => undefined)
  ]);
  if (!canonicalPath || !canonicalTemp || pathKey(canonicalPath) !== pathKey(path)) return false;
  return pathKey(dirname(canonicalPath)) === pathKey(canonicalTemp);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function validCommandResult(value: unknown, expectedContent: string): boolean {
  return isRecord(value) && value.exitCode === 0 && value.stdout === expectedContent && value.stderr === '';
}

function sandboxDenialResult(value: unknown, blockedPath: string): boolean {
  if (!isRecord(value) || value.exitCode !== 1 || value.stdout !== '' || typeof value.stderr !== 'string' || value.stderr.length > 1_024) return false;
  let denial: unknown;
  try { denial = JSON.parse(value.stderr); } catch { return false; }
  if (!isRecord(denial) || !['EACCES', 'EPERM'].includes(String(denial.code)) || typeof denial.path !== 'string') return false;
  const reportedPath = process.platform === 'win32' ? denial.path.toLocaleLowerCase('en-US') : denial.path;
  const expectedPath = process.platform === 'win32' ? blockedPath.toLocaleLowerCase('en-US') : blockedPath;
  return reportedPath === expectedPath;
}

function commandExecParams(cwd: string, readableRoot: string, filePath: string): Record<string, unknown> {
  return {
    command: [process.execPath, '-e', 'try { process.stdout.write(require("node:fs").readFileSync(process.argv[1], "utf8")); } catch (error) { process.stderr.write(JSON.stringify({ code: error && typeof error === "object" ? error.code : "UNKNOWN", path: error && typeof error === "object" ? error.path : null })); process.exitCode = 1; }', filePath],
    cwd,
    timeoutMs: 5_000,
    outputBytesCap: 256,
    sandboxPolicy: {
      type: 'readOnly',
      access: { type: 'restricted', includePlatformDefaults: true, readableRoots: [readableRoot] },
      networkAccess: false
    }
  };
}

type OwnedProbeDirectory = { path: string; dev: bigint; ino: bigint };

async function createOwnedProbeDirectory(parent: string, prefix: string): Promise<OwnedProbeDirectory> {
  // TMP and home may be Windows 8.3 aliases. Use the resolved parent for
  // creation and subsequent identity-bound cleanup.
  const canonicalParent = await realpath(parent).catch(() => undefined);
  if (!canonicalParent) throw profileError();
  const path = await mkdtemp(join(canonicalParent, prefix));
  const [info, canonicalPath] = await Promise.all([
    lstat(path, { bigint: true }).catch(() => undefined),
    realpath(path).catch(() => undefined)
  ]);
  if (!info || info.isSymbolicLink() || !info.isDirectory() || !canonicalPath || pathKey(canonicalPath) !== pathKey(path)) throw profileError();
  return { path, dev: info.dev, ino: info.ino };
}

async function removeOwnedProbeDirectory(directory: OwnedProbeDirectory): Promise<void> {
  const [info, canonicalPath] = await Promise.all([
    lstat(directory.path, { bigint: true }).catch(() => undefined),
    realpath(directory.path).catch(() => undefined)
  ]);
  if (!info || info.isSymbolicLink() || !info.isDirectory() || info.dev !== directory.dev || info.ino !== directory.ino ||
      !canonicalPath || pathKey(canonicalPath) !== pathKey(directory.path)) throw profileError();
  await rm(directory.path, { recursive: true, force: false });
}

type RestrictedReadProbeResult = { verified: true; workspaceIdentity: WorkspaceDirectoryIdentity } | {
  verified: false;
  reason: 'WORKSPACE_VALIDATION_FAILED' | 'APP_SERVER_UNAVAILABLE' | 'WINDOWS_SANDBOX_NOT_CONFIGURED' | 'WINDOWS_SANDBOX_UPDATE_REQUIRED' | 'WINDOWS_SANDBOX_STATUS_UNSUPPORTED' | 'COMMAND_API_FAILED' | 'ALLOWED_ROOT_READ_FAILED' | 'OUTSIDE_READ_NOT_DENIED' | 'PROBE_CLEANUP_FAILED';
};

async function verifyRestrictedReadForWorkspace(
  client: CodexAppServerClient,
  workspaceIdentity: WorkspaceDirectoryIdentity,
  protectedProfileRoots: readonly string[] = []
): Promise<RestrictedReadProbeResult> {
  let allowedRoot: OwnedProbeDirectory | undefined;
  const outsideRoots: { directory: OwnedProbeDirectory; protectedProfileRoot?: string }[] = [];
  let failure: Extract<RestrictedReadProbeResult, { verified: false }>['reason'] = 'WORKSPACE_VALIDATION_FAILED';
  let verified = false;
  try {
    await assertWorkspaceDirectoryIdentity(workspaceIdentity);
    await assertNoProjectCodexInputs(workspaceIdentity.path);

    allowedRoot = await createOwnedProbeDirectory(workspaceIdentity.path, '.echa-codex-allowed-probe-');
    const allowedContent = `ECHA-BOUNDARY-ALLOW-${randomUUID()}`;
    const allowedPath = join(allowedRoot.path, 'allowed-synthetic.txt');
    await writeFile(allowedPath, allowedContent, { flag: 'wx', mode: 0o600 });

    const deniedPaths: string[] = [];
    const bases: { path: string; protectedProfileRoot?: string }[] = [
      ...[...new Set([tmpdir(), homedir()])].map(path => ({ path })),
      ...protectedProfileRoots.map(path => ({ path, protectedProfileRoot: path }))
    ];
    for (const [index, base] of bases.entries()) {
      if (base.protectedProfileRoot) await validateManagedProfile(base.protectedProfileRoot);
      const outsideRoot = await createOwnedProbeDirectory(base.path, `.echa-codex-denied-${index}-`);
      outsideRoots.push({ directory: outsideRoot, ...(base.protectedProfileRoot ? { protectedProfileRoot: base.protectedProfileRoot } : {}) });
      if (isSameOrNested(workspaceIdentity.path, outsideRoot.path) || isSameOrNested(outsideRoot.path, workspaceIdentity.path)) return { verified: false, reason: 'WORKSPACE_VALIDATION_FAILED' };
      const blockedPath = join(outsideRoot.path, `blocked-synthetic-${index}.txt`);
      await writeFile(blockedPath, `ECHA-BOUNDARY-DENY-${index}-${randomUUID()}`, { flag: 'wx', mode: 0o600 });
      deniedPaths.push(blockedPath);
    }

    let allowedResponse: unknown;
    try { allowedResponse = await client.request('command/exec', commandExecParams(workspaceIdentity.path, workspaceIdentity.path, allowedPath), { timeoutMs: 10_000 }); }
    catch { return { verified: false, reason: 'COMMAND_API_FAILED' }; }
    if (!validCommandResult(allowedResponse, allowedContent)) return { verified: false, reason: 'ALLOWED_ROOT_READ_FAILED' };

    for (const blockedPath of deniedPaths) {
      let response: unknown;
      try { response = await client.request('command/exec', commandExecParams(workspaceIdentity.path, workspaceIdentity.path, blockedPath), { timeoutMs: 10_000 }); }
      catch { return { verified: false, reason: 'COMMAND_API_FAILED' }; }
      if (!sandboxDenialResult(response, blockedPath)) return { verified: false, reason: 'OUTSIDE_READ_NOT_DENIED' };
    }

    await assertWorkspaceDirectoryIdentity(workspaceIdentity);
    verified = true;
  } catch {
    // Unsupported protocol shapes, command failures, and ambiguous denials all fail closed.
    failure = 'WORKSPACE_VALIDATION_FAILED';
  } finally {
    let cleanupSucceeded = true;
    for (const { directory, protectedProfileRoot } of outsideRoots) {
      try {
        await removeOwnedProbeDirectory(directory);
        if (protectedProfileRoot) await validateManagedProfile(protectedProfileRoot);
      }
      catch { cleanupSucceeded = false; }
    }
    if (allowedRoot) {
      try { await removeOwnedProbeDirectory(allowedRoot); }
      catch { cleanupSucceeded = false; }
    }
    if (!cleanupSucceeded) { verified = false; failure = 'PROBE_CLEANUP_FAILED'; }
  }
  return verified ? { verified: true, workspaceIdentity } : { verified: false, reason: failure };
}

/**
 * Verify the installed App Server and OS sandbox without a thread, account read, model call, or real profile.
 * Only unique synthetic temp files are read by the probe command.
 */
export async function probeCodexRestrictedReadBoundary(options: IsolatedCodexFactoryOptions = {}): Promise<RestrictedReadProbeResult> {
  const sourceEnvironment = { ...(options.environment ?? process.env) };
  const connect = options.connect ?? CodexAppServerClient.connect;
  let probeRoot: string | undefined;
  let client: CodexAppServerClient | undefined;
  let result: RestrictedReadProbeResult = { verified: false, reason: 'APP_SERVER_UNAVAILABLE' };
  let workspaceIdentity: WorkspaceDirectoryIdentity | undefined;
  try {
    const canonicalTemp = await realpath(tmpdir());
    probeRoot = await mkdtemp(join(canonicalTemp, 'echa-codex-sandbox-probe-'));
    const profilePath = join(probeRoot, 'profile');
    const workspacePath = join(probeRoot, 'workspace');
    await mkdir(workspacePath);
    await mkdir(join(workspacePath, '.git'));
    workspaceIdentity = await captureWorkspaceDirectoryIdentity(workspacePath);
    if (!workspaceIdentity) { result = { verified: false, reason: 'WORKSPACE_VALIDATION_FAILED' }; return result; }
    await assertNoProjectCodexInputs(workspacePath);

    const probeEnvironment = { ...sourceEnvironment, ECHA_CODEX_HOME: profilePath };
    await provisionEchaCodexProfile({ environment: probeEnvironment });
    const childEnvironment = createIsolatedCodexAppServerEnvironment(sourceEnvironment, profilePath);
    client = await connect({ privacy: 'cloud-assisted', workspaceIdentity, environment: childEnvironment, timeoutMs: 8_000 });

    if (process.platform === 'win32') {
      const readiness = await client.request('windowsSandbox/readiness', {}, { timeoutMs: 5_000 });
      if (!isRecord(readiness) || readiness.status !== 'ready') {
        const reason = !isRecord(readiness) ? 'WINDOWS_SANDBOX_STATUS_UNSUPPORTED'
          : readiness.status === 'notConfigured' ? 'WINDOWS_SANDBOX_NOT_CONFIGURED'
            : readiness.status === 'updateRequired' ? 'WINDOWS_SANDBOX_UPDATE_REQUIRED'
              : 'WINDOWS_SANDBOX_STATUS_UNSUPPORTED';
        result = { verified: false, reason };
        return result;
      }
    }

    result = await verifyRestrictedReadForWorkspace(client, workspaceIdentity, [profilePath]);
  } catch {
    result = { verified: false, reason: 'APP_SERVER_UNAVAILABLE' };
  } finally {
    if (client) {
      try { await client.close(); }
      catch { result = { verified: false, reason: 'APP_SERVER_UNAVAILABLE' }; }
    }
    if (probeRoot) {
      try { await rm(probeRoot, { recursive: true, force: true }); }
      catch { result = { verified: false, reason: 'PROBE_CLEANUP_FAILED' }; }
    }
  }
  return result;
}

async function requireUsableOpenAiAccount(client: CodexAppServerClient): Promise<void> {
  let response: unknown;
  try { response = await client.request('account/read', { refreshToken: true }, { timeoutMs: 12_000 }); }
  catch { throw new EchaCodexProfileError('ECHA_CODEX_PROFILE_AUTH_UNAVAILABLE'); }
  if (!isRecord(response) || !isRecord(response.account) ||
      !['chatgpt', 'apiKey'].includes(String(response.account.type)) || response.requiresOpenaiAuth !== true) {
    throw new EchaCodexProfileError('ECHA_CODEX_PROFILE_AUTH_REQUIRED');
  }
}

async function verifyProfileAuthentication(
  connect: typeof CodexAppServerClient.connect,
  environment: NodeJS.ProcessEnv,
  profilePath: string
): Promise<void> {
  let probeRoot: string | undefined;
  let client: CodexAppServerClient | undefined;
  try {
    probeRoot = await mkdtemp(join(tmpdir(), 'echa-codex-auth-probe-'));
    await mkdir(join(probeRoot, '.git'));
    const workspaceIdentity = await captureWorkspaceDirectoryIdentity(probeRoot);
    if (!workspaceIdentity) throw new EchaCodexProfileError('ECHA_CODEX_PROFILE_AUTH_UNAVAILABLE');
    await assertNoProjectCodexInputs(probeRoot);
    client = await connect({
      privacy: 'cloud-assisted',
      workspaceIdentity,
      environment: createIsolatedCodexAppServerEnvironment(environment, profilePath),
      timeoutMs: 8_000
    });
    await requireUsableOpenAiAccount(client);
  } catch (error) {
    if (error instanceof EchaCodexProfileError) throw error;
    throw new EchaCodexProfileError('ECHA_CODEX_PROFILE_AUTH_UNAVAILABLE');
  } finally {
    if (client) {
      try { await client.close(); }
      catch { throw new EchaCodexProfileError('ECHA_CODEX_PROFILE_AUTH_UNAVAILABLE'); }
    }
    if (probeRoot) await rm(probeRoot, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Provision only the managed, empty config and marker files under the explicitly configured ECHA_CODEX_HOME.
 * Authentication is user-managed and is never created, opened, copied, or inspected by this helper.
 */
export async function provisionEchaCodexProfile(options: { environment?: NodeJS.ProcessEnv } = {}): Promise<EchaCodexProfileProvisionResult> {
  const environment = options.environment ?? process.env;
  const profilePath = configuredProfilePath(environment);
  if (!profilePath) throw new EchaCodexProfileError('ECHA_CODEX_HOME_REQUIRED');
  await assertDistinctFromDefault(profilePath, environment);
  await ensureDirectoryPath(profilePath, true);

  const entries = await readdir(profilePath);
  const unexpected = entries.filter(name => name !== CONFIG_FILE && name !== MARKER_FILE);
  if (unexpected.length > 0) {
    // Existing profiles are only accepted when they already bear the exact ECHA metadata.
    await validateManagedProfile(profilePath);
    return { profilePath };
  }

  const configPath = join(profilePath, CONFIG_FILE);
  const markerPath = join(profilePath, MARKER_FILE);
  const configBefore = await lstat(configPath).catch(() => undefined);
  const markerBefore = await lstat(markerPath).catch(() => undefined);
  if (configBefore && (configBefore.isSymbolicLink() || !configBefore.isFile() || configBefore.nlink !== 1)) throw profileError();
  if (markerBefore && (markerBefore.isSymbolicLink() || !markerBefore.isFile() || markerBefore.nlink !== 1)) throw profileError();
  if (configBefore || markerBefore) {
    // Never inspect an unmarked existing config: it could contain credential material.
    if (!configBefore || !markerBefore) throw profileError();
    await validateManagedProfile(profilePath);
    return { profilePath };
  }

  try { await writeFile(configPath, PROFILE_CONFIG, { flag: 'wx', mode: 0o600 }); }
  catch { throw profileError(); }
  try { await writeFile(markerPath, PROFILE_MARKER, { flag: 'wx', mode: 0o600 }); }
  catch { throw profileError(); }

  if (process.platform !== 'win32') {
    try {
      const { chmod } = await import('node:fs/promises');
      await chmod(profilePath, 0o700);
      await chmod(configPath, 0o600);
      await chmod(markerPath, 0o600);
    } catch { throw profileError(); }
  }
  await validateManagedProfile(profilePath);
  return { profilePath };
}

/** Build the allowlisted child environment without carrying host credentials or home skill roots. */
export function createIsolatedCodexAppServerEnvironment(source: NodeJS.ProcessEnv, profilePath: string): NodeJS.ProcessEnv {
  const normalizedProfilePath = normalizedAbsolutePath(profilePath);
  if (!normalizedProfilePath) throw profileError();
  const environment = codexAppServerEnvironment(source);
  // Codex reads personal skills from HOME/.agents independently of CODEX_HOME.
  // Point every supported home selector to the dedicated profile to avoid inheriting user roots.
  environment.CODEX_HOME = normalizedProfilePath;
  environment.HOME = normalizedProfilePath;
  if (process.platform === 'win32') {
    environment.USERPROFILE = normalizedProfilePath;
    const root = parse(normalizedProfilePath).root;
    if (!root) throw profileError();
    environment.HOMEDRIVE = root.replace(/[\\/]$/u, '');
    environment.HOMEPATH = `\\${relative(root, normalizedProfilePath).replaceAll('/', '\\')}`;
  } else {
    delete environment.USERPROFILE;
    delete environment.HOMEDRIVE;
    delete environment.HOMEPATH;
  }
  return environment;
}

/**
 * Build the production Codex client factory only for a provisioned, isolated profile.
 * Missing configuration or profile returns undefined; tampering throws a code-only error.
 */
export async function createIsolatedCodexAppServerClientFactory(
  options: IsolatedCodexFactoryOptions = {}
): Promise<CodexAppServerClientFactory | undefined> {
  const sourceEnvironment = { ...(options.environment ?? process.env) };
  const profilePath = configuredProfilePath(sourceEnvironment);
  if (!profilePath) return undefined;
  await assertDistinctFromDefault(profilePath, sourceEnvironment);
  try { await validateManagedProfile(profilePath); }
  catch {
    // No path, credential, or file content is included in the public error.
    if (!await lstat(profilePath).catch(() => undefined)) return undefined;
    throw profileError();
  }
  const connect = options.connect ?? CodexAppServerClient.connect;

  // The API-only probe uses a throwaway, unauthenticated profile and synthetic files.
  // It does not create a thread or perform a model turn.
  const sandboxProbe = await probeCodexRestrictedReadBoundary({ environment: sourceEnvironment, connect });
  if (!sandboxProbe.verified) return undefined;

  // Authentication is checked only through account metadata. Credential bytes are never opened here.
  await verifyProfileAuthentication(connect, sourceEnvironment, profilePath);

  return async connectionOptions => {
    if (connectionOptions.privacy !== 'cloud-assisted') throw new Error('CODEX_REQUIRES_CLOUD_ASSISTED');
    const identity = connectionOptions.workspaceIdentity;
    await assertWorkspaceDirectoryIdentity(identity);
    await assertDistinctFromDefault(profilePath, sourceEnvironment);
    await validateManagedProfile(profilePath);
    const canonicalProfile = await canonicalExistingAncestor(profilePath);
    if (isSameOrNested(canonicalProfile, identity.path) || isSameOrNested(identity.path, canonicalProfile)) throw profileError();
    await assertNoProjectCodexInputs(identity.path);

    const client = await connect({
      privacy: 'cloud-assisted',
      workspaceIdentity: identity,
      environment: createIsolatedCodexAppServerEnvironment(sourceEnvironment, profilePath),
      ...(connectionOptions.timeoutMs === undefined ? {} : { timeoutMs: connectionOptions.timeoutMs }),
      ...(connectionOptions.serverRequestTimeoutMs === undefined ? {} : { serverRequestTimeoutMs: connectionOptions.serverRequestTimeoutMs }),
      ...(connectionOptions.signal === undefined ? {} : { signal: connectionOptions.signal })
    });
    try {
      if (process.platform === 'win32') {
        const readiness = await client.request('windowsSandbox/readiness', {}, { timeoutMs: 5_000, signal: connectionOptions.signal });
        if (!isRecord(readiness) || readiness.status !== 'ready') throw profileError();
      }
      await requireUsableOpenAiAccount(client);
      if (!(await verifyRestrictedReadForWorkspace(client, identity, [profilePath])).verified) throw profileError();
      return client;
    } catch (error) {
      await client.close().catch(() => {});
      if (error instanceof EchaCodexProfileError) throw error;
      throw profileError();
    }
  };
}
