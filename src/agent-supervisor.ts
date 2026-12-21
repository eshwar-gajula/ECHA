import { Type, type Static } from 'typebox';

export const MAX_AGENT_SUPERVISOR_CONCURRENCY = 2;
export const MAX_AGENT_SUPERVISOR_CHILDREN = 8;
export const MAX_AGENT_SUPERVISOR_DURATION_MS = 20 * 60_000;

export const agentSupervisorRunIdempotencyKeySchema = Type.String({
  minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9._:-]+$'
});

export const agentSupervisorRunStateSchema = Type.Union([
  Type.Literal('queued'), Type.Literal('running'), Type.Literal('cancelling'),
  Type.Literal('needs-review'), Type.Literal('completed'), Type.Literal('cancelled')
]);

export const agentSupervisorRunChildSchema = Type.Object({
  assignmentId: Type.String({ minLength: 1, maxLength: 64 }),
  childTaskId: Type.String({ minLength: 1, maxLength: 64 }),
  planRevision: Type.Integer({ minimum: 1 }),
  specialist: Type.Union([
    Type.Literal('research'), Type.Literal('coding'), Type.Literal('document'), Type.Literal('security'),
    Type.Literal('automation'), Type.Literal('testing'), Type.Literal('review')
  ]),
  taskState: Type.Union([
    Type.Literal('queued'), Type.Literal('running'), Type.Literal('waiting'), Type.Literal('verifying'),
    Type.Literal('completed'), Type.Literal('failed'), Type.Literal('blocked'), Type.Literal('cancelled'), Type.Literal('recovering')
  ]),
  ordinal: Type.Integer({ minimum: 0, maximum: MAX_AGENT_SUPERVISOR_CHILDREN - 1 })
}, { additionalProperties: false });

export const agentSupervisorRunSchema = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 64 }),
  projectId: Type.String({ minLength: 1, maxLength: 128 }),
  parentTaskId: Type.String({ minLength: 1, maxLength: 64 }),
  state: agentSupervisorRunStateSchema,
  concurrencyLimit: Type.Integer({ minimum: 1, maximum: MAX_AGENT_SUPERVISOR_CONCURRENCY }),
  createdAt: Type.String({ minLength: 1, maxLength: 40 }),
  updatedAt: Type.String({ minLength: 1, maxLength: 40 }),
  startedAt: Type.Union([Type.String({ minLength: 1, maxLength: 40 }), Type.Null()]),
  deadlineAt: Type.String({ minLength: 1, maxLength: 40 }),
  children: Type.Array(agentSupervisorRunChildSchema, { maxItems: MAX_AGENT_SUPERVISOR_CHILDREN })
}, { additionalProperties: false });

export type AgentSupervisorRunState = Static<typeof agentSupervisorRunStateSchema>;
export type AgentSupervisorRunChild = Static<typeof agentSupervisorRunChildSchema>;
export type AgentSupervisorRun = Static<typeof agentSupervisorRunSchema>;
