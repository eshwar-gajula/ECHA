import { Type, type Static } from 'typebox';
import { agentAssignmentRoleSchema } from './agent-assignments.js';

const taskStateSchema = Type.Union([
  Type.Literal('queued'), Type.Literal('paused'), Type.Literal('running'), Type.Literal('waiting'), Type.Literal('verifying'),
  Type.Literal('completed'), Type.Literal('failed'), Type.Literal('blocked'), Type.Literal('cancelled'),
  Type.Literal('recovering')
]);

export const agentRunActivityItemSchema = Type.Object({
  assignmentId: Type.String({ minLength: 1, maxLength: 64 }),
  parentTaskId: Type.String({ minLength: 1, maxLength: 64 }),
  childTaskId: Type.String({ minLength: 1, maxLength: 64 }),
  parentTitle: Type.String({ minLength: 1, maxLength: 10_000 }),
  objective: Type.String({ minLength: 1, maxLength: 1_000 }),
  specialist: agentAssignmentRoleSchema,
  state: taskStateSchema,
  createdAt: Type.String({ minLength: 1, maxLength: 40 }),
  updatedAt: Type.String({ minLength: 1, maxLength: 40 }),
  progress: Type.Union([Type.Object({
    completed: Type.Integer({ minimum: 0, maximum: 100 }),
    total: Type.Integer({ minimum: 1, maximum: 100 })
  }, { additionalProperties: false }), Type.Null()]),
  currentStep: Type.Union([Type.String({ maxLength: 1_000 }), Type.Null()]),
  latestEventType: Type.Union([Type.String({ minLength: 1, maxLength: 128 }), Type.Null()]),
  latestEventAt: Type.Union([Type.String({ minLength: 1, maxLength: 40 }), Type.Null()])
}, { additionalProperties: false });

export const agentRunActivityResponseSchema = Type.Object({
  items: Type.Array(agentRunActivityItemSchema, { maxItems: 100 }),
  truncated: Type.Boolean(),
  nextCursor: Type.Union([Type.String({ minLength: 1, maxLength: 512, pattern: '^[A-Za-z0-9_-]+$' }), Type.Null()])
}, { additionalProperties: false });

export type AgentRunActivity = Static<typeof agentRunActivityItemSchema>;
export type AgentRunActivityResponse = Static<typeof agentRunActivityResponseSchema>;
