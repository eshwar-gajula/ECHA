import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createCalendarAuthorization, calendarCallback, exchangeCalendarCode } from '../src/google-calendar-oauth-setup.js';

// Explicit interactive setup only. Credentials are supplied via the process environment.
async function main() {
  if (process.platform !== 'win32') throw new Error('WINDOWS_DPAPI_REQUIRED');
  const clientId = process.env.ECHA_GOOGLE_OAUTH_CLIENT_ID, clientSecret = process.env.ECHA_GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !/^[A-Za-z0-9._-]{8,256}$/u.test(clientId) ||
      !clientSecret || !/^[A-Za-z0-9._~-]{8,256}$/u.test(clientSecret)) throw new Error('OAUTH_CONFIGURATION_REQUIRED');
  const callback = await calendarCallback();
  try {
    const authorization = createCalendarAuthorization(clientId, callback.redirect);
    callback.setState(authorization.state);
    // The system browser handles Google consent. Never print the URL or callback.
    await new Promise<void>((resolve, reject) => {
      execFile('rundll32.exe', ['url.dll,FileProtocolHandler', authorization.url.href], { windowsHide: true, timeout: 10_000 },
        error => error ? reject(new Error('BROWSER_LAUNCH_FAILED')) : resolve());
    });
    const code = await callback.result;
    const refresh = await exchangeCalendarCode({ clientId, clientSecret, code, verifier: authorization.verifier, redirect: callback.redirect });
    const writer = fileURLToPath(new URL('./save-calendar-refresh.ps1', import.meta.url));
    await new Promise<void>((resolve, reject) => {
      const env = { ...process.env };
      // Windows PowerShell must discover its own modules when invoked from PowerShell 7.
      for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', writer],
        { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'], timeout: 30_000, env });
      child.on('error', () => reject(new Error('DPAPI_SAVE_FAILED')));
      child.on('close', code => code === 0 ? resolve() : reject(new Error('DPAPI_SAVE_FAILED')));
      child.stdin.on('error', () => {});
      child.stdin.end(refresh);
    });
    console.log('Google Calendar refresh credential saved with Windows user-scoped DPAPI.');
  } finally { callback.close(); }
}
void main().catch(() => {
  console.error('Google Calendar setup failed. Check the client configuration, browser consent and existing DPAPI file.');
  process.exitCode = 1;
});
