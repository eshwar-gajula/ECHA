# ECHA Windows x64 package

This package contains the ECHA server, web interface, Node runtime and native Windows components, including the desktop shell. Windows PowerShell and a supported 64-bit Windows installation are required. The desktop shell also requires Microsoft Edge WebView2 Runtime. External model providers and optional applications are configured separately.

From this directory run the following commands in PowerShell.

```powershell
.\manage.ps1 -Action Install
.\manage.ps1 -Action Status
.\manage.ps1 -Action Start
```

Open the loopback address printed by Start. In a separate terminal run `.\manage.ps1 -Action ShowToken` and paste the displayed token into the local ECHA sign-in screen. Keep the token private. It is protected with Windows user-scoped DPAPI in the data directory.

To open the installed desktop window, stop any separately running ECHA server and run the executable from the installed version directory under `%LOCALAPPDATA%\ECHA\installation\versions`. The version directory is identified by `current.json` in the installation root. The shell starts the managed runtime and closes its process tree when the window exits. Use `manage.ps1 -Action ShowToken` from that version directory to unlock the web workspace. The shell uses the default per-user installation and data directories. The command-line launcher remains available for custom directories.

The package also includes a command-line client in `dist/cli.js`. Run it with the bundled Node executable, for example `runtime\node.exe dist\cli.js --help`. The client connects to the running loopback ECHA server. Follow the CLI help for supported commands and supply authentication through the documented environment configuration. Keep tokens out of shell history and shared logs.

To revoke the local API token, stop ECHA and run `.\manage.ps1 -Action RotateToken`. Start ECHA again and reconnect clients with the new token. The managed launcher prevents rotation while its server is using the data directory.

To remove the managed installation, stop ECHA and run `.\manage.ps1 -Action Uninstall -ConfirmUninstall`. The uninstaller verifies installed releases and refuses unexpected files or directories. The separate data directory and its protected token remain available for a later installation.

For an upgrade, stop the running server and back up the database before running Install from the new package. Run `.\manage.ps1 -Action Rollback` to select the previous installed version. Installation and rollback preserve the separate data directory. Start and Rollback reject a database schema newer than the selected release supports. A schema-changing upgrade may require a separately verified database backup to recover the older release.

The default directories are `%LOCALAPPDATA%\ECHA\installation` and `%LOCALAPPDATA%\ECHA\data`. Use the same `-InstallRoot` and `-DataRoot` arguments for every command to override them. Use `-Port` to change the loopback port.

Run `.\manage.ps1 -Action Status` to verify the current release and any recorded rollback target. Status reports whether the existing database schema is compatible with that target. A damaged target fails verification. An incompatible schema requires a separately verified compatible database backup before rollback.

An upgrade verifies both existing version pointers before staging a new release. If either inventory is damaged, the installer stops without changing the selected version or adding a new version directory. Restore the affected package from a trusted copy before retrying.

To create a validated SQLite snapshot, run `.\manage.ps1 -Action Backup -DestinationDirectory C:\Private\new-backup`. To restore a snapshot into a separate new directory, run `.\manage.ps1 -Action Restore -SourceDatabase C:\Private\new-backup\echa.db -DestinationDirectory C:\Private\new-restore`. The destination must not exist. Restore never overwrites the active database. Stop ECHA before switching data directories and retain a verified copy of the original data. Backups contain private application data and must be stored in a protected location.

The manifest checks file hashes for accidental corruption. Development packages are unsigned by default and their publisher identity is unverified. Obtain the package and its launcher through a trusted channel before running either. Hashes in an unsigned manifest do not establish publisher identity.

For a signed release, sign the four ECHA native binaries with the same code-signing certificate before generating the manifest. Preserve the independently signed Node executable. Obtain both certificate SHA-256 fingerprints (lowercase hexadecimal, calculated over the DER certificate) through a trusted release channel. The verification machine must already trust the signing chains. No certificates are installed by ECHA.

From a trusted source checkout, verify with both pins.

```powershell
node scripts/verify-release.mjs C:\Packages\ECHA C:\Reports\echa-verification.json $EchaPublisherSha256 $NodePublisherSha256
```

To also authenticate the manifest and its inventory, obtain the SHA-256 digest
of the exact `release-manifest.json` bytes through a separately authenticated
release channel and supply it to the trusted verifier.

```powershell
node scripts/verify-release.mjs C:\Packages\ECHA C:\Reports\echa-verification.json $EchaPublisherSha256 $NodePublisherSha256 --manifest-sha256 $ManifestSha256
```

The verifier reports `manifestIdentity` as `pinned` only when the supplied
digest matches. This check binds the launcher, scripts and other files to the
manifest inventory. It does not establish provenance when the digest is taken
from the same untrusted package. Verify before executing the package launcher
and prevent modification between verification and installation. Supply the
same externally authenticated digest to Install to bind the installed version.

```powershell
.\manage.ps1 -Action Install -ManifestSha256 $ManifestSha256 -PublisherSha256 $EchaPublisherSha256 -NodePublisherSha256 $NodePublisherSha256
```

The installer stores the full digest for each installed version and checks it
on managed operations, including rollback. Every upgrade requires its own
externally authenticated digest. Once enabled, this policy cannot be omitted
through the installer. A development installation with other unpinned versions
cannot be upgraded in place to required pinning. Use a separate installation
root or uninstall the old installation after preserving its data. Protect the
installation state from modification. The installer and its state must already
be trusted, and the digest does not authenticate a launcher before it runs.

Install with the same pins using the trusted package launcher.

```powershell
.\manage.ps1 -Action Install -PublisherSha256 $EchaPublisherSha256 -NodePublisherSha256 $NodePublisherSha256
```

The installer persists the required pins in the installation state and checks them on subsequent managed operations, including upgrades and rollback. Changing a required pin is deliberately rejected. Verification requires Windows Authenticode status `Valid` and an exact certificate fingerprint match for each executable and native addon. A missing pin, unsigned file, untrusted chain, or mismatched publisher fails the required policy. These checks authenticate the listed binaries only. Authenticate the package and launcher independently, since the manifest and scripts themselves have no detached signature. Offline revocation behavior follows Windows trust policy. Clean-machine installation and publisher signing remain unverified until exercised with actual release certificates.

Format 5 records the Git commit and tree IDs when the Windows release workflow
observes a clean checkout before compilation and after packaging. A dirty
checkout is labeled `dirty` with its base commit and tree. If Git cannot be
queried, or the release is built directly from precompiled outputs, the source
is labeled `unavailable`. A changed commit during the workflow aborts packaging.
These observations describe the source checkout, including tracked and
nonignored untracked files. They do not attest to the build environment,
ignored inputs, dependency integrity beyond the package inventory, or binary
reproducibility. Legacy formats 1–4 remain installable and have no source
provenance record. Run `node scripts/verify-release.mjs <package> <new-report>`
from the source checkout to inspect the recorded source state and inventory.

The `sbom` directory contains CycloneDX inventories of locked production JavaScript dependencies, the resolved Windows Cargo build graphs for desktop-shell, terminal-pty, windows-uia and workspace-fs, and the bundled Node executable hash. The Cargo graphs include build dependencies. The Node inventory covers the executable and does not enumerate its embedded third-party libraries.

Manifest format 3 requires the Windows ConPTY helper and its SBOM as well as the desktop executable and its SBOM. The installer also accepts format 2 and format 1 packages using their original required inventories, so installed legacy versions can remain rollback targets. Format 1 does not require the desktop shell. Older formats do not require the ConPTY helper.
