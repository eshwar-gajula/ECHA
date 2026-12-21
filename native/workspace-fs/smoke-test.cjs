const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

async function main() {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "echa-workspace-addon-"));
  try {
    fs.mkdirSync(path.join(workspace, "docs"));
    fs.writeFileSync(path.join(workspace, "docs", "note.txt"), "needle in the workspace\nsecond line", "utf8");
    const addon = require(path.join(__dirname, "target", "release", "echa_workspace_fs.node"));
    assert.equal(typeof addon.openWorkspaceRoot, "function");

    const identity = fs.statSync(workspace, { bigint: true });
    assert.throws(
      () => addon.openWorkspaceRoot(workspace, identity.dev.toString(), (identity.ino + 1n).toString()),
      /WORKSPACE_ROOT_CHANGED/,
    );
    const root = addon.openWorkspaceRoot(workspace, identity.dev.toString(), identity.ino.toString());
    const cancellation = new addon.CancellationToken();
    const bytes = await root.readFile("docs/note.txt", 256, cancellation);
    assert.equal(bytes.toString("utf8"), "needle in the workspace\nsecond line");

    const directory = await root.listDirectory("docs", 10, cancellation);
    assert(directory.entries.some((entry) => entry.name === "note.txt" && entry.kind === "file"));

    const search = await root.searchText("needle", 10, 1024, 10, cancellation);
    assert.equal(search.matches.length, 1);
    assert.equal(search.matches[0].path, "docs\\note.txt");

    await assert.rejects(root.readFile("../outside.txt", 256), /INVALID_WORKSPACE_PATH/);
    const cancelled = new addon.CancellationToken();
    cancelled.cancel();
    await assert.rejects(root.readFile("docs/note.txt", 256, cancelled), /WORKSPACE_OPERATION_CANCELLED/);
    const oldContent = Buffer.from("needle in the workspace\nsecond line", "utf8");
    const newContent = Buffer.from("updated native workspace text", "utf8");
    const oldHash = createHash("sha256").update(oldContent).digest("hex");
    const newHash = createHash("sha256").update(newContent).digest("hex");
    const replaced = await root.replaceFile("docs/note.txt", oldHash, newContent, cancellation);
    assert.equal(replaced.originalSha256, oldHash);
    assert.equal(replaced.updatedSha256, newHash);
    assert.equal((await root.readFile("docs/note.txt", 256)).toString("utf8"), newContent.toString("utf8"));
    await assert.rejects(root.replaceFile("docs/note.txt", oldHash, oldContent, cancellation), /WORKSPACE_PATCH_PRECONDITION_FAILED/);
    const restored = await root.rollbackFile(replaced.rollbackId, newHash, cancellation);
    assert.equal(restored.originalSha256, newHash);
    assert.equal(restored.updatedSha256, oldHash);
    assert.equal((await root.readFile("docs/note.txt", 256)).toString("utf8"), oldContent.toString("utf8"));
    root.close();
    assert.throws(() => root.readFile("docs/note.txt", 256), /WORKSPACE_CAPABILITY_CLOSED/);
    process.stdout.write("N-API root identity binding, read/list/search, atomic replace, scoped rollback, path rejection, and cancellation smoke test passed\n");
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
});
