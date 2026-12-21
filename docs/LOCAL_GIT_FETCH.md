# Local Git fetch

The Developer workspace can preview and approve a fetch from one host-configured
local repository. Set `ECHA_LOCAL_GIT_PROJECT_ID` to the ECHA project ID and
`ECHA_LOCAL_GIT_SOURCE` to the absolute path of an ordinary Git working
repository before starting the backend. Its current workspace branch must also
exist in the source. The source must be separate from the task workspace.

Use only a trusted local disk path. UNC and device paths are rejected. Mapped
network drives can look like local drive letters, so the host must ensure the
configured path is not a mapped network drive. The source and workspace must
have ordinary, non-redirected `.git` metadata and simple Git configuration.
The server controls the source. The UI cannot supply a path or URL.

Open **Developer → Git status → Approved local fetch** for a task with a bound
workspace. Review the source commit, current tracking commit and destination.
Approve the preview, then execute the approved fetch. The approval expires after
five minutes and can be used once. A changed source, workspace branch, HEAD, or
tracking ref invalidates the approval. The fetch writes Git objects and updates
only `refs/remotes/echa-local/<branch>` using a compare-and-swap operation. It
does not check out files, change the index, push, or contact network remotes.
If the outcome is uncertain, inspect the tracking ref before retrying.
