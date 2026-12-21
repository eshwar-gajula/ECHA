import { Type, type Static } from 'typebox';
import { createHash } from 'node:crypto';

export const agentAssignmentIdempotencyKeySchema = Type.String({ minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9._:-]+$' });

export const agentAssignmentRoleSchema = Type.Union([
  Type.Literal('research'), Type.Literal('coding'), Type.Literal('document'), Type.Literal('security'),
  Type.Literal('automation'), Type.Literal('testing'), Type.Literal('review'), Type.Literal('personal'),
  Type.Literal('conversation'), Type.Literal('architect'), Type.Literal('engineering'), Type.Literal('debug'),
  Type.Literal('qa'), Type.Literal('devops'), Type.Literal('ui-ux'), Type.Literal('data'), Type.Literal('browser'),
  Type.Literal('windows'), Type.Literal('memory'), Type.Literal('voice'), Type.Literal('verification')
]);

export const AGENT_ASSIGNMENT_ROLE_VALUES: readonly AgentAssignmentRole[] = [
  'research', 'coding', 'document', 'security', 'automation', 'testing', 'review', 'personal', 'conversation',
  'architect', 'engineering', 'debug', 'qa', 'devops', 'ui-ux', 'data', 'browser', 'windows', 'memory', 'voice', 'verification'
];

const agentAssignmentBudgetSchema = Type.Object({
  maxModelCalls: Type.Optional(Type.Integer({ minimum: 1, maximum: 12 })),
  maxToolCalls: Type.Optional(Type.Integer({ minimum: 1, maximum: 64 })),
  timeoutMs: Type.Optional(Type.Integer({ minimum: 1000, maximum: 300_000 }))
}, { additionalProperties: false, minProperties: 1 });

export const agentAssignmentCreateSchema = Type.Object({
  specialist: agentAssignmentRoleSchema,
  objective: Type.String({ minLength: 1, maxLength: 1000, pattern: '\\S' }),
  acceptance: Type.String({ minLength: 1, maxLength: 1000, pattern: '\\S' }),
  budget: Type.Optional(agentAssignmentBudgetSchema)
}, { additionalProperties: false });

export type AgentAssignmentRole = Static<typeof agentAssignmentRoleSchema>;
export type AgentAssignmentBudget = Static<typeof agentAssignmentBudgetSchema>;
export type AgentAssignmentCreate = Static<typeof agentAssignmentCreateSchema>;

export const agentAssignmentClaimSchema = Type.Object({
  key: Type.String({ minLength: 1, maxLength: 64, pattern: '^[a-z][a-z0-9._-]{0,63}$' }),
  value: Type.String({ minLength: 1, maxLength: 500, pattern: '\\S' }),
  support: Type.String({ minLength: 1, maxLength: 1200, pattern: '\\S' })
}, { additionalProperties: false });

export const taskCompletionReportSchema = Type.Object({
  evidence: Type.String({ minLength: 1, maxLength: 4000, pattern: '\\S' }),
  claims: Type.Optional(Type.Array(agentAssignmentClaimSchema, { maxItems: 8 }))
}, { additionalProperties: false });

export type AgentAssignmentClaim = Static<typeof agentAssignmentClaimSchema>;
export type TaskCompletionReport = Static<typeof taskCompletionReportSchema>;

export type AgentAssignmentResult = {
  id: string;
  attempt: number;
  evidence: string;
  claimState: 'reported';
  claims: AgentAssignmentClaim[];
  reportedAt: string;
  updatedAt: string;
};

const conflictFingerprintSchema = Type.String({ pattern: '^[a-f0-9]{64}$' });
const conflictReviewNoteSchema = Type.String({ minLength: 20, maxLength: 1000, pattern: '\\S' });
export const agentAssignmentConflictReviewSchema = Type.Union([
  Type.Object({ fingerprint: conflictFingerprintSchema, decision: Type.Literal('select'),
    selectedResultId: Type.String({ minLength: 1, maxLength: 64 }), note: conflictReviewNoteSchema }, { additionalProperties: false }),
  Type.Object({ fingerprint: conflictFingerprintSchema, decision: Type.Literal('keep-unresolved'),
    note: conflictReviewNoteSchema }, { additionalProperties: false })
]);

export const agentAssignmentConflictDispositionSchema = Type.Object({
  decision: Type.Union([Type.Literal('select'), Type.Literal('keep-unresolved')]),
  selectedResultId: Type.Union([Type.String({ minLength: 1, maxLength: 64 }), Type.Null()]),
  note: conflictReviewNoteSchema,
  reviewedAt: Type.String({ minLength: 1, maxLength: 40 })
}, { additionalProperties: false });

export const agentAssignmentConflictSchema = Type.Object({
  key: Type.String({ minLength: 1, maxLength: 64 }),
  fingerprint: conflictFingerprintSchema,
  status: Type.Union([Type.Literal('unresolved'), Type.Literal('human-selected')]),
  observations: Type.Array(Type.Object({
    assignmentId: Type.String({ minLength: 1, maxLength: 64 }),
    childTaskId: Type.String({ minLength: 1, maxLength: 64 }),
    resultId: Type.String({ minLength: 1, maxLength: 64 }),
    specialist: agentAssignmentRoleSchema,
    value: Type.String({ minLength: 1, maxLength: 500 }),
    support: Type.String({ minLength: 1, maxLength: 1200 }),
    claimState: Type.Literal('reported'),
    reportedAt: Type.String({ minLength: 1, maxLength: 40 })
  }, { additionalProperties: false }), { minItems: 2, maxItems: 8 }),
  disposition: Type.Union([agentAssignmentConflictDispositionSchema, Type.Null()])
}, { additionalProperties: false });

export type AgentAssignmentConflictReview = Static<typeof agentAssignmentConflictReviewSchema>;
export type AgentAssignmentConflictDisposition = Static<typeof agentAssignmentConflictDispositionSchema>;
export type AgentAssignmentConflict = Static<typeof agentAssignmentConflictSchema>;

export function detectAgentAssignmentConflicts(assignments: Array<{
  id: string;
  childTaskId: string;
  specialist: AgentAssignmentRole;
  results: AgentAssignmentResult[];
}>): AgentAssignmentConflict[] {
  const claimsByKey = new Map<string, AgentAssignmentConflict['observations']>();
  for (const assignment of assignments) {
    const result = assignment.results.at(-1);
    if (!result) continue;
    for (const claim of result.claims) {
      const observations = claimsByKey.get(claim.key) ?? [];
      observations.push({ assignmentId: assignment.id, childTaskId: assignment.childTaskId,
        resultId: result.id, specialist: assignment.specialist, value: claim.value, support: claim.support,
        claimState: result.claimState, reportedAt: result.reportedAt });
      claimsByKey.set(claim.key, observations);
    }
  }
  return [...claimsByKey.entries()].flatMap(([key, observations]) => {
    const values = new Set(observations.map(item => item.value));
    if (values.size < 2) return [];
    const ordered = observations.sort((left, right) => left.assignmentId.localeCompare(right.assignmentId) ||
      left.resultId.localeCompare(right.resultId) || left.value.localeCompare(right.value));
    const fingerprint = createHash('sha256').update(JSON.stringify({ key, observations: ordered.map(item => ({
      assignmentId: item.assignmentId, childTaskId: item.childTaskId, resultId: item.resultId,
      value: item.value, support: item.support
    })) })).digest('hex');
    return [{ key, fingerprint, status: 'unresolved' as const, observations: ordered, disposition: null }];
  }).sort((left, right) => left.key.localeCompare(right.key));
}

export const DEFAULT_AGENT_ASSIGNMENT_BUDGET: AgentAssignmentBudget = {
  maxModelCalls: 4,
  maxToolCalls: 16,
  timeoutMs: 60_000
};

export const MAX_AGENT_ASSIGNMENTS_PER_TASK = 8;
export const MAX_AGENT_ASSIGNMENT_ATTEMPTS = 8;
