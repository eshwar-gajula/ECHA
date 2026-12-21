import { createHash } from 'node:crypto';
import { Type, type Static } from 'typebox';
import { agentAssignmentClaimSchema, agentAssignmentConflictSchema, agentAssignmentRoleSchema } from './agent-assignments.js';

const id = Type.String({ minLength: 1, maxLength: 64 });
const fingerprint = Type.String({ pattern: '^[a-f0-9]{64}$' });
const settledTaskState = Type.Union([
  Type.Literal('completed'), Type.Literal('failed'), Type.Literal('blocked'), Type.Literal('cancelled')
]);

export const agentSupervisorRecoveryPacketSchema = Type.Object({
  version: Type.Literal(1),
  sourceRunId: id,
  parentTaskId: id,
  parentObjectiveSha256: fingerprint,
  parentPlanRevision: Type.Integer({ minimum: 0 }),
  children: Type.Array(Type.Object({
    assignmentId: id,
    childTaskId: id,
    specialist: agentAssignmentRoleSchema,
    taskState: settledTaskState,
    planRevision: Type.Integer({ minimum: 1 }),
    previousReportIds: Type.Array(id, { maxItems: 7 }),
    latestReport: Type.Union([Type.Null(), Type.Object({
      id,
      attempt: Type.Integer({ minimum: 1, maximum: 8 }),
      evidence: Type.String({ minLength: 1, maxLength: 4000 }),
      claimState: Type.Literal('reported'),
      claims: Type.Array(agentAssignmentClaimSchema, { maxItems: 8 }),
      reportedAt: Type.String({ minLength: 1, maxLength: 40 }),
      updatedAt: Type.String({ minLength: 1, maxLength: 40 })
    }, { additionalProperties: false })])
  }, { additionalProperties: false }), { minItems: 1, maxItems: 8 }),
  conflicts: Type.Array(agentAssignmentConflictSchema, { maxItems: 64 })
}, { additionalProperties: false });

export const agentSupervisorRecoveryPreviewSchema = Type.Object({
  sourceRunId: id,
  parentTaskId: id,
  eligible: Type.Boolean(),
  reason: Type.Union([
    Type.Literal('RUN_NOT_REVIEWABLE'), Type.Literal('PARENT_NOT_QUEUED'),
    Type.Literal('PARENT_ALREADY_ACTIVE'), Type.Literal('CHILDREN_NOT_SETTLED'),
    Type.Literal('CHILD_PLAN_STALE'), Type.Literal('CHILD_EFFECTS_UNREVIEWED'), Type.Literal('NO_FAILED_CHILD'),
    Type.Literal('RECOVERY_PACKET_TOO_LARGE'), Type.Null()
  ]),
  fingerprint: Type.Union([fingerprint, Type.Null()]),
  childCount: Type.Integer({ minimum: 0, maximum: 8 }),
  conflictCount: Type.Integer({ minimum: 0, maximum: 64 })
}, { additionalProperties: false });

export const agentSupervisorRecoveryPrepareSchema = Type.Object({ fingerprint }, { additionalProperties: false });

export const agentSupervisorRecoveryPreparedSchema = Type.Object({
  packetId: id,
  sourceRunId: id,
  fingerprint,
  created: Type.Boolean()
}, { additionalProperties: false });

export const agentSupervisorRecoveryPacketIdSchema = id;
export type AgentSupervisorRecoveryPacket = Static<typeof agentSupervisorRecoveryPacketSchema>;
export type AgentSupervisorRecoveryPreview = Static<typeof agentSupervisorRecoveryPreviewSchema>;
export type AgentSupervisorRecoveryPrepared = Static<typeof agentSupervisorRecoveryPreparedSchema>;

export const MAX_AGENT_SUPERVISOR_RECOVERY_BYTES = 256 * 1024;

export function fingerprintAgentSupervisorRecoveryPacket(packet: AgentSupervisorRecoveryPacket): string {
  return createHash('sha256').update(JSON.stringify(packet)).digest('hex');
}
