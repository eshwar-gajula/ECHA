import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, countProjectInstructionCodePoints, isProjectInstructionWithinLimit, truncateProjectInstructionCodePoints, type Conversation, type KnowledgeSourceList, type Project, type ProjectArtifactMetadata, type ProjectInstructions } from '../src/api.js';
import { ProjectsWorkspace, type ProjectWorkspaceSummary } from '../src/ui/projects-workspace.js';
import { PROJECT_INSTRUCTIONS_REVISION_EXHAUSTED_MESSAGE, ProjectInstructionsEditor, projectInstructionsSaveErrorMessage } from '../src/ui/project-instructions-editor.js';
import { canCommitProjectInstructionsCache, decideProjectInstructionsNavigation, shouldGuardProjectInstructionsUnload } from '../src/project-instructions-guards.js';

const noop = () => {};
const summary: ProjectWorkspaceSummary = {
  taskCount: 4,
  activeConversationCount: 2,
  activeConversationTitle: 'Quarterly research plan',
  memoryCount: 3,
  knowledgeFileCount: 8,
  personalAgentCount: 2
};
const projects: Project[] = [{ id: 'project-current', name: 'Research workspace', createdAt: '2026-12-01T00:00:00.000Z' }];
const instructions: ProjectInstructions = { instructions: 'Use project-approved terms.', revision: 3, updatedAt: '2026-12-12T00:00:00.000Z' };

function renderProjects(overrides: Partial<Parameters<typeof ProjectsWorkspace>[0]> = {}) {
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(ProjectsWorkspace, {
    projects, activeProjectId: 'project-current', summary, summaryLoading: false, summaryError: null,
    instructions, instructionsLoading: false, instructionsError: null,
    isLoading: false, error: null, onSelect: noop, onCreate: async () => true,
    onOpenTasks: noop, onOpenConversation: noop, onOpenMemory: noop, onOpenKnowledge: noop, onOpenAgents: noop,
    onInstructionsDirtyChange: noop,
    onSaveInstructions: async (_projectId, input) => ({ ...instructions, instructions: input.instructions, revision: input.revision + 1 }),
    onReloadInstructions: async () => instructions,
    ...overrides
  })));
}

function renderInstructions(overrides: Partial<Parameters<typeof ProjectInstructionsEditor>[0]> = {}) {
  return renderToStaticMarkup(createElement(ProjectInstructionsEditor, {
    projectId: 'project-current', value: instructions, loading: false, loadError: null,
    onDirtyChange: noop,
    onSave: async (_projectId, input) => ({ ...instructions, instructions: input.instructions, revision: input.revision + 1 }),
    onReload: async () => instructions,
    ...overrides
  }));
}

test('Projects shows live selected-project counts and accessible routes to existing workspaces', () => {
  const html = renderProjects();
  assert.match(html, /Research workspace/);
  assert.match(html, /4<\/strong>/);
  assert.match(html, /Quarterly research plan/);
  assert.match(html, /2<\/strong>/);
  assert.match(html, /3<\/strong>/);
  assert.match(html, /8<\/strong>/);
  assert.match(html, /aria-label="Open tasks for the selected project"/);
  assert.match(html, /aria-label="Open the selected project conversation"/);
  assert.match(html, /aria-label="Open memory for the selected project"/);
  assert.match(html, /aria-label="Open indexed knowledge files for the selected project"/);
  assert.match(html, /aria-label="Open personal agents for the selected project"/);
});

test('Projects lists project-owned conversations and artifact metadata with exact open actions', () => {
  const conversations: Conversation[] = [{ id: 'conversation-a', projectId: 'project-current', title: 'Quarterly research plan',
    parentId: null, createdAt: '2026-12-12T00:00:00.000Z', archivedAt: null, deletedAt: null,
    isTemporary: false, expiresAt: null, mode: 'research' }];
  const artifacts: ProjectArtifactMetadata[] = [{ id: 'artifact-a', projectId: 'project-current', conversationId: 'conversation-a',
    sourceMessageId: 'message-a', name: 'Research brief.md', format: 'markdown', mediaType: 'text/markdown', byteLength: 124,
    sha256: 'a'.repeat(64), version: 3, createdAt: '2026-12-12T00:00:00.000Z', updatedAt: '2026-12-13T00:00:00.000Z' }];
  const html = renderProjects({ conversations, artifacts, onSelectConversation: noop, onSelectArtifact: noop,
    onBrowseConversations: noop, onOpenArtifacts: noop });
  assert.match(html, /id="project-conversations-title">Conversations/);
  assert.match(html, /aria-label="Open conversation: Quarterly research plan"/);
  assert.match(html, /aria-label="Open document: Research brief\.md"/);
  assert.match(html, /Revision 3 · Updated/);
  assert.match(html, />Browse in Chat</);
  assert.match(html, />Browse all documents</);
  assert.match(html, /data-project-id="project-current"/);
  assert.doesNotMatch(html, /\/workspace\/|absolute\/path|artifact content/i, 'Rows contain metadata and never expose a workspace root or document body.');
});

test('Project contents expose accessible loading, empty and retryable error states', () => {
  const loading = renderProjects({ conversationsLoading: true, artifactsLoading: true });
  assert.match(loading, /role="status">Loading project conversations/);
  assert.match(loading, /role="status">Loading project documents/);
  const empty = renderProjects();
  assert.match(empty, /No saved conversations in this project yet/);
  assert.match(empty, /No saved documents in this project yet/);
  const error = renderProjects({ conversationsError: 'Request failed', artifactsError: 'Request failed',
    onRetryConversations: noop, onRetryArtifacts: noop });
  assert.match(error, /role="alert">Could not load this project’s conversations/);
  assert.match(error, /role="alert">Could not load this project’s saved documents/);
  assert.equal((error.match(/>Try again</g) ?? []).length, 2);
});

test('Projects lists metadata-only indexed sources with a verified-preview action', () => {
  const knowledgeSources: KnowledgeSourceList = { projectId: 'project-current', truncated: false, sources: [{ sourceId: '12',
    path: 'docs/release-guide.md', sha256: 'b'.repeat(64), bytes: 25_000,
    modifiedAt: '2026-12-12T00:00:00.000Z', indexedAt: '2026-12-13T00:00:00.000Z' }] };
  const html = renderProjects({ knowledgeSources, onSelectKnowledgeSource: noop });
  assert.match(html, /id="project-sources-title">Indexed sources/);
  assert.match(html, /aria-label="Open indexed source: docs\/release-guide\.md"/);
  assert.match(html, /25 KB · Indexed/);
  assert.match(html, /aria-label="Scrollable indexed source list"/);
  assert.match(html, /These are index records and may be out of date/);
  assert.doesNotMatch(html, /private\/workspace|absolute\/path|source body|private indexed body/i);
});

test('Indexed sources expose accessible loading, empty, retryable error and truncated states', () => {
  const loading = renderProjects({ knowledgeSourcesLoading: true });
  assert.match(loading, /role="status">Loading indexed sources/);
  const empty = renderProjects({ knowledgeSources: { projectId: 'project-current', sources: [], truncated: false } });
  assert.match(empty, /No indexed sources/);
  const error = renderProjects({ knowledgeSourcesError: 'Request failed', onRetryKnowledgeSources: noop });
  assert.match(error, /role="alert">Could not load this project’s indexed sources/);
  assert.equal((error.match(/>Try again</g) ?? []).length, 1);
  const truncated = renderProjects({ knowledgeSources: { projectId: 'project-current', sources: [], truncated: true }, onOpenKnowledge: noop });
  assert.match(truncated, /Showing the first 100 entries/);
  assert.match(truncated, />Search the full index</);
});

test('Projects includes a labelled, project-scoped instructions editor with its saved text and code-point limit', () => {
  const html = renderProjects();
  assert.match(html, /id="project-instructions-title">Instructions/);
  assert.match(html, /for="project-instructions-draft">Instructions for this project/);
  assert.match(html, /data-project-id="project-current"/);
  assert.match(html, /Use project-approved terms\./);
  assert.match(html, /maxLength="16000"/u, 'The HTML input bound leaves room for 8,000 UTF-16 surrogate-pair characters before code-point clamping.');
  assert.match(html, /27 \/ 8,000 characters/);
  assert.match(html, /Used in this project’s persistent conversations and ECHA tasks/);
  assert.match(html, /Cloud-assisted Codex tasks include these instructions and send their text to your configured Codex account/);
});

test('Projects disables project navigation and selection while instructions are saving', () => {
  const html = renderProjects({ instructionsSaving: true });
  assert.match(html, /aria-label="Open tasks for the selected project" disabled=""/);
  assert.match(html, /aria-label="Open the selected project conversation" disabled=""/);
  assert.match(html, /aria-pressed="true" disabled=""/);
  assert.match(html, /id="new-project-name"[^>]*disabled=""/);
});

test('project instruction editor counts emoji as one Unicode code point each', () => {
  assert.equal(countProjectInstructionCodePoints('😀'.repeat(4_001)), 4_001);
  assert.equal(countProjectInstructionCodePoints('😀'.repeat(8_000)), 8_000);
  assert.equal(countProjectInstructionCodePoints('😀'.repeat(8_001)), 8_001);
  assert.equal(isProjectInstructionWithinLimit('😀'.repeat(4_001)), true);
  assert.equal(isProjectInstructionWithinLimit('😀'.repeat(8_000)), true);
  assert.equal(isProjectInstructionWithinLimit('😀'.repeat(8_001)), false);
});

test('project instruction truncation clamps by code point without splitting surrogate pairs', () => {
  const truncated = truncateProjectInstructionCodePoints(`${'a'.repeat(7_999)}😀tail`);
  assert.equal(truncated, `${'a'.repeat(7_999)}😀`);
  assert.equal(countProjectInstructionCodePoints(truncated), 8_000);
  assert.equal(truncateProjectInstructionCodePoints('😀'.repeat(8_001)), '😀'.repeat(8_000));
});

test('Project instructions editor exposes loading, empty and load-error states accessibly', () => {
  const loading = renderInstructions({ value: null, loading: true });
  assert.match(loading, /role="status">Loading project instructions/);
  assert.match(loading, /disabled=""/);
  const empty = renderInstructions({ value: { instructions: '', revision: 0, updatedAt: null } });
  assert.match(empty, /0 \/ 8,000 characters/);
  assert.match(empty, /Revision 0/);
  const error = renderInstructions({ value: null, loading: false, loadError: 'Instructions could not be loaded.' });
  assert.match(error, /role="alert"><span>Instructions could not be loaded/);
  assert.match(error, />Try again</);
});

test('in-flight instruction saves block navigation without a discard prompt and remain protected until settled', () => {
  let confirmationCount = 0;
  const confirmDiscard = () => { confirmationCount += 1; return true; };
  assert.equal(decideProjectInstructionsNavigation(true, true, confirmDiscard), 'save-in-progress');
  assert.equal(confirmationCount, 0, 'A pending save never displays a discard confirmation.');
  assert.equal(shouldGuardProjectInstructionsUnload(false, true), true, 'Reload and close stay guarded during a save.');
  assert.equal(decideProjectInstructionsNavigation(false, true, confirmDiscard), 'proceed');
  assert.equal(confirmationCount, 1, 'Discard confirmation becomes available after saving finishes.');
  assert.equal(shouldGuardProjectInstructionsUnload(true, false), true, 'Unsaved drafts remain guarded after a failed save.');
});

test('late project instruction writes cannot repopulate the query cache after disconnect', () => {
  assert.equal(canCommitProjectInstructionsCache(4, 4, true), true, 'A connected session can cache its own save.');
  assert.equal(canCommitProjectInstructionsCache(4, 5, true), false, 'A newer session rejects a previous session response.');
  assert.equal(canCommitProjectInstructionsCache(4, 4, false), false, 'A disconnected session cannot repopulate cleared cache data.');
});

test('project instruction revision exhaustion shows a terminal message instead of a connection retry', () => {
  assert.equal(projectInstructionsSaveErrorMessage(new ApiError(409, 'PROJECT_INSTRUCTIONS_REVISION_EXHAUSTED')),
    PROJECT_INSTRUCTIONS_REVISION_EXHAUSTED_MESSAGE);
  assert.notEqual(projectInstructionsSaveErrorMessage(new ApiError(409, 'PROJECT_INSTRUCTIONS_REVISION_EXHAUSTED')),
    'Could not save project instructions. Check the connection and try again.');
  assert.equal(projectInstructionsSaveErrorMessage(new ApiError(503, 'PROVIDER_UNAVAILABLE')),
    'Could not save project instructions. Check the connection and try again.');
});

test('Projects does not turn unavailable project data into false zero counts', () => {
  const html = renderProjects({
    summary: { taskCount: null, activeConversationCount: null, activeConversationTitle: null,
      memoryCount: null, knowledgeFileCount: null, personalAgentCount: null },
    summaryLoading: false,
    summaryError: 'Some project details could not be loaded.'
  });
  assert.equal((html.match(/Unavailable/g) ?? []).length, 5);
  assert.match(html, /Some project details could not be loaded/);
  assert.doesNotMatch(html, /<strong>0<\/strong>/);
});

test('Projects prompts for a real project before showing a project summary', () => {
  const html = renderProjects({ activeProjectId: null, summary: null });
  assert.match(html, /Choose a project to see its live tasks, conversation, memories, indexed files, and agents/);
  assert.doesNotMatch(html, /Selected project details/);
});
