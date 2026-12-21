import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join, parse, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { CodexAppServerClient, type CodexConnectionOptions } from '../src/codex-app-server-client.js';
import {
  assertNoProjectCodexInputs,
  createIsolatedCodexAppServerClientFactory,
  createIsolatedCodexAppServerEnvironment,
  EchaCodexProfileError,
  provisionEchaCodexProfile
} from '../src/codex-profile.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const SAFE_ENV_KEYS = ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA'] as const;

async function makeTempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'echa-codex-profile-test-'));
}

function testEnvironment(profilePath?: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const key of SAFE_ENV_KEYS) {
    if (process.env[key] !== undefined) environment[key] = process.env[key];
  }
  environment.HOME = homedir();
  if (process.platform === 'win32') environment.USERPROFILE = homedir();
  if (profilePath) environment.ECHA_CODEX_HOME = profilePath;
  return environment;
}

type FakeServerOptions = {
  allowOutsideReads?: boolean;
  genericOutsideDenial?: boolean;
  account?: unknown;
  windowsSandboxStatus?: string;
};

function fakeAppServer(options: FakeServerOptions = {}) {
  const connections: CodexConnectionOptions[] = [];
  const methods: string[] = [];
  const sessionMethods: string[][] = [];
  const sessionCommandPaths: string[][] = [];
  const connect = (async (connection: CodexConnectionOptions) => {
    connections.push(connection);
    const requestsForSession: string[] = [];
    sessionMethods.push(requestsForSession);
    const commandPathsForSession: string[] = [];
    sessionCommandPaths.push(commandPathsForSession);
    const client = {
      async request(method: string, params: unknown): Promise<unknown> {
        methods.push(method);
        requestsForSession.push(method);
        if (method === 'windowsSandbox/readiness') return { status: options.windowsSandboxStatus ?? 'ready' };
        if (method === 'account/read') return options.account ?? { account: { type: 'chatgpt' }, requiresOpenaiAuth: true };
        if (method !== 'command/exec' || !params || typeof params !== 'object') throw new Error('unexpected fake protocol request');
        const request = params as { cwd?: unknown; command?: unknown; sandboxPolicy?: unknown };
        const command = request.command as unknown[] | undefined;
        const policy = request.sandboxPolicy as { type?: unknown; networkAccess?: unknown; access?: { type?: unknown; readableRoots?: unknown } } | undefined;
        assert.equal(request.cwd, connection.workspaceIdentity.path);
        assert.equal(policy?.type, 'readOnly');
        assert.equal(policy?.networkAccess, false);
        assert.equal(policy?.access?.type, 'restricted');
        assert.deepEqual(policy?.access?.readableRoots, [connection.workspaceIdentity.path]);
        assert.ok(Array.isArray(command));
        const filePath = String(command.at(-1));
        commandPathsForSession.push(filePath);
        const relativePath = relative(resolve(connection.workspaceIdentity.path), resolve(filePath));
        const allowed = relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !resolve(filePath).startsWith('\\\\');
        if (allowed) return { exitCode: 0, stdout: await readFile(filePath, 'utf8'), stderr: '' };
        if (options.allowOutsideReads) return { exitCode: 0, stdout: await readFile(filePath, 'utf8'), stderr: '' };
        if (options.genericOutsideDenial) return { exitCode: 1, stdout: '', stderr: 'blocked' };
        return { exitCode: 1, stdout: '', stderr: JSON.stringify({ code: 'EACCES', path: filePath }) };
      },
      async close(): Promise<void> {}
    };
    return client as unknown as CodexAppServerClient;
  }) as typeof CodexAppServerClient.connect;
  return { connect, connections, methods, sessionMethods, sessionCommandPaths };
}

async function withTempRoot<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = await makeTempRoot();
  try { return await run(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

async function provision(profilePath: string, environment = testEnvironment(profilePath)): Promise<string> {
  return (await provisionEchaCodexProfile({ environment })).profilePath;
}

test('provisions only the exact clean config and ECHA marker', async () => {
  await withTempRoot(async root => {
    const profilePath = join(root, 'echa-profile');
    const result = await provisionEchaCodexProfile({ environment: testEnvironment(profilePath) });
    assert.equal(result.profilePath, profilePath);
    const entries = (await readdir(profilePath)).sort();
    assert.deepEqual(entries, ['.echa-codex-profile.json', 'config.toml']);
    assert.match(await readFile(join(profilePath, 'config.toml'), 'utf8'), /^# ECHA-managed isolated Codex profile\./u);
    assert.equal(await readFile(join(profilePath, '.echa-codex-profile.json'), 'utf8'), '{"managedBy":"echa","schemaVersion":1}\n');
    const fake = fakeAppServer();
    const factory = await createIsolatedCodexAppServerClientFactory({ environment: testEnvironment(profilePath), connect: fake.connect });
    assert.equal(typeof factory, 'function');
    assert.ok(fake.methods.includes('command/exec'));
    assert.ok(fake.methods.includes('account/read'));
  });
});

test('rejects malformed or tampered config without exposing its contents', async () => {
  await withTempRoot(async root => {
    const profilePath = join(root, 'echa-profile');
    await provision(profilePath);
    await writeFile(join(profilePath, 'config.toml'), '[mcp_servers.example]\ncommand = "unsafe"\n');
    await assert.rejects(
      createIsolatedCodexAppServerClientFactory({ environment: testEnvironment(profilePath) }),
      error => error instanceof EchaCodexProfileError && error.code === 'ECHA_CODEX_PROFILE_INVALID' && error.message === error.code
    );
  });
});

test('rejects a tampered ECHA marker and does not repair it silently', async () => {
  await withTempRoot(async root => {
    const profilePath = join(root, 'echa-profile');
    await provision(profilePath);
    await writeFile(join(profilePath, '.echa-codex-profile.json'), '{"managedBy":"other","schemaVersion":1}\n');
    await assert.rejects(
      provisionEchaCodexProfile({ environment: testEnvironment(profilePath) }),
      error => error instanceof EchaCodexProfileError && error.code === 'ECHA_CODEX_PROFILE_INVALID'
    );
  });
});

test('rejects profile-local MCP, plugin, and skill roots', async () => {
  for (const entry of ['mcp_servers', 'plugins', 'skills', '.agents']) {
    await withTempRoot(async root => {
      const profilePath = join(root, 'echa-profile');
      await provision(profilePath);
      await mkdir(join(profilePath, entry));
      await assert.rejects(
        createIsolatedCodexAppServerClientFactory({ environment: testEnvironment(profilePath) }),
        error => error instanceof EchaCodexProfileError && error.code === 'ECHA_CODEX_PROFILE_INVALID'
      );
    });
  }
});

test('rejects a profile that is the user default or overlaps it', async () => {
  const defaultProfile = join(homedir(), '.codex');
  await assert.rejects(
    provisionEchaCodexProfile({ environment: testEnvironment(defaultProfile) }),
    error => error instanceof EchaCodexProfileError && error.code === 'ECHA_CODEX_PROFILE_INVALID'
  );
});

test('rejects a symlinked profile path', async t => {
  await withTempRoot(async root => {
    const target = join(root, 'managed');
    const link = join(root, 'linked-profile');
    await provision(target);
    try { await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir'); }
    catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (process.platform === 'win32' && ['EPERM', 'EACCES', 'UNKNOWN'].includes(String(code))) {
        t.skip('This Windows account cannot create a directory junction in the temporary folder.');
        return;
      }
      throw error;
    }
    await assert.rejects(
      createIsolatedCodexAppServerClientFactory({ environment: testEnvironment(link) }),
      error => error instanceof EchaCodexProfileError && error.code === 'ECHA_CODEX_PROFILE_INVALID'
    );
  });
});

test('returns no factory when ECHA_CODEX_HOME or the profile is missing', async () => {
  assert.equal(await createIsolatedCodexAppServerClientFactory({ environment: testEnvironment() }), undefined);
  await withTempRoot(async root => {
    assert.equal(
      await createIsolatedCodexAppServerClientFactory({ environment: testEnvironment(join(root, 'not-created')) }),
      undefined
    );
  });
});

test('fails closed when restricted command execution can read outside the workspace', async () => {
  await withTempRoot(async root => {
    const profilePath = join(root, 'echa-profile');
    await provision(profilePath);
    const fake = fakeAppServer({ allowOutsideReads: true });
    assert.equal(await createIsolatedCodexAppServerClientFactory({ environment: testEnvironment(profilePath), connect: fake.connect }), undefined);
    assert.ok(!fake.methods.includes('account/read'));
  });
});

test('does not accept an ambiguous command failure as sandbox denial', async () => {
  await withTempRoot(async root => {
    const profilePath = join(root, 'echa-profile');
    await provision(profilePath);
    const fake = fakeAppServer({ genericOutsideDenial: true });
    assert.equal(await createIsolatedCodexAppServerClientFactory({ environment: testEnvironment(profilePath), connect: fake.connect }), undefined);
    assert.ok(!fake.methods.includes('account/read'));
  });
});

test('fails closed when Windows native sandbox readiness is not ready', async t => {
  if (process.platform !== 'win32') {
    t.skip('Windows sandbox readiness is only available on Windows.');
    return;
  }
  await withTempRoot(async root => {
    const profilePath = join(root, 'echa-profile');
    await provision(profilePath);
    const fake = fakeAppServer({ windowsSandboxStatus: 'notConfigured' });
    assert.equal(await createIsolatedCodexAppServerClientFactory({ environment: testEnvironment(profilePath), connect: fake.connect }), undefined);
    assert.ok(!fake.methods.includes('account/read'));
    assert.ok(!fake.methods.includes('command/exec'));
  });
});

test('requires an authenticated account response before exposing a factory', async () => {
  await withTempRoot(async root => {
    const profilePath = join(root, 'echa-profile');
    await provision(profilePath);
    const fake = fakeAppServer({ account: { account: null, requiresOpenaiAuth: false } });
    await assert.rejects(
      createIsolatedCodexAppServerClientFactory({ environment: testEnvironment(profilePath), connect: fake.connect }),
      error => error instanceof EchaCodexProfileError && error.code === 'ECHA_CODEX_PROFILE_AUTH_REQUIRED'
    );
  });
});

test('returned factory uses an isolated profile and rechecks the actual workspace boundary', async () => {
  await withTempRoot(async root => {
    const profilePath = join(root, 'echa-profile');
    const workspacePath = join(root, 'workspace');
    await provision(profilePath);
    await mkdir(join(workspacePath, '.git'), { recursive: true });
    const identity = await captureWorkspaceDirectoryIdentity(workspacePath);
    assert.ok(identity);

    const environment = testEnvironment(profilePath);
    environment.OPENAI_API_KEY = 'must-not-cross-process-boundary';
    const fake = fakeAppServer();
    const factory = await createIsolatedCodexAppServerClientFactory({ environment, connect: fake.connect });
    assert.ok(factory);
    const client = await factory({ privacy: 'cloud-assisted', workspaceIdentity: identity });
    await client.close();

    assert.equal(fake.connections.at(-1)?.environment?.CODEX_HOME, profilePath);
    assert.equal(fake.connections.at(-1)?.environment?.HOME, profilePath);
    assert.equal(fake.connections.at(-1)?.environment?.OPENAI_API_KEY, undefined);
    assert.ok(fake.methods.filter(method => method === 'account/read').length >= 2);
    assert.ok(fake.methods.filter(method => method === 'command/exec').length >= 6);
    const actualTaskSession = fake.sessionMethods.at(-1);
    assert.ok(actualTaskSession?.includes('account/read'));
    assert.equal(actualTaskSession?.filter(method => method === 'command/exec').length, 4);
    const canonicalProfile = await realpath(profilePath);
    assert.ok(fake.sessionCommandPaths.at(-1)?.some(path => path.startsWith(canonicalProfile + sep) && path.includes('.echa-codex-denied-2-')));
    if (process.platform === 'win32') assert.ok(actualTaskSession?.includes('windowsSandbox/readiness'));
  });
});

test('rejects project-local Codex config, plugins, skills, and MCP inputs before connecting', async () => {
  await withTempRoot(async root => {
    const workspacePath = join(root, 'workspace');
    await mkdir(join(workspacePath, '.git'), { recursive: true });
    await mkdir(join(workspacePath, '.codex'), { recursive: true });
    await writeFile(join(workspacePath, '.codex', 'config.toml'), 'unsafe = true');
    await assert.rejects(assertNoProjectCodexInputs(workspacePath), EchaCodexProfileError);
  });
});

test('isolates Codex home selectors and drops unrelated environment variables', async () => {
  await withTempRoot(async root => {
    const profilePath = join(root, 'echa-profile');
    await provision(profilePath);
    const environment = testEnvironment(profilePath);
    environment.PATH = 'safe-test-path';
    environment.OPENAI_API_KEY = 'test-only-placeholder';
    environment.ECHA_CODEX_HOME = profilePath;

    const childEnvironment = createIsolatedCodexAppServerEnvironment(environment, profilePath);
    assert.equal(childEnvironment.CODEX_HOME, profilePath);
    assert.equal(childEnvironment.HOME, profilePath);
    assert.equal(childEnvironment.PATH, 'safe-test-path');
    assert.equal(childEnvironment.OPENAI_API_KEY, undefined);
    assert.equal(childEnvironment.ECHA_CODEX_HOME, undefined);
    assert.equal(childEnvironment.USERPROFILE, process.platform === 'win32' ? profilePath : undefined);
    assert.equal(childEnvironment.HOMEPATH, process.platform === 'win32' ? '\\' + relativePathFromRoot(profilePath) : undefined);
    assert.equal(childEnvironment.APPDATA, process.env.APPDATA);
    assert.equal(childEnvironment.LOCALAPPDATA, process.env.LOCALAPPDATA);
  });
});

function relativePathFromRoot(profilePath: string): string {
  return relative(parse(profilePath).root, profilePath).replaceAll('/', '\\');
}

test('allows a credential file only as metadata and does not return credential contents', async () => {
  await withTempRoot(async root => {
    const profilePath = join(root, 'echa-profile');
    await provision(profilePath);
    const credentialMarker = 'opaque-test-credential-content';
    await writeFile(join(profilePath, 'auth.json'), credentialMarker);
    const fake = fakeAppServer();
    const factory = await createIsolatedCodexAppServerClientFactory({ environment: testEnvironment(profilePath), connect: fake.connect });
    assert.equal(typeof factory, 'function');
    assert.ok(!JSON.stringify(fake.connections).includes(credentialMarker));
  });
});
