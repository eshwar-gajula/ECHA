import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateAgentSupervisorSynthesisDraft, type AgentSupervisorSynthesisPacket } from '../src/agent-supervisor-synthesis.js';

// The validator consumes only the latest report IDs and conflict statuses.
const packet = {
  children: [{ latestReport: { id: 'report-a' } }, { latestReport: { id: 'report-b' } }],
  conflicts: [{ key: 'release.version', status: 'unresolved' }]
} as unknown as AgentSupervisorSynthesisPacket;
const draft = {
  summary: 'Specialists reported different releases.',
  findings: [{ statement: 'The first report identifies version 1.', reportIds: ['report-a'] }],
  unresolvedConflictKeys: ['release.version'], missingEvidence: []
};

test('synthesis requires meaningful review content and distinct source citations', () => {
  assert.equal(validateAgentSupervisorSynthesisDraft(packet, draft), true);
  for (const invalid of [
    { ...draft, summary: '   ' },
    { ...draft, findings: [], missingEvidence: [] },
    { ...draft, missingEvidence: ['  '] },
    { ...draft, findings: [{ statement: '\t', reportIds: ['report-a'] }] },
    { ...draft, findings: [{ statement: 'Reported.', reportIds: ['report-a', 'report-a'] }] },
    { ...draft, findings: [{ statement: 'Reported result.', reportIds: ['report-a'] },
      { statement: ' reported   result. ', reportIds: ['report-b'] }] },
    { ...draft, findings: [{ statement: 'Reported.', reportIds: ['unknown'] }] },
    { ...draft, unresolvedConflictKeys: [] },
    { ...draft, unresolvedConflictKeys: ['release.version', 'release.version'] }
  ]) assert.equal(validateAgentSupervisorSynthesisDraft(packet, invalid), false);
  assert.equal(validateAgentSupervisorSynthesisDraft(packet, {
    ...draft, findings: [], missingEvidence: ['Inspect the primary release source.']
  }), true);
});
