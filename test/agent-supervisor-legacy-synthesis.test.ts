import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/storage.js';

test('legacy invalid synthesis is retained as stale and cannot be consumed after restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-legacy-synthesis-'));
  const path = join(directory, 'echa.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Legacy synthesis');
    const parent = store.createTask(project.id, 'Coordinate work');
    const assignment = store.createAgentAssignment(project.id, parent.id, {
      specialist: 'research', objective: 'Inspect release', acceptance: 'Report evidence'
    }, 'child');
    const run = store.createAgentSupervisorRun(project.id, parent.id, 'run').run;
    assert.equal(store.claimAgentSupervisorRun(project.id, parent.id, run.id), true);
    assert.ok(store.claimNextAgentSupervisorChild(project.id, parent.id, run.id));
    assert.ok(store.claimAgentSupervisorTaskLease(project.id, run.id, assignment.childTaskId));
    store.recordAgentAssignmentResult(project.id, assignment.childTaskId, 'report', { evidence: 'Release source inspected.' });
    let child = store.getTask(project.id, assignment.childTaskId)!;
    child = store.transitionTask(project.id, child.id, child.revision, 'verifying');
    store.completeTaskAfterVerification(project.id, child.id, child.revision, 'verified: source checked', 'specialist-review');
    store.finishAgentSupervisorChild(project.id, parent.id, run.id, assignment.id);
    store.finalizeAgentSupervisorRun(project.id, parent.id, run.id);
    const preview = store.getAgentSupervisorSynthesisPreview(project.id, parent.id, run.id);
    assert.ok(preview.fingerprint);
    const prepared = store.createAgentSupervisorSynthesis(project.id, parent.id, run.id, preview.fingerprint, 'draft');
    const claim = store.claimAgentSupervisorSynthesis(project.id, parent.id, prepared.packetId);
    assert.equal(claim.kind, 'claimed');
    if (claim.kind !== 'claimed') throw new Error('Expected generation claim');
    const reportId = claim.packet.children[0]!.latestReport.id;
    store.saveAgentSupervisorSynthesis(project.id, parent.id, prepared.packetId, claim.ownerId, {
      summary: 'Release examined.', findings: [{ statement: 'Source inspected.', reportIds: [reportId] }],
      unresolvedConflictKeys: [], missingEvidence: []
    }, 'local');
    assert.equal(store.getAgentSupervisorSynthesisRecord(project.id, parent.id, run.id)?.state, 'ready');
    const legacy = JSON.stringify({ summary: ' ', findings: [], unresolvedConflictKeys: [], missingEvidence: [] });
    store.db.prepare('UPDATE agent_supervisor_syntheses SET draft_json=? WHERE id=?').run(legacy, prepared.packetId);
    store.close();
    store = new Store(path);
    const record = store.getAgentSupervisorSynthesisRecord(project.id, parent.id, run.id);
    assert.equal(record?.state, 'stale');
    assert.equal(record?.draft, null);
    assert.equal((store.db.prepare('SELECT draft_json AS draft FROM agent_supervisor_syntheses WHERE id=?')
      .get(prepared.packetId) as { draft: string }).draft, legacy);
    assert.throws(() => store.claimAgentSupervisorSynthesis(project.id, parent.id, prepared.packetId), /NOT_AVAILABLE/u);
    assert.throws(() => store.consumeAgentSupervisorSynthesis(project.id, parent.id, prepared.packetId, 'none'), /NOT_AVAILABLE/u);
    store.db.prepare('UPDATE agent_supervisor_syntheses SET fingerprint=? WHERE id=?').run('a'.repeat(64), prepared.packetId);
    assert.throws(() => store.getAgentSupervisorSynthesisRecord(project.id, parent.id, run.id), /CORRUPT/u);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});
