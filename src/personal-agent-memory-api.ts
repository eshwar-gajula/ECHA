import { Hono } from 'hono';
import { Value } from 'typebox/value';
import type { DatabaseSync } from 'node:sqlite';
import { addPersonalAgentMemory, deletePersonalAgentMemory, listPersonalAgentMemory, personalAgentMemoryInput,
  type PersonalAgentMemoryInput } from './personal-agent-memory.js';

export function createPersonalAgentMemoryApi(db: DatabaseSync) {
  const app = new Hono();
  const base = '/v1/projects/:projectId/personal-agents/:agentId/memory';
  app.get(base, c => {
    const rows = listPersonalAgentMemory(db, c.req.param('projectId'), c.req.param('agentId'));
    c.header('cache-control', 'no-store');
    return rows ? c.json({ memories: rows }) : c.json({ error: 'PERSONAL_AGENT_NOT_FOUND' }, 404);
  });
  app.post(base, async c => {
    const body: unknown = await c.req.json().catch(() => null);
    if (!Value.Check(personalAgentMemoryInput, body)) return c.json({ error: 'INVALID_PERSONAL_AGENT_MEMORY' }, 400);
    try {
      const memory = addPersonalAgentMemory(db, c.req.param('projectId'), c.req.param('agentId'), body as PersonalAgentMemoryInput);
      c.header('cache-control', 'no-store');
      return memory ? c.json({ memory }, 201) : c.json({ error: 'PERSONAL_AGENT_NOT_FOUND' }, 404);
    } catch (error) {
      if (error instanceof Error && error.message === 'PERSONAL_AGENT_MEMORY_LIMIT') return c.json({ error: error.message }, 409);
      if (error instanceof Error && error.message === 'INVALID_PERSONAL_AGENT_MEMORY') return c.json({ error: error.message }, 400);
      if (error instanceof Error && error.message === 'PERSONAL_AGENT_MEMORY_PRIVATE_CONTENT') return c.json({ error: error.message }, 400);
      throw error;
    }
  });
  app.delete(base + '/:memoryId', c => {
    const deleted = deletePersonalAgentMemory(db, c.req.param('projectId')!, c.req.param('agentId')!, c.req.param('memoryId')!);
    c.header('cache-control', 'no-store');
    return deleted ? c.json({ deleted: true }) : c.json({ error: 'PERSONAL_AGENT_MEMORY_NOT_FOUND' }, 404);
  });
  return app;
}
