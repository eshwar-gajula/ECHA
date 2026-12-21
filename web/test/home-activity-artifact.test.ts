import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HomeWorkspace, type HomeWorkspaceProps } from '../src/ui/home-workspace';
import type { ProjectArtifactMetadata } from '../src/api';

test('Home activity links only published artifacts in the selected project', () => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const artifact = { id, projectId: 'project', name: 'Release notes', version: 1, updatedAt: '2026-12-20T00:00:00Z' } as ProjectArtifactMetadata;
  const props: HomeWorkspaceProps = {
    projectId: 'project', projectName: 'Project', tasks: [], inboxItems: [], loading: false, agentActivityLoading: false,
    events: [{ id: 'event', sequence: 1, type: 'artifact.created', createdAt: artifact.updatedAt, payload: { id } }],
    artifacts: [artifact], onOpenArtifact() {}, onCreateTask: async () => true, onOpenChat() {}, onOpenTasks() {},
    onOpenActivity() {}, onOpenInbox() {}, onOpenInboxQuestion() {}, onOpenAgents() {}, onReviewInboxItem() {}, onRetryAgentActivity() {}, onSelectTask() {}
  };
  const render = (overrides: Partial<HomeWorkspaceProps> = {}) => renderToStaticMarkup(createElement(HomeWorkspace, { ...props, ...overrides }));
  assert.match(render(), /aria-label="Open artifact: Release notes"/u);
  assert.doesNotMatch(render({ projectId: 'other' }), /Open artifact: Release notes/u);
  assert.doesNotMatch(render({ events: [{ ...props.events[0]!, type: 'artifact.deleted' }] }), /Open artifact: Release notes/u);
  assert.doesNotMatch(render({ artifacts: [] }), /Open artifact: Release notes/u);
});
