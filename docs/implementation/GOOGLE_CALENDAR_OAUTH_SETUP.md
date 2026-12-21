# Google Calendar local OAuth setup

Create a Google Cloud OAuth client of type Desktop app and enable the Google Calendar API. Configure the consent screen for the intended account. Google's [desktop OAuth guide](https://developers.google.com/identity/protocols/oauth2/native-app) describes the loopback redirect and PKCE flow.

Supply `ECHA_GOOGLE_OAUTH_CLIENT_ID` and `ECHA_GOOGLE_OAUTH_CLIENT_SECRET` to the process using a protected secret manager. Do not place credentials in command arguments, source files or shell history. Use the same client configuration for the local ECHA server.

On Windows, run `pnpm exec tsx scripts/setup-google-calendar.ts` explicitly. The system browser opens the Google consent screen. The listener binds to an ephemeral 127.0.0.1 port and expires after three minutes. The script requests read-only calendar event access and saves the refresh token using current-user Windows DPAPI in `.data/google-calendar-refresh.key.dpapi`. It refuses to overwrite an existing file. The token is never printed.

The local launcher reads the DPAPI file when `ECHA_GOOGLE_OAUTH_REFRESH_TOKEN` is unset. An explicitly supplied environment value takes precedence. A complete OAuth configuration takes precedence over the legacy short-lived access-token configuration. Keep the client ID and secret available to the launcher through your protected environment.

Disconnecting a project ends its local session. Explicit grant revocation also revokes the Google grant and can affect other clients in the same Google Cloud project. Remove or replace the local DPAPI file after revocation before running setup again. Google may require renewed consent when an existing grant does not return a refresh token.
