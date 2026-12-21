# Privacy, export and retention

## Project data

The project export downloads an unencrypted JSON file to your device. It includes
project settings and instructions, active and archived conversations and their
messages, active memories, task summaries, current Markdown artifacts, and
indexed-source metadata. The export omits temporary and trashed conversations,
attachment bytes, source-file contents, raw operational events, provider settings,
credentials and filesystem paths. Text you entered may itself contain sensitive
information or paths. Store and share the downloaded file accordingly.

## Memory and conversation deletion

Removing a memory deletes its stored family of versions and associated memory
events from the active database. A manual correction replaces the active
content and removes its earlier memory events. A source conversation may still
contain the original words. Remove the source conversation separately if it
should also be deleted.

Deleting a persistent conversation moves it to Trash. Its automatic memories
are removed from active retrieval. Trash can be restored for up to 30 days,
and can be permanently deleted sooner. Temporary chats expire after 24 hours
and are excluded from project export and automatic memory capture. Unbound
attachment drafts expire after one hour. Retention cleanup runs while ECHA is
running and again when the database is opened.

Automatic memory capture is off by default. Its configured retention is 30,
90 or 365 days. Manually saved memories remain until removed. Clearing a
project's knowledge index deletes indexed database content and its search
index. Original files in the workspace remain on disk.

## Storage and backups

SQLite uses WAL mode and enables secure deletion. After relevant purge
operations, ECHA attempts to truncate the WAL. Other database readers can
prevent truncation. Logical deletion and a successful checkpoint do not
guarantee forensic erasure from storage media, filesystem snapshots, operating
system caches or independent copies.

Database recovery snapshots contain all records present at the time of
backup. A later deletion in the active database does not change an existing
snapshot or a previously downloaded export. Restoring an older snapshot can
restore deleted data. Protect backup directories with operating-system access
controls, apply your own retention schedule, and remove obsolete copies under
your organization's storage policy. Separately stored DPAPI credentials are
outside the SQLite snapshot.
