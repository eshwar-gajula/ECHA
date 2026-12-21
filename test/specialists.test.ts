import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { Value } from 'typebox/value';
import { AGENT_ASSIGNMENT_ROLE_VALUES, agentAssignmentRoleSchema } from '../src/agent-assignments.js';
import { specialistAllowsTool, specialistRoleSchema, specialistSystemInstruction, type SpecialistRole } from '../src/specialists.js';

const workspaceRead = ['workspace_listFiles', 'workspace_searchText', 'workspace_readText', 'workspace_instructions',
  'workspace_lintSources', 'workspace_validateSources', 'workspace_buildSources'];
const sharedRoleCases: Array<{ role: SpecialistRole; prompt: RegExp; allowedTools: string[] }> = [
  { role: 'general', prompt: /general ECHA agent.*separate observed evidence from assumptions/i,
    allowedTools: [...workspaceRead, 'workspace_proposePatch', 'workspace_proposeEdit', 'skill_loadResources', 'mcp_tool_read_project', 'browser_readPage', 'browser_readAccessibilityTree', 'task_recordCompletion'] },
  { role: 'supervisor', prompt: /task supervisor.*cannot create or run child agents/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'mcp_tool_read_project', 'task_recordCompletion'] },
  { role: 'research', prompt: /research specialist.*source-backed facts/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'mcp_tool_read_project', 'task_recordCompletion'] },
  { role: 'coding', prompt: /coding specialist.*complete, focused patch proposal/i,
    allowedTools: [...workspaceRead, 'workspace_proposePatch', 'workspace_proposeEdit', 'skill_loadResources', 'mcp_tool_read_project', 'task_recordCompletion'] },
  { role: 'document', prompt: /document specialist.*Preserve source meaning/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'mcp_tool_read_project', 'task_recordCompletion'] },
  { role: 'security', prompt: /security specialist.*trust boundaries/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'task_recordCompletion'] },
  { role: 'automation', prompt: /automation specialist.*grants.*no browser, desktop, scheduling, or background capability/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'mcp_tool_read_project', 'task_recordCompletion'] },
  { role: 'testing', prompt: /testing specialist.*executed checks from proposed checks/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'task_recordCompletion'] },
  { role: 'review', prompt: /review specialist.*Review evidence independently/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'mcp_tool_read_project', 'task_recordCompletion'] },
  { role: 'personal', prompt: /personal assistance specialist.*current user objective.*does not itself access persistent personal memory/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'task_recordCompletion'] },
  { role: 'conversation', prompt: /conversation specialist.*current conversation task.*no conversation-history or external-app tool/i,
    allowedTools: ['task_recordCompletion'] },
  { role: 'architect', prompt: /architecture specialist.*component boundaries, data flow, failure modes/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'mcp_tool_read_project', 'task_recordCompletion'] },
  { role: 'engineering', prompt: /engineering specialist.*complete focused change.*never applied by this role alone/i,
    allowedTools: [...workspaceRead, 'workspace_proposePatch', 'workspace_proposeEdit', 'skill_loadResources', 'mcp_tool_read_project', 'task_recordCompletion'] },
  { role: 'debug', prompt: /debug specialist.*Reproduce the observed failure/i,
    allowedTools: [...workspaceRead, 'workspace_proposePatch', 'workspace_proposeEdit', 'skill_loadResources', 'mcp_tool_read_project', 'task_recordCompletion'] },
  { role: 'qa', prompt: /quality assurance specialist.*acceptance criteria.*does not run shell commands/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'task_recordCompletion'] },
  { role: 'devops', prompt: /DevOps specialist.*cannot deploy, invoke a terminal, or access cloud infrastructure/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'task_recordCompletion'] },
  { role: 'ui-ux', prompt: /UI and UX specialist.*accessibility.*does not control a browser or desktop session/i,
    allowedTools: [...workspaceRead, 'workspace_proposePatch', 'workspace_proposeEdit', 'skill_loadResources', 'task_recordCompletion'] },
  { role: 'data', prompt: /data specialist.*data provenance/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'mcp_tool_read_project', 'task_recordCompletion'] },
  { role: 'browser', prompt: /browser specialist.*does not itself enable CDP, navigation/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'browser_readPage', 'browser_readAccessibilityTree', 'task_recordCompletion'] },
  { role: 'windows', prompt: /Windows interaction specialist.*does not itself enable UI Automation/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'task_recordCompletion'] },
  { role: 'memory', prompt: /memory specialist.*does not itself read or write persistent memory/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'task_recordCompletion'] },
  { role: 'voice', prompt: /voice specialist.*does not access a microphone, audio stream/i,
    allowedTools: ['task_recordCompletion'] },
  { role: 'verification', prompt: /verification specialist.*acceptance criteria against observable evidence/i,
    allowedTools: [...workspaceRead, 'skill_loadResources', 'task_recordCompletion'] }
];
const toolCandidates = [...workspaceRead, 'workspace_proposePatch', 'workspace_proposeEdit', 'skill_loadResources', 'mcp_tool_read_project',
  'task_recordCompletion', 'browser_open', 'browser_readPage', 'browser_readAccessibilityTree', 'windows_action', 'terminal_run', 'task_createChild'];

test('assignment, plan, evaluation and persisted role catalogs stay in parity', () => {
  const assignmentRoles = agentAssignmentRoleSchema.anyOf.map(item => item.const);
  const planRoles = specialistRoleSchema.anyOf.map(item => item.const);
  assert.deepEqual(assignmentRoles, [...AGENT_ASSIGNMENT_ROLE_VALUES]);
  assert.deepEqual(planRoles, ['general', 'supervisor', ...AGENT_ASSIGNMENT_ROLE_VALUES]);
  assert.deepEqual([...sharedRoleCases].map(item => item.role).sort(), [...planRoles].sort());
  for (const role of planRoles) assert.equal(Value.Check(specialistRoleSchema, role), true, `${role} validates for plans`);
  for (const role of AGENT_ASSIGNMENT_ROLE_VALUES) {
    assert.equal(Value.Check(agentAssignmentRoleSchema, role), true, `${role} validates for assignments`);
  }
  assert.equal(Value.Check(agentAssignmentRoleSchema, 'general'), false, 'general plan steps are not assignment personas');
  assert.equal(Value.Check(agentAssignmentRoleSchema, 'supervisor'), false, 'supervisor is a run controller, not a child assignment');
});

test('every specialist has bounded guidance, retains completion reporting, and denies unknown tools', () => {
  for (const { role, prompt, allowedTools } of sharedRoleCases) {
    assert.match(specialistSystemInstruction(role), /does not grant permissions/i);
    assert.match(specialistSystemInstruction(role), prompt, `${role} keeps its task-specific evaluation guidance`);
    for (const tool of toolCandidates) {
      assert.equal(specialistAllowsTool(role, tool), allowedTools.includes(tool), `${role} access to ${tool}`);
    }
  }
});

test('patch proposals follow each specialist profile policy', () => {
  for (const { role, allowedTools } of sharedRoleCases) {
    for (const tool of ['workspace_proposePatch', 'workspace_proposeEdit']) {
      assert.equal(specialistAllowsTool(role, tool), allowedTools.includes(tool), `${role}: ${tool}`);
    }
  }
});

test('security and testing specialists cannot call MCP tools while authorized read roles can', () => {
  assert.equal(specialistAllowsTool('security', 'mcp_tool_read_findings'), false);
  assert.equal(specialistAllowsTool('testing', 'mcp_tool_read_fixture'), false);
  assert.equal(specialistAllowsTool('research', 'mcp_tool_read_sources'), true);
  assert.equal(specialistAllowsTool('coding', 'mcp_tool_read_repository'), true);
});

test('role evaluation cases reach the shared Harness with the expected prompt and exact local tool surface', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-specialist-role-evals-'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Specialist role evaluation');
    const requests: Array<{ role: SpecialistRole; tools: string[]; system: string }> = [];
    const registry = new ModelRegistry([{ id: 'shared-local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'shared-local-model', capabilities: ['chat', 'tools'] }] });
        const payload = await request.json() as { tools: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: string }> };
        const system = payload.messages.find(message => message.role === 'system')?.content ?? '';
        const matched = sharedRoleCases.find(item => system.includes(specialistSystemInstruction(item.role)));
        assert.ok(matched, 'the active request contains one supported specialist profile');
        requests.push({ role: matched.role, tools: payload.tools.map(tool => tool.function.name), system });
        return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
          name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The role-specific evaluation completed without claiming unperformed work.' })
        } }] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, registry, root);

    for (const { role, prompt, allowedTools } of sharedRoleCases) {
      const task = store.createTask(project.id, `Evaluate the ${role} specialist's bounded task behavior.`);
      store.saveTaskPlan(project.id, task.id, 0, { steps: [{ id: 'evaluate-role', objective: `Complete the ${role} evaluation fixture.`,
        acceptance: 'Report only work completed by the supplied role and tools.', specialist: role, dependsOn: [] }] });
      const result = await harness.runNext(project.id, { privacy: 'local-only', workspaceRoot: root }, () => {});
      assert.equal(result?.id, task.id, `${role} evaluation targets its exact task`);
      assert.equal(result?.state, 'verifying', `${role} completion still requires independent verification`);
      const request = requests.at(-1)!;
      assert.equal(request.role, role);
      assert.match(request.system, prompt);
      assert.deepEqual(request.tools.sort(), [...allowedTools].filter(tool => !['skill_loadResources', 'workspace_instructions', 'workspace_lintSources', 'workspace_validateSources', 'workspace_buildSources'].includes(tool) && !tool.startsWith('browser_read') && !tool.startsWith('mcp_tool_')).sort(),
        `${role} receives only tools available in this local workspace-only fixture`);
      assert.ok(!request.tools.some(tool => ['browser_open', 'windows_action', 'terminal_run', 'task_createChild'].includes(tool)),
        `${role} does not gain unimplemented browser, desktop, terminal or nested-agent capabilities`);
      assert.equal(store.getTaskPlanReadiness(project.id, task.id)?.readiness.get('evaluate-role'), 'completed');
    }
    assert.equal(requests.length, sharedRoleCases.length, 'one shared local ModelRegistry serves each specialist evaluation');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
