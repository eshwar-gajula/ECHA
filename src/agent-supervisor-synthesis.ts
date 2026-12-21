import { createHash } from 'node:crypto';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import { agentAssignmentClaimSchema, agentAssignmentConflictSchema, agentAssignmentRoleSchema } from './agent-assignments.js';

const id = Type.String({ minLength: 1, maxLength: 64 });
const fingerprint = Type.String({ pattern: '^[a-f0-9]{64}$' });

export const agentSupervisorSynthesisPacketSchema = Type.Object({
  version: Type.Literal(1),
  sourceRunId: id,
  parentTaskId: id,
  parentObjectiveSha256: fingerprint,
  parentPlanRevision: Type.Integer({ minimum: 0 }),
  children: Type.Array(Type.Object({
    assignmentId: id,
    childTaskId: id,
    specialist: agentAssignmentRoleSchema,
    objective: Type.String({ minLength: 1, maxLength: 1000 }),
    acceptance: Type.String({ minLength: 1, maxLength: 1000 }),
    taskState: Type.Literal('completed'),
    planRevision: Type.Integer({ minimum: 1 }),
    previousReportIds: Type.Array(id, { maxItems: 7 }),
    latestReport: Type.Object({
      id,
      attempt: Type.Integer({ minimum: 1, maximum: 8 }),
      evidence: Type.String({ minLength: 1, maxLength: 4000 }),
      claimState: Type.Literal('reported'),
      claims: Type.Array(agentAssignmentClaimSchema, { maxItems: 8 }),
      reportedAt: Type.String({ minLength: 1, maxLength: 40 }),
      updatedAt: Type.String({ minLength: 1, maxLength: 40 })
    }, { additionalProperties: false })
  }, { additionalProperties: false }), { minItems: 1, maxItems: 8 }),
  conflicts: Type.Array(agentAssignmentConflictSchema, { maxItems: 64 })
}, { additionalProperties: false });

export const agentSupervisorSynthesisPreviewSchema = Type.Object({
  sourceRunId: id,
  parentTaskId: id,
  eligible: Type.Boolean(),
  reason: Type.Union([
    Type.Literal('RUN_NOT_COMPLETED'), Type.Literal('PARENT_NOT_QUEUED'),
    Type.Literal('PARENT_ALREADY_ACTIVE'), Type.Literal('CHILDREN_NOT_COMPLETED'),
    Type.Literal('CHILD_PLAN_STALE'), Type.Literal('CHILD_EFFECTS_UNREVIEWED'),
    Type.Literal('CHILD_REPORT_MISSING'), Type.Literal('SYNTHESIS_PACKET_TOO_LARGE'), Type.Null()
  ]),
  fingerprint: Type.Union([fingerprint, Type.Null()]),
  childCount: Type.Integer({ minimum: 0, maximum: 8 }),
  conflictCount: Type.Integer({ minimum: 0, maximum: 64 })
}, { additionalProperties: false });

export const agentSupervisorSynthesisPrepareSchema = Type.Object({ fingerprint }, { additionalProperties: false });
export const agentSupervisorSynthesisPreparedSchema = Type.Object({
  packetId: id,
  sourceRunId: id,
  fingerprint,
  created: Type.Boolean()
}, { additionalProperties: false });
export const agentSupervisorSynthesisPacketIdSchema = id;
export const agentSupervisorSynthesisDraftSchema = Type.Object({
  summary: Type.String({ minLength: 1, maxLength: 4000 }),
  findings: Type.Array(Type.Object({
    statement: Type.String({ minLength: 1, maxLength: 1000 }),
    reportIds: Type.Array(id, { minItems: 1, maxItems: 8 })
  }, { additionalProperties: false }), { maxItems: 32 }),
  unresolvedConflictKeys: Type.Array(Type.String({ minLength: 1, maxLength: 64 }), { maxItems: 64 }),
  missingEvidence: Type.Array(Type.String({ minLength: 1, maxLength: 800 }), { maxItems: 32 })
}, { additionalProperties: false });
export const agentSupervisorSynthesisRecordSchema = Type.Object({
  packetId: id,
  sourceRunId: id,
  parentTaskId: id,
  fingerprint,
  state: Type.Union([Type.Literal('prepared'), Type.Literal('generating'), Type.Literal('ready'),
    Type.Literal('consumed'), Type.Literal('stale')]),
  draft: Type.Union([agentSupervisorSynthesisDraftSchema, Type.Null()]),
  model: Type.Union([Type.String({ maxLength: 256 }), Type.Null()]),
  createdAt: Type.Union([Type.String({ minLength: 1, maxLength: 40 }), Type.Null()])
}, { additionalProperties: false });
export const agentSupervisorSynthesisViewSchema = Type.Object({
  preview: agentSupervisorSynthesisPreviewSchema,
  record: Type.Union([agentSupervisorSynthesisRecordSchema, Type.Null()])
}, { additionalProperties: false });

export type AgentSupervisorSynthesisPacket = Static<typeof agentSupervisorSynthesisPacketSchema>;
export type AgentSupervisorSynthesisPreview = Static<typeof agentSupervisorSynthesisPreviewSchema>;
export type AgentSupervisorSynthesisPrepared = Static<typeof agentSupervisorSynthesisPreparedSchema>;
export type AgentSupervisorSynthesisDraft = Static<typeof agentSupervisorSynthesisDraftSchema>;
export type AgentSupervisorSynthesisRecord = Static<typeof agentSupervisorSynthesisRecordSchema>;
export type AgentSupervisorSynthesisView = Static<typeof agentSupervisorSynthesisViewSchema>;

export function validateAgentSupervisorSynthesisDraft(packet: AgentSupervisorSynthesisPacket, value: unknown): value is AgentSupervisorSynthesisDraft {
  if (!Value.Check(agentSupervisorSynthesisDraftSchema, value)) return false;
  // Empty or repeated citations and whitespace-only fields can satisfy the
  // structural schema while leaving the reviewer with no usable evidence.
  const meaningful = (text: string) => text.trim().length > 0;
  if (!meaningful(value.summary) || (!value.findings.length && !value.missingEvidence.length) ||
      value.missingEvidence.some(text => !meaningful(text)) ||
      value.findings.some(finding => !meaningful(finding.statement) ||
        new Set(finding.reportIds).size !== finding.reportIds.length)) return false;
  const statements = value.findings.map(finding => finding.statement.trim().replace(/\s+/gu, ' ').toLowerCase());
  if (new Set(statements).size !== statements.length) return false;
  const reportIds = new Set(packet.children.map(child => child.latestReport.id));
  if (value.findings.some(finding => finding.reportIds.some(reportId => !reportIds.has(reportId)))) return false;
  const unresolved = packet.conflicts.filter(conflict => conflict.status === 'unresolved').map(conflict => conflict.key).sort();
  return JSON.stringify([...value.unresolvedConflictKeys].sort()) === JSON.stringify(unresolved);
}

export const MAX_AGENT_SUPERVISOR_SYNTHESIS_BYTES = 256 * 1024;

export function fingerprintAgentSupervisorSynthesisPacket(packet: AgentSupervisorSynthesisPacket): string {
  return createHash('sha256').update(JSON.stringify(packet)).digest('hex');
}
