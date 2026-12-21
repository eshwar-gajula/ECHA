import { Type } from 'typebox';

export const followUpKeySchema = Type.String({ minLength: 1, maxLength: 128, pattern: '^[a-zA-Z0-9._:-]+$' });
export const followUpIneligibilityReasons = ['superseded', 'managed-task', 'task-state', 'unresolved-effects', 'unresolved-patches'] as const;
export type FollowUpIneligibilityReason = typeof followUpIneligibilityReasons[number];
export type FollowUpEligibility = { eligible: true; reason: null } | { eligible: false; reason: FollowUpIneligibilityReason };
export const followUpEligibilitySchema = Type.Union([
  Type.Object({ eligible: Type.Literal(true), reason: Type.Null() }, { additionalProperties: false }),
  Type.Object({ eligible: Type.Literal(false), reason: Type.Union(followUpIneligibilityReasons.map(reason => Type.Literal(reason))), }, { additionalProperties: false })
]);
export const followUpInputSchema = Type.Object({ instruction: Type.String({ minLength: 1, maxLength: 4000,
  pattern: "^(?=[\\s\\S]*\\S)[^\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F-\\x9F]*$" }) }, { additionalProperties: false });
// Accept the shared task schema as an argument to keep the contract dependency acyclic.
export function taskFollowUpOpenApiPaths(taskSchema: object) {
  const error = (description: string) => ({ description, content: { 'application/json': { schema: Type.Object({ error: Type.String() }, { additionalProperties: false }) } } });
  const parameters = [{ name: 'projectId', in: 'path', required: true, schema: Type.String() }, { name: 'taskId', in: 'path', required: true, schema: Type.String() }];
  return { '/v1/projects/{projectId}/tasks/{taskId}/follow-up-eligibility': {
    parameters, get: { operationId: 'getTaskFollowUpEligibility', description: 'Returns current follow-up eligibility and a reason when unavailable. Creation rechecks eligibility atomically.',
      responses: { 200: { description: 'Current eligibility', content: { 'application/json': { schema: followUpEligibilitySchema } } },
        401: error('Authentication required'), 404: error('Task not found') } }
  }, '/v1/projects/{projectId}/tasks/{taskId}/follow-ups': {
    parameters,
    post: { operationId: 'createTaskFollowUp', description: 'Creates a queued follow-up for an eligible terminal task or a workspace task awaiting verification after all patch proposals and tool effects are resolved. Reusing the same key and instruction returns the existing task.',
      parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: followUpKeySchema }],
      requestBody: { required: true, content: { 'application/json': { schema: followUpInputSchema } } },
      responses: { 201: { description: 'Created or replayed follow-up task', content: { 'application/json': { schema: taskSchema } } },
        400: error('Invalid instruction or key'), 401: error('Authentication required'), 404: error('Task not found'), 409: error('Task state or idempotency conflict'), 502: error('Invalid task response') } }
  } };
}
