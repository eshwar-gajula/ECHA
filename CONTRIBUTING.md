# Contributing to ECHA

Contributions should preserve the local-first security boundaries and include tests for changed behavior. Open an issue for reproducible bugs or proposed features. Report vulnerabilities privately using the guidance in [SECURITY.md](SECURITY.md).

## Development setup

Install Node.js 24+, pnpm 12+, Rust with the Windows MSVC target and a compatible Visual Studio Build Tools installation and Windows SDK. Native filesystem and UI Automation builds require Windows. Configure optional providers through private environment variables using `.env.example` as a reference. Never commit real credentials or databases.

```powershell
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm run typecheck
pnpm run build
pnpm test
pnpm --dir web typecheck
pnpm --dir web test
pnpm --dir web build
```

For development, set a private `ECHA_API_TOKEN`, run `pnpm run dev`, and start `pnpm --dir web dev` in another terminal. Follow the launcher and provider instructions in the README. Some integration tests require an installed browser, Docker or configured local models.

## Submitting changes

Create a focused branch, add regression tests, and run the relevant checks. Review the staged diff and run `pnpm run check:staged-secrets`. Describe the behavior, verification and remaining limitations in the pull request. Follow `AGENTS.md` for repository-specific development instructions.
