import { randomUUID } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import { browserUploadMetadataAllowed, type BrowserUploadMediaType } from './browser-upload.js';
import { browserDownloadMetadataAllowed, type BrowserDownloadMediaType } from './browser-download.js';
import type { CdpClient } from './cdp.js';

export type BrowserElementSummary = {
  tag: string;
  role: string;
  label: string;
  text: string;
  disabled: boolean;
};

export type BrowserObservationValidation =
  | { status: 'current' }
  | { status: 'stale'; reason: 'detached' | 'changed' | 'document-changed' | 'context-lost' };

export type BrowserElementObservation = { handle: string; element: BrowserElementSummary };
export type BrowserShadowElementSummary = Pick<BrowserElementSummary, 'tag' | 'role' | 'label' | 'text'>;
export type BrowserShadowObservation = { handle: string; element: BrowserShadowElementSummary };
export type BrowserShadowObservationRead =
  | { status: 'current'; element: BrowserShadowElementSummary }
  | { status: 'stale'; reason: 'detached' | 'changed' | 'document-changed' | 'context-lost' };

export type ReviewedFormSubmission = { formId: string; submitterId: string; actionUrl: string; fieldName: string; fieldValue: string };
export type ReviewedFormDispatchResult =
  | { status: 'dispatched' }
  | { status: 'stale'; reason: 'detached' | 'replaced' | 'changed' | 'document-changed' | 'context-lost' }
  | { status: 'policy-blocked'; reason: 'invalid-handles' | 'review-mismatch' | 'form-policy' | 'field-policy' | 'submitter-policy' };

export type ReviewedFileUpload = {
  formId: string;
  inputId: string;
  fieldName: string;
  submitterId: string;
  actionUrl: string;
  fileName: string;
  fileSize: number;
  mediaType: BrowserUploadMediaType;
};
export type ReviewedFileUploadResult =
  | { status: 'dispatched' }
  | { status: 'uncertain' }
  | { status: 'stale'; reason: 'detached' | 'replaced' | 'changed' | 'document-changed' | 'context-lost' }
  | { status: 'policy-blocked'; reason: 'invalid-handles' | 'review-mismatch' | 'form-policy' | 'field-policy' | 'submitter-policy' };

export type ReviewedLinkNavigation = { anchorId: string; destinationUrl: string };
export type ReviewedLinkNavigationResult =
  | { status: 'dispatched' }
  | { status: 'uncertain' }
  | { status: 'stale'; reason: 'detached' | 'replaced' | 'changed' | 'document-changed' | 'context-lost' }
  | { status: 'policy-blocked'; reason: 'invalid-handle' | 'review-mismatch' | 'link-policy' };
export type ReviewedLinkDownload = { anchorId: string; destinationUrl: string; fileName: string };

export class BrowserObservationError extends Error {
  constructor(readonly code: 'invalid-selector' | 'target-not-found' | 'target-ambiguous' | 'shadow-root-unavailable' |
    'observation-limit' | 'observation-expired' | 'cdp-failure') {
    super(`BROWSER_OBSERVATION_${code.replaceAll('-', '_').toUpperCase()}`);
    this.name = 'BrowserObservationError';
  }
}

type RemoteObject = { type?: unknown; subtype?: unknown; objectId?: unknown; value?: unknown };
type PropertyDescriptor = { name?: unknown; value?: RemoteObject };
type FormSnapshot = { action: string; method: string; enctype: string; target: string };
type FieldSnapshot = { name: string; type: string; disabled: boolean; readOnly: boolean };
type SubmitterSnapshot = { tag: string; type: string; disabled: boolean; hasFormAction: boolean; hasFormMethod: boolean; hasFormEnctype: boolean; hasFormTarget: boolean };
type LinkSnapshot = { href: string; target: string; hasDownload: boolean; downloadName: string };
type ElementSnapshot = BrowserElementSummary & { connected: true; elementId: string; form: FormSnapshot | null; field: FieldSnapshot | null; submitter: SubmitterSnapshot | null; link: LinkSnapshot | null };
type PendingObservation = { objectId: string; documentToken: string; snapshot: ElementSnapshot };
type PendingShadowObservation = {
  hostObjectIds: string[];
  rootObjectIds: string[];
  targetObjectId: string;
  documentToken: string;
  expiresAt: number;
  selectors: { hosts: string[]; target: string };
};
type BrowserObservationCdpClient = Pick<CdpClient, 'send'> & Partial<Pick<CdpClient, 'supportsCommand'>>;

class ObservationContextLostError extends Error {}

const MAX_PENDING_OBSERVATIONS = 24;
const MAX_SELECTOR_LENGTH = 512;
const MAX_SUMMARY_TEXT = 240;
const MAX_SHADOW_HOST_DEPTH = 4;
const MAX_SHADOW_SELECTOR_LENGTH = 128;
const MAX_SHADOW_DOM_NODES_PER_ROOT = 512;
const SHADOW_OBSERVATION_TTL_MS = 30_000;

// A deliberately small CSS subset keeps page-side selector evaluation bounded
// and prevents expensive selectors such as :has(), combinators, or wildcards.
const SHADOW_SELECTOR_PATTERN = /^(?:(?:[a-z][a-z0-9-]{0,63})?(?:#[a-z_][a-z0-9_-]{0,63})?(?:\.[a-z_][a-z0-9_-]{0,63}){0,4})$/iu;

const SHADOW_UNIQUE_MATCH_FUNCTION = `function findUnique(root, selector) {
  const maxNodes = ${MAX_SHADOW_DOM_NODES_PER_ROOT};
  const stack = [];
  const children = root && root.children;
  if (!children || children.length > maxNodes) return { state: 'limit' };
  for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
  let visited = 0;
  let match = null;
  while (stack.length > 0) {
    const node = stack.pop();
    visited++;
    if (visited > maxNodes) return { state: 'limit' };
    if (node.matches(selector)) {
      if (match) return { state: 'ambiguous' };
      match = node;
    }
    const descendants = node.children;
    if (visited + stack.length + descendants.length > maxNodes) return { state: 'limit' };
    for (let index = descendants.length - 1; index >= 0; index--) stack.push(descendants[index]);
  }
  return match ? { state: 'ok', node: match } : { state: 'missing' };
}`;

const SHADOW_SUMMARY_FUNCTION = `function summarize(node) {
  const field = node.matches('input,textarea,select,[contenteditable=""],[contenteditable="true"]');
  const raw = !field && typeof node.innerText === 'string' ? node.innerText : '';
  const text = raw.replace(/\\s+/g, ' ').trim().slice(0, ${MAX_SUMMARY_TEXT});
  const aria = node.getAttribute('aria-label') || '';
  const title = node.getAttribute('title') || '';
  return { tag: node.localName || '', role: node.getAttribute('role') || '', label: (aria || title).slice(0, ${MAX_SUMMARY_TEXT}), text };
}`;

function safeShadowSelector(selector: unknown): selector is string {
  return typeof selector === 'string' && selector.length > 0 && selector.length <= MAX_SHADOW_SELECTOR_LENGTH &&
    SHADOW_SELECTOR_PATTERN.test(selector);
}

function parseShadowSummary(value: unknown): BrowserShadowElementSummary | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.tag !== 'string' || typeof item.role !== 'string' || typeof item.label !== 'string' || typeof item.text !== 'string') {
    return undefined;
  }
  const clean = (text: string, limit: number) => text.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, limit);
  return { tag: clean(item.tag, 40), role: clean(item.role, 80), label: clean(item.label, MAX_SUMMARY_TEXT),
    text: clean(item.text, MAX_SUMMARY_TEXT) };
}

function sameLocalPath(left: string, right: string): boolean {
  const actual = resolve(left);
  const expected = resolve(right);
  return process.platform === 'win32' ? actual.toLowerCase() === expected.toLowerCase() : actual === expected;
}

const REVIEWED_FORM_SUBMIT_FUNCTION = `function(field, submitter, policyJson) { /* echa:submit-reviewed-form */
  const stale = reason => ({ status: 'stale', reason });
  const blocked = reason => ({ status: 'policy-blocked', reason });
  try {
    const policy = JSON.parse(policyJson);
    const form = this;
    if (!(form instanceof HTMLFormElement) || !field || !submitter) return blocked('form-policy');
    const inspectState = () => {
      const formState = { action: form.action || location.href, method: (form.method || 'get').toUpperCase(),
        enctype: form.enctype || 'application/x-www-form-urlencoded', target: form.target || '' };
      const isField = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement;
      const fieldState = isField ? { name: field.name, type: field instanceof HTMLInputElement ? field.type : field.localName,
        disabled: field.matches(':disabled'), readOnly: 'readOnly' in field && field.readOnly === true } : null;
      const isSubmitter = submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement;
      const submitterState = isSubmitter && submitter.type === 'submit' ? { tag: submitter.localName, type: submitter.type,
        disabled: submitter.matches(':disabled'), hasFormAction: submitter.hasAttribute('formaction'),
        hasFormMethod: submitter.hasAttribute('formmethod'), hasFormEnctype: submitter.hasAttribute('formenctype'),
        hasFormTarget: submitter.hasAttribute('formtarget') } : null;
      return { formState, fieldState, submitterState, isField, isSubmitter };
    };
    const checkBindings = () => {
      if (!form.isConnected || !field.isConnected || !submitter.isConnected) return stale('detached');
      if (form.id !== policy.reviewed.formId || submitter.id !== policy.reviewed.submitterId) return stale('changed');
      if (document.getElementById(policy.reviewed.formId) !== form || document.getElementById(policy.reviewed.submitterId) !== submitter) {
        return stale('replaced');
      }
      if (field.form !== form || submitter.form !== form) return stale('changed');
      const matchingFields = Array.from(form.elements).filter(element =>
        (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) &&
        element.name === policy.reviewed.fieldName);
      if (matchingFields.length !== 1 || matchingFields[0] !== field) return stale('replaced');
      const state = inspectState();
      if (JSON.stringify(state.formState) !== JSON.stringify(policy.baseline.form) ||
          JSON.stringify(state.fieldState) !== JSON.stringify(policy.baseline.field) ||
          JSON.stringify(state.submitterState) !== JSON.stringify(policy.baseline.submitter)) return stale('changed');
      if (!state.isField || field.name !== policy.reviewed.fieldName || field.value !== policy.reviewed.fieldValue) return stale('changed');
      return undefined;
    };
    const initialBinding = checkBindings();
    if (initialBinding) return initialBinding;
    const { formState, fieldState, submitterState, isField, isSubmitter } = inspectState();

    if (formState.action !== policy.reviewed.actionUrl || formState.method !== 'POST' ||
        formState.enctype !== 'application/x-www-form-urlencoded' || (formState.target !== '' && formState.target !== '_self')) {
      return blocked('form-policy');
    }
    let destination;
    try { destination = new URL(policy.reviewed.actionUrl); } catch { return blocked('review-mismatch'); }
    if (!['http:', 'https:'].includes(destination.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(destination.hostname) ||
        destination.username || destination.password || destination.hash || destination.origin !== location.origin) {
      return blocked('review-mismatch');
    }
    if (!isField || fieldState.name !== policy.reviewed.fieldName || fieldState.disabled || fieldState.readOnly ||
        field.value !== policy.reviewed.fieldValue ||
        (field instanceof HTMLInputElement && ['password', 'file', 'submit', 'button', 'reset', 'image', 'hidden', 'checkbox', 'radio'].includes(field.type))) {
      return blocked('field-policy');
    }
    if (!isSubmitter || submitterState.type !== 'submit' || submitterState.disabled || submitterState.hasFormAction ||
        submitterState.hasFormMethod || submitterState.hasFormEnctype || submitterState.hasFormTarget) {
      return blocked('submitter-policy');
    }
    // The browser task validates FormData before arming the exact request fence.
    // Recheck identities and values immediately before the one submit call.
    const finalBinding = checkBindings();
    if (finalBinding) return finalBinding;

    HTMLFormElement.prototype.requestSubmit.call(form, submitter);
    return { status: 'dispatched' };
  } catch {
    return blocked('form-policy');
  }
}`;

const REVIEWED_LINK_NAVIGATION_FUNCTION = `function(policyJson) { /* echa:navigate-reviewed-link */
  const stale = reason => ({ status: 'stale', reason });
  const blocked = reason => ({ status: 'policy-blocked', reason });
  let policy;
  let anchor;
  try {
    policy = JSON.parse(policyJson);
    anchor = this;
    if (!(anchor instanceof HTMLAnchorElement)) return blocked('link-policy');
    const checkBinding = () => {
      if (!anchor.isConnected) return stale('detached');
      if (anchor.id !== policy.reviewed.anchorId) return stale('changed');
      if (document.getElementById(policy.reviewed.anchorId) !== anchor) return stale('replaced');
      const state = { href: anchor.href, target: anchor.target || '', hasDownload: anchor.hasAttribute('download'), downloadName: anchor.getAttribute('download') || '' };
      if (JSON.stringify(state) !== JSON.stringify(policy.baseline)) return stale('changed');
      return undefined;
    };
    const initial = checkBinding();
    if (initial) return initial;
    if (anchor.href !== policy.reviewed.destinationUrl) return blocked('review-mismatch');
    const destination = new URL(policy.reviewed.destinationUrl);
    if (!['http:', 'https:'].includes(destination.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(destination.hostname) ||
        policy.reviewed.destinationUrl.includes('#') ||
        destination.username || destination.password || destination.hash || destination.origin !== location.origin) return blocked('review-mismatch');
    if ((anchor.target !== '' && anchor.target !== '_self') || anchor.hasAttribute('download')) return blocked('link-policy');
    const finalBinding = checkBinding();
    if (finalBinding) return finalBinding;
  } catch {
    return blocked('link-policy');
  }
  try {
    // Navigate directly to the reviewed href. Do not invoke page-owned click handlers.
    location.assign(policy.reviewed.destinationUrl);
    return { status: 'dispatched' };
  } catch {
    // Once the navigation call starts, a lost result cannot be retried safely.
    return { status: 'uncertain' };
  }
}`;

const REVIEWED_LINK_DOWNLOAD_FUNCTION = `function(policyJson) { /* echa:download-reviewed-link */
  const stale = reason => ({ status: 'stale', reason });
  const blocked = reason => ({ status: 'policy-blocked', reason });
  let policy;
  const anchor = this;
  try {
    policy = JSON.parse(policyJson);
    if (!(anchor instanceof HTMLAnchorElement)) return blocked('link-policy');
    const checkBinding = () => {
      if (!anchor.isConnected) return stale('detached');
      if (anchor.id !== policy.reviewed.anchorId) return stale('changed');
      if (document.getElementById(policy.reviewed.anchorId) !== anchor) return stale('replaced');
      const state = { href: anchor.href, target: anchor.target || '', hasDownload: anchor.hasAttribute('download'),
        downloadName: anchor.getAttribute('download') || '' };
      if (JSON.stringify(state) !== JSON.stringify(policy.baseline)) return stale('changed');
      return undefined;
    };
    const binding = checkBinding();
    if (binding) return binding;
    if (anchor.href !== policy.reviewed.destinationUrl ||
        (anchor.hasAttribute('download') && anchor.download !== '' && anchor.download !== policy.reviewed.fileName)) return blocked('review-mismatch');
    const destination = new URL(policy.reviewed.destinationUrl);
    if (!['http:', 'https:'].includes(destination.protocol) ||
        !['127.0.0.1', 'localhost', '[::1]'].includes(destination.hostname) ||
        policy.reviewed.destinationUrl.includes('#') || destination.username || destination.password || destination.hash ||
        destination.origin !== location.origin || (anchor.target !== '' && anchor.target !== '_self')) return blocked('link-policy');
    const finalBinding = checkBinding();
    if (finalBinding) return finalBinding;
  } catch { return blocked('link-policy'); }
  try {
    location.assign(policy.reviewed.destinationUrl);
    return { status: 'dispatched' };
  } catch { return { status: 'uncertain' }; }
}`;

const REVIEWED_FILE_UPLOAD_PREFLIGHT_FUNCTION = [
  "function(input, submitter, policyJson) { /* echa:review-file-upload-preflight */",
  "  const stale = reason => ({ status: 'stale', reason });",
  "  const blocked = reason => ({ status: 'policy-blocked', reason });",
  "  try {",
  "    const policy = JSON.parse(policyJson);",
  "    const form = this;",
  "    if (!(form instanceof HTMLFormElement) || !(input instanceof HTMLInputElement) ||",
  "        !(submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement)) return blocked('form-policy');",
  "    const inspect = () => ({",
  "      form: { action: form.action || location.href, method: (form.method || 'get').toUpperCase(),",
  "        enctype: form.enctype || 'application/x-www-form-urlencoded', target: form.target || '' },",
  "      field: { name: input.name, type: input.type, disabled: input.matches(':disabled'), readOnly: false },",
  "      submitter: submitter.type === 'submit' ? { tag: submitter.localName, type: submitter.type,",
  "        disabled: submitter.matches(':disabled'), hasFormAction: submitter.hasAttribute('formaction'),",
  "        hasFormMethod: submitter.hasAttribute('formmethod'), hasFormEnctype: submitter.hasAttribute('formenctype'),",
  "        hasFormTarget: submitter.hasAttribute('formtarget') } : null",
  "    });",
  "    const checkBindings = () => {",
  "      if (!form.isConnected || !input.isConnected || !submitter.isConnected) return stale('detached');",
  "      if (form.id !== policy.reviewed.formId || input.id !== policy.reviewed.inputId ||",
  "          submitter.id !== policy.reviewed.submitterId) return stale('changed');",
  "      if (document.getElementById(policy.reviewed.formId) !== form ||",
  "          document.getElementById(policy.reviewed.inputId) !== input ||",
  "          document.getElementById(policy.reviewed.submitterId) !== submitter) return stale('replaced');",
  "      if (input.form !== form || submitter.form !== form) return stale('changed');",
  "      const fileInputs = Array.from(form.elements).filter(element =>",
  "        element instanceof HTMLInputElement && element.type === 'file' && element.id === policy.reviewed.inputId);",
  "      if (fileInputs.length !== 1 || fileInputs[0] !== input) return stale('replaced');",
  "      const current = inspect();",
  "      if (JSON.stringify(current.form) !== JSON.stringify(policy.baseline.form) ||",
  "          JSON.stringify(current.field) !== JSON.stringify(policy.baseline.field) ||",
  "          JSON.stringify(current.submitter) !== JSON.stringify(policy.baseline.submitter)) return stale('changed');",
  "      return undefined;",
  "    };",
  "    const binding = checkBindings();",
  "    if (binding) return binding;",
  "    const state = inspect();",
  "    if (state.form.action !== policy.reviewed.actionUrl || state.form.method !== 'POST' ||",
  "        state.form.enctype !== 'multipart/form-data' || (state.form.target !== '' && state.form.target !== '_self')) return blocked('form-policy');",
  "    let destination;",
  "    try { destination = new URL(policy.reviewed.actionUrl); } catch { return blocked('review-mismatch'); }",
  "    if (!['http:', 'https:'].includes(destination.protocol) ||",
  "        !['127.0.0.1', 'localhost', '[::1]'].includes(destination.hostname) ||",
  "        destination.username || destination.password || destination.hash || destination.origin !== location.origin) return blocked('review-mismatch');",
  "    if (input.type !== 'file' || input.disabled || input.multiple || input.name !== policy.reviewed.fieldName || input.name === '') return blocked('field-policy');",
  "    if (submitter.type !== 'submit' || submitter.disabled || submitter.name !== '' ||",
  "        submitter.hasAttribute('formaction') || submitter.hasAttribute('formmethod') ||",
  "        submitter.hasAttribute('formenctype') || submitter.hasAttribute('formtarget')) return blocked('submitter-policy');",
  "    return { status: 'ready' };",
  "  } catch { return blocked('form-policy'); }",
  "}"
].join('\n');

const REVIEWED_FILE_UPLOAD_SUBMIT_FUNCTION = [
  "function(input, submitter, approvedFile, policyJson) { /* echa:submit-reviewed-file-upload */",
  "  const stale = reason => ({ status: 'stale', reason });",
  "  const blocked = reason => ({ status: 'policy-blocked', reason });",
  "  try {",
  "    const policy = JSON.parse(policyJson);",
  "    const form = this;",
  "    if (!(form instanceof HTMLFormElement) || !(input instanceof HTMLInputElement) || !(approvedFile instanceof File) ||",
  "        !(submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement)) return blocked('form-policy');",
  "    const inspect = () => ({",
  "      form: { action: form.action || location.href, method: (form.method || 'get').toUpperCase(),",
  "        enctype: form.enctype || 'application/x-www-form-urlencoded', target: form.target || '' },",
  "      field: { name: input.name, type: input.type, disabled: input.matches(':disabled'), readOnly: false },",
  "      submitter: submitter.type === 'submit' ? { tag: submitter.localName, type: submitter.type,",
  "        disabled: submitter.matches(':disabled'), hasFormAction: submitter.hasAttribute('formaction'),",
  "        hasFormMethod: submitter.hasAttribute('formmethod'), hasFormEnctype: submitter.hasAttribute('formenctype'),",
  "        hasFormTarget: submitter.hasAttribute('formtarget') } : null",
  "    });",
  "    const checkBindings = () => {",
  "      if (!form.isConnected || !input.isConnected || !submitter.isConnected) return stale('detached');",
  "      if (form.id !== policy.reviewed.formId || input.id !== policy.reviewed.inputId ||",
  "          submitter.id !== policy.reviewed.submitterId) return stale('changed');",
  "      if (document.getElementById(policy.reviewed.formId) !== form ||",
  "          document.getElementById(policy.reviewed.inputId) !== input ||",
  "          document.getElementById(policy.reviewed.submitterId) !== submitter) return stale('replaced');",
  "      if (input.form !== form || submitter.form !== form) return stale('changed');",
  "      const fileInputs = Array.from(form.elements).filter(element =>",
  "        element instanceof HTMLInputElement && element.type === 'file' && element.id === policy.reviewed.inputId);",
  "      if (fileInputs.length !== 1 || fileInputs[0] !== input) return stale('replaced');",
  "      const current = inspect();",
  "      if (JSON.stringify(current.form) !== JSON.stringify(policy.baseline.form) ||",
  "          JSON.stringify(current.field) !== JSON.stringify(policy.baseline.field) ||",
  "          JSON.stringify(current.submitter) !== JSON.stringify(policy.baseline.submitter)) return stale('changed');",
  "      return undefined;",
  "    };",
  "    const initialBinding = checkBindings();",
  "    if (initialBinding) return initialBinding;",
  "    const state = inspect();",
  "    if (state.form.action !== policy.reviewed.actionUrl || state.form.method !== 'POST' ||",
  "        state.form.enctype !== 'multipart/form-data' || (state.form.target !== '' && state.form.target !== '_self')) return blocked('form-policy');",
  "    let destination;",
  "    try { destination = new URL(policy.reviewed.actionUrl); } catch { return blocked('review-mismatch'); }",
  "    if (!['http:', 'https:'].includes(destination.protocol) ||",
  "        !['127.0.0.1', 'localhost', '[::1]'].includes(destination.hostname) ||",
  "        destination.username || destination.password || destination.hash || destination.origin !== location.origin) return blocked('review-mismatch');",
  "    if (input.type !== 'file' || input.disabled || input.multiple || input.name !== policy.reviewed.fieldName || input.name === '') return blocked('field-policy');",
  "    if (submitter.type !== 'submit' || submitter.disabled || submitter.name !== '' ||",
  "        submitter.hasAttribute('formaction') || submitter.hasAttribute('formmethod') ||",
  "        submitter.hasAttribute('formenctype') || submitter.hasAttribute('formtarget')) return blocked('submitter-policy');",
  "    const files = Array.from(input.files || []);",
  "    if (files.length !== 1 || files[0] !== approvedFile || approvedFile.name !== policy.reviewed.fileName ||",
  "        approvedFile.size !== policy.reviewed.fileSize || approvedFile.type !== policy.reviewed.mediaType) {",
  "      return blocked('field-policy');",
  "    }",
  "    const enforceReviewedFile = event => {",
  "      if (event.target !== form) return;",
  "      event.stopImmediatePropagation();",
  "      const data = event.formData;",
  "      for (const key of new Set(data.keys())) data.delete(key);",
  "      data.append(policy.reviewed.fieldName, approvedFile);",
  "    };",
  "    window.addEventListener('formdata', enforceReviewedFile, true);",
  "    try {",
  "      const data = new FormData(form, submitter);",
  "      const entries = Array.from(data.entries());",
  "      if (entries.length !== 1 || entries[0]?.[0] !== policy.reviewed.fieldName || entries[0]?.[1] !== approvedFile) return blocked('form-policy');",
  "      const finalBinding = checkBindings();",
  "      if (finalBinding) return finalBinding;",
  "      const finalFiles = Array.from(input.files || []);",
  "      if (finalFiles.length !== 1 || finalFiles[0] !== approvedFile) return blocked('field-policy');",
  "      HTMLFormElement.prototype.requestSubmit.call(form, submitter);",
  "      return { status: 'dispatched' };",
  "    } finally { window.removeEventListener('formdata', enforceReviewedFile, true); }",
  "  } catch { return blocked('form-policy'); }",
  "}"
].join('\n');

/**
 * Read-only top-frame element observation over an isolated CDP execution world.
 * Handles are opaque, session-local and single-use. This class does not click or
 * retry actions; a stale handle requires a new observation by the caller.
 */
export class BrowserElementObserver {
  private readonly objectGroup = `echa-observation-${randomUUID()}`;
  private readonly handles = new Map<string, PendingObservation>();
  private readonly shadowHandles = new Map<string, PendingShadowObservation>();
  private closed = false;

  private constructor(
    private readonly client: BrowserObservationCdpClient,
    private readonly sessionId: string,
    private readonly executionContextId: number,
    private readonly documentToken: string
  ) {}

  static async create(client: BrowserObservationCdpClient, sessionId: string, frameId: string, documentToken: string,
    signal?: AbortSignal): Promise<BrowserElementObserver> {
    if (!sessionId || !frameId || !documentToken || documentToken.length > 256) {
      throw new BrowserObservationError('cdp-failure');
    }
    const world = await client.send('Page.createIsolatedWorld', {
      frameId,
      worldName: `echa-observer-${randomUUID()}`,
      grantUniveralAccess: false
    }, sessionId, { signal });
    if (!Number.isInteger(world.executionContextId)) throw new BrowserObservationError('cdp-failure');
    return new BrowserElementObserver(client, sessionId, world.executionContextId as number, documentToken);
  }

  async observe(selector: string, signal?: AbortSignal): Promise<BrowserElementObservation> {
    this.assertOpen();
    if (typeof selector !== 'string' || selector.length === 0 || selector.length > MAX_SELECTOR_LENGTH ||
        /[\u0000-\u001f\u007f]/u.test(selector)) throw new BrowserObservationError('invalid-selector');
    if (this.handles.size + this.shadowHandles.size >= MAX_PENDING_OBSERVATIONS) throw new BrowserObservationError('observation-limit');
    signal?.throwIfAborted();

    const selectorLiteral = JSON.stringify(selector);
    const selection = await this.send('Runtime.evaluate', {
      expression: `(() => { let nodes; try { nodes = document.querySelectorAll(${selectorLiteral}); } catch { return { state: 'invalid' }; } if (nodes.length === 0) return { state: 'missing' }; if (nodes.length !== 1) return { state: 'ambiguous' }; const node = nodes.item(0); if (!(node instanceof Element) || !node.isConnected) return { state: 'missing' }; return { state: 'ok', node }; })()`,
      contextId: this.executionContextId,
      objectGroup: this.objectGroup,
      returnByValue: false,
      awaitPromise: false,
      userGesture: false
    }, signal);

    const wrapper = (selection.result ?? {}) as RemoteObject;
    if (typeof wrapper.objectId !== 'string') throw new BrowserObservationError('cdp-failure');
    let targetObjectId: string | undefined;
    try {
      const propertyResult = await this.send('Runtime.getProperties', {
        objectId: wrapper.objectId,
        ownProperties: true,
        accessorPropertiesOnly: false,
        generatePreview: false
      }, signal);
      const descriptors = Array.isArray(propertyResult.result) ? propertyResult.result as PropertyDescriptor[] : [];
      const state = descriptors.find(property => property.name === 'state')?.value?.value;
      if (state === 'invalid') throw new BrowserObservationError('invalid-selector');
      if (state === 'missing') throw new BrowserObservationError('target-not-found');
      if (state === 'ambiguous') throw new BrowserObservationError('target-ambiguous');
      const node = descriptors.find(property => property.name === 'node')?.value;
      if (state !== 'ok' || node?.subtype !== 'node' || typeof node.objectId !== 'string') {
        throw new BrowserObservationError('cdp-failure');
      }
      targetObjectId = node.objectId;
    } finally {
      await this.releaseObject(wrapper.objectId);
    }

    let observed: Record<string, unknown>;
    try {
      observed = await this.send('Runtime.callFunctionOn', {
        objectId: targetObjectId,
        functionDeclaration: `function() { /* echa:observe-element */ const e = this; const raw = typeof e.innerText === 'string' ? e.innerText : (e.textContent || ''); const text = raw.replace(/\\s+/g, ' ').trim().slice(0, ${MAX_SUMMARY_TEXT}); const aria = e.getAttribute('aria-label') || ''; const title = e.getAttribute('title') || ''; const form = e instanceof HTMLFormElement ? { action: e.action || location.href, method: (e.method || 'get').toUpperCase(), enctype: e.enctype || 'application/x-www-form-urlencoded', target: e.target || '' } : null; const isField = e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement; const field = isField ? { name: e.name, type: e instanceof HTMLInputElement ? e.type : e.localName, disabled: e.matches(':disabled'), readOnly: 'readOnly' in e && e.readOnly === true } : null; const isSubmitter = e instanceof HTMLButtonElement || e instanceof HTMLInputElement; const submitter = isSubmitter && e.type === 'submit' ? { tag: e.localName, type: e.type, disabled: e.matches(':disabled'), hasFormAction: e.hasAttribute('formaction'), hasFormMethod: e.hasAttribute('formmethod'), hasFormEnctype: e.hasAttribute('formenctype'), hasFormTarget: e.hasAttribute('formtarget') } : null; const link = e instanceof HTMLAnchorElement ? { href: e.href, target: e.target || '', hasDownload: e.hasAttribute('download'), downloadName: e.getAttribute('download') || '' } : null; return { connected: e.isConnected === true, elementId: e.id || '', tag: e.localName || '', role: e.getAttribute('role') || '', label: (aria || title).slice(0, ${MAX_SUMMARY_TEXT}), text, disabled: e.matches(':disabled'), form, field, submitter, link }; }`,
        returnByValue: true,
        awaitPromise: false,
        userGesture: false
      }, signal);
    } catch (error) {
      await this.releaseObject(targetObjectId);
      throw error;
    }
    const snapshot = parseSnapshot((observed.result as RemoteObject | undefined)?.value);
    if (!snapshot) {
      await this.releaseObject(targetObjectId);
      throw new BrowserObservationError('cdp-failure');
    }
    const handle = randomUUID();
    this.handles.set(handle, { objectId: targetObjectId, documentToken: this.documentToken, snapshot });
    return { handle, element: publicSummary(snapshot) };
  }

  /**
   * Observes one element below a bounded chain of open shadow roots. The
   * resulting identity is kept in a separate map and can only be read again;
   * it is never accepted by the reviewed link, form, or upload action methods.
   */
  async observeOpenShadowPath(hostSelectors: readonly string[], targetSelector: string, signal?: AbortSignal): Promise<BrowserShadowObservation> {
    this.assertOpen();
    if (!Array.isArray(hostSelectors) || hostSelectors.length < 1 || hostSelectors.length > MAX_SHADOW_HOST_DEPTH ||
        !hostSelectors.every(safeShadowSelector) || !safeShadowSelector(targetSelector)) {
      throw new BrowserObservationError('invalid-selector');
    }
    if (this.handles.size + this.shadowHandles.size >= MAX_PENDING_OBSERVATIONS) throw new BrowserObservationError('observation-limit');
    signal?.throwIfAborted();

    const selectors = { hosts: [...hostSelectors], target: targetSelector };
    const expression = `(() => { /* echa:observe-open-shadow-path */ const selectors = ${JSON.stringify(selectors)}; const findUnique = ${SHADOW_UNIQUE_MATCH_FUNCTION}; const summarize = ${SHADOW_SUMMARY_FUNCTION}; const hosts = []; const roots = []; let root = document; for (const selector of selectors.hosts) { const found = findUnique(root, selector); if (found.state !== 'ok') return { state: found.state }; const host = found.node; const shadowRoot = host.shadowRoot; if (!(shadowRoot instanceof ShadowRoot)) return { state: 'shadow-root-unavailable' }; hosts.push(host); roots.push(shadowRoot); root = shadowRoot; } const found = findUnique(root, selectors.target); if (found.state !== 'ok') return { state: found.state }; const summary = summarize(found.node); const result = { state: 'ok', target: found.node, tag: summary.tag, role: summary.role, label: summary.label, text: summary.text }; for (let index = 0; index < hosts.length; index++) { result['host' + index] = hosts[index]; result['root' + index] = roots[index]; } return result; })()`;
    const selection = await this.send('Runtime.evaluate', {
      expression,
      contextId: this.executionContextId,
      objectGroup: this.objectGroup,
      returnByValue: false,
      awaitPromise: false,
      userGesture: false
    }, signal);
    const wrapper = (selection.result ?? {}) as RemoteObject;
    if (typeof wrapper.objectId !== 'string') throw new BrowserObservationError('cdp-failure');
    const objectIds: string[] = [];
    try {
      const propertyResult = await this.send('Runtime.getProperties', {
        objectId: wrapper.objectId,
        ownProperties: true,
        accessorPropertiesOnly: false,
        generatePreview: false
      }, signal);
      const descriptors = Array.isArray(propertyResult.result) ? propertyResult.result as PropertyDescriptor[] : [];
      const property = (name: string) => descriptors.find(item => item.name === name)?.value;
      const state = property('state')?.value;
      if (state === 'invalid') throw new BrowserObservationError('invalid-selector');
      if (state === 'missing') throw new BrowserObservationError('target-not-found');
      if (state === 'ambiguous') throw new BrowserObservationError('target-ambiguous');
      if (state === 'limit') throw new BrowserObservationError('observation-limit');
      if (state === 'shadow-root-unavailable') throw new BrowserObservationError('shadow-root-unavailable');
      if (state !== 'ok') throw new BrowserObservationError('cdp-failure');

      for (let index = 0; index < selectors.hosts.length; index++) {
        for (const [name, subtype] of [[`host${index}`, 'node'], [`root${index}`, 'node']] as const) {
          const objectId = property(name)?.objectId;
          if (typeof objectId !== 'string' || property(name)?.subtype !== subtype) throw new BrowserObservationError('cdp-failure');
          objectIds.push(objectId);
        }
      }
      const targetObjectId = property('target')?.objectId;
      if (typeof targetObjectId !== 'string' || property('target')?.subtype !== 'node') throw new BrowserObservationError('cdp-failure');
      objectIds.push(targetObjectId);
      const summaryValue = { tag: property('tag')?.value, role: property('role')?.value,
        label: property('label')?.value, text: property('text')?.value };
      const element = parseShadowSummary(summaryValue);
      if (!element) throw new BrowserObservationError('cdp-failure');

      const handle = randomUUID();
      this.shadowHandles.set(handle, {
        hostObjectIds: objectIds.slice(0, selectors.hosts.length * 2).filter((_, index) => index % 2 === 0),
        rootObjectIds: objectIds.slice(0, selectors.hosts.length * 2).filter((_, index) => index % 2 === 1),
        targetObjectId,
        documentToken: this.documentToken,
        expiresAt: Date.now() + SHADOW_OBSERVATION_TTL_MS,
        selectors
      });
      return { handle, element };
    } catch (error) {
      for (const objectId of objectIds) await this.releaseObject(objectId);
      throw error;
    } finally {
      await this.releaseObject(wrapper.objectId);
    }
  }

  /** Consumes and revalidates a shadow observation without granting any DOM action. */
  async validateAndReadOpenShadowObservation(handle: string, currentDocumentToken: string,
    signal?: AbortSignal): Promise<BrowserShadowObservationRead> {
    this.assertOpen();
    const pending = this.shadowHandles.get(handle);
    if (!pending) throw new BrowserObservationError('observation-expired');
    this.shadowHandles.delete(handle);
    const objectIds = [...pending.hostObjectIds, ...pending.rootObjectIds, pending.targetObjectId];
    const release = async () => { for (const objectId of objectIds) await this.releaseObject(objectId); };
    if (pending.expiresAt <= Date.now()) {
      await release();
      throw new BrowserObservationError('observation-expired');
    }
    if (currentDocumentToken !== pending.documentToken || currentDocumentToken !== this.documentToken) {
      await release();
      return { status: 'stale', reason: 'document-changed' };
    }
    if (signal?.aborted) {
      await release();
      signal.throwIfAborted();
    }

    const parameters: string[] = [];
    const arguments_: Array<Record<string, unknown>> = [];
    for (let index = 0; index < pending.hostObjectIds.length; index++) {
      parameters.push(`host${index}`, `root${index}`);
      arguments_.push({ objectId: pending.hostObjectIds[index]! }, { objectId: pending.rootObjectIds[index]! });
    }
    parameters.push('selectorsJson');
    arguments_.push({ value: JSON.stringify(pending.selectors) });
    const hosts = pending.hostObjectIds.map((_id, index) => `host${index}`);
    const roots = pending.rootObjectIds.map((_id, index) => `root${index}`);
    const declaration = `function(${parameters.join(', ')}) { /* echa:validate-open-shadow-path */ const selectors = JSON.parse(selectorsJson); const findUnique = ${SHADOW_UNIQUE_MATCH_FUNCTION}; const summarize = ${SHADOW_SUMMARY_FUNCTION}; const hosts = [${hosts.join(', ')}]; const roots = [${roots.join(', ')}]; let root = document; for (let index = 0; index < hosts.length; index++) { const host = hosts[index]; if (!host || !host.isConnected) return { status: 'stale', reason: 'detached' }; if (host.getRootNode() !== root) return { status: 'stale', reason: 'changed' }; const found = findUnique(root, selectors.hosts[index]); if (found.state !== 'ok' || found.node !== host) return { status: 'stale', reason: 'changed' }; const shadowRoot = host.shadowRoot; if (!(shadowRoot instanceof ShadowRoot) || shadowRoot !== roots[index]) return { status: 'stale', reason: 'changed' }; root = shadowRoot; } if (!this || !this.isConnected || this.getRootNode() !== root) return { status: 'stale', reason: 'detached' }; const found = findUnique(root, selectors.target); if (found.state !== 'ok' || found.node !== this) return { status: 'stale', reason: 'changed' }; return { status: 'current', element: summarize(this) }; }`;
    try {
      const response = await this.send('Runtime.callFunctionOn', {
        objectId: pending.targetObjectId,
        functionDeclaration: declaration,
        arguments: arguments_,
        returnByValue: true,
        awaitPromise: false,
        userGesture: false
      }, signal);
      const result = (response.result as RemoteObject | undefined)?.value as Record<string, unknown> | undefined;
      if (result?.status === 'current') {
        const element = parseShadowSummary(result.element);
        if (element) return { status: 'current', element };
        throw new BrowserObservationError('cdp-failure');
      }
      if (result?.status === 'stale' &&
          (result.reason === 'detached' || result.reason === 'changed' || result.reason === 'context-lost')) {
        return { status: 'stale', reason: result.reason };
      }
      throw new BrowserObservationError('cdp-failure');
    } catch (error) {
      if (error instanceof ObservationContextLostError) return { status: 'stale', reason: 'context-lost' };
      throw error;
    } finally {
      await release();
    }
  }

  /** Releases an unconsumed read-only shadow observation when its frame changes. */
  async discardOpenShadowObservation(handle: string): Promise<void> {
    const pending = this.shadowHandles.get(handle);
    if (!pending) return;
    this.shadowHandles.delete(handle);
    for (const objectId of [...pending.hostObjectIds, ...pending.rootObjectIds, pending.targetObjectId]) {
      await this.releaseObject(objectId);
    }
  }

  /** Consumes the handle before rechecking the same DOM node; callers must re-observe after stale. */
  async validateAndConsume(handle: string, currentDocumentToken: string, signal?: AbortSignal): Promise<BrowserObservationValidation> {
    this.assertOpen();
    const pending = this.handles.get(handle);
    if (!pending) throw new BrowserObservationError('observation-expired');
    this.handles.delete(handle);
    if (currentDocumentToken !== pending.documentToken || currentDocumentToken !== this.documentToken) {
      await this.releaseObject(pending.objectId);
      return { status: 'stale', reason: 'document-changed' };
    }
    if (signal?.aborted) {
      await this.releaseObject(pending.objectId);
      signal.throwIfAborted();
    }
    try {
      const response = await this.send('Runtime.callFunctionOn', {
        objectId: pending.objectId,
        functionDeclaration: `function(expectedJson) { /* echa:validate-observation */ const e = this; if (!e || !e.isConnected) return { status: 'stale', reason: 'detached' }; const raw = typeof e.innerText === 'string' ? e.innerText : (e.textContent || ''); const text = raw.replace(/\\s+/g, ' ').trim().slice(0, ${MAX_SUMMARY_TEXT}); const aria = e.getAttribute('aria-label') || ''; const title = e.getAttribute('title') || ''; const form = e instanceof HTMLFormElement ? { action: e.action || location.href, method: (e.method || 'get').toUpperCase(), enctype: e.enctype || 'application/x-www-form-urlencoded', target: e.target || '' } : null; const isField = e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement; const field = isField ? { name: e.name, type: e instanceof HTMLInputElement ? e.type : e.localName, disabled: e.matches(':disabled'), readOnly: 'readOnly' in e && e.readOnly === true } : null; const isSubmitter = e instanceof HTMLButtonElement || e instanceof HTMLInputElement; const submitter = isSubmitter && e.type === 'submit' ? { tag: e.localName, type: e.type, disabled: e.matches(':disabled'), hasFormAction: e.hasAttribute('formaction'), hasFormMethod: e.hasAttribute('formmethod'), hasFormEnctype: e.hasAttribute('formenctype'), hasFormTarget: e.hasAttribute('formtarget') } : null; const link = e instanceof HTMLAnchorElement ? { href: e.href, target: e.target || '', hasDownload: e.hasAttribute('download'), downloadName: e.getAttribute('download') || '' } : null; const current = { connected: e.isConnected === true, elementId: e.id || '', tag: e.localName || '', role: e.getAttribute('role') || '', label: (aria || title).slice(0, ${MAX_SUMMARY_TEXT}), text, disabled: e.matches(':disabled'), form, field, submitter, link }; return JSON.stringify(current) === expectedJson ? { status: 'current' } : { status: 'stale', reason: 'changed' }; }`,
        arguments: [{ value: JSON.stringify(pending.snapshot) }],
        returnByValue: true,
        awaitPromise: false,
        userGesture: false
      }, signal);
      const result = (response.result as RemoteObject | undefined)?.value as Record<string, unknown> | undefined;
      if (result?.status === 'current') return { status: 'current' };
      const reason = result?.reason;
      if (reason === 'detached' || reason === 'changed') return { status: 'stale', reason };
      throw new BrowserObservationError('cdp-failure');
    } catch (error) {
      if (error instanceof ObservationContextLostError) return { status: 'stale', reason: 'context-lost' };
      throw error;
    } finally {
      await this.releaseObject(pending.objectId);
    }
  }

  /**
   * Atomically rechecks and submits the exact three observed DOM objects. The
   * form action and field value are kept out of every result and error.
   */
  async submitReviewedForm(formHandle: string, fieldHandle: string, submitterHandle: string,
    currentDocumentToken: string, reviewed: ReviewedFormSubmission, signal?: AbortSignal): Promise<ReviewedFormDispatchResult> {
    const suppliedHandles = [formHandle, fieldHandle, submitterHandle];
    const pending = suppliedHandles.map(handle => this.handles.get(handle));
    for (const handle of new Set(suppliedHandles)) this.handles.delete(handle);
    const objects = [...new Set(pending.flatMap(item => item ? [item.objectId] : []))];
    const release = async () => { for (const objectId of objects) await this.releaseObject(objectId); };

    try {
      if (this.closed) return { status: 'stale', reason: 'context-lost' };
      signal?.throwIfAborted();
      if (new Set(suppliedHandles).size !== 3) return { status: 'policy-blocked', reason: 'invalid-handles' };
      if (pending.some(item => !item)) return { status: 'stale', reason: 'changed' };
      const [form, field, submitter] = pending as [PendingObservation, PendingObservation, PendingObservation];
      if ([form, field, submitter].some(item => item.documentToken !== currentDocumentToken || item.documentToken !== this.documentToken)) {
        return { status: 'stale', reason: 'document-changed' };
      }
      if (!isReviewedSubmission(reviewed)) return { status: 'policy-blocked', reason: 'review-mismatch' };
      if (form.snapshot.form === null || form.snapshot.tag !== 'form') return { status: 'policy-blocked', reason: 'form-policy' };
      if (field.snapshot.field === null || !['input', 'textarea', 'select'].includes(field.snapshot.tag)) {
        return { status: 'policy-blocked', reason: 'field-policy' };
      }
      if (submitter.snapshot.submitter === null || !['button', 'input'].includes(submitter.snapshot.tag)) {
        return { status: 'policy-blocked', reason: 'submitter-policy' };
      }
      if (form.snapshot.elementId !== reviewed.formId || submitter.snapshot.elementId !== reviewed.submitterId) {
        return { status: 'policy-blocked', reason: 'review-mismatch' };
      }
      const formState = form.snapshot.form;
      if (formState.action !== reviewed.actionUrl) return { status: 'policy-blocked', reason: 'review-mismatch' };
      if (formState.method !== 'POST' || formState.enctype !== 'application/x-www-form-urlencoded' ||
          (formState.target !== '' && formState.target !== '_self')) return { status: 'policy-blocked', reason: 'form-policy' };
      const fieldState = field.snapshot.field;
      if (fieldState.name !== reviewed.fieldName || fieldState.disabled || fieldState.readOnly ||
          (field.snapshot.tag === 'input' && ['password', 'file', 'submit', 'button', 'reset', 'image', 'hidden', 'checkbox', 'radio'].includes(fieldState.type))) {
        return { status: 'policy-blocked', reason: 'field-policy' };
      }
      const submitterState = submitter.snapshot.submitter;
      if (submitterState.type !== 'submit' || submitterState.disabled || submitterState.hasFormAction ||
          submitterState.hasFormMethod || submitterState.hasFormEnctype || submitterState.hasFormTarget) {
        return { status: 'policy-blocked', reason: 'submitter-policy' };
      }
      if (containsReviewedValue([form, field, submitter], reviewed.fieldValue)) {
        return { status: 'policy-blocked', reason: 'review-mismatch' };
      }

      const policy = JSON.stringify({
        baseline: { form: form.snapshot.form, field: field.snapshot.field, submitter: submitter.snapshot.submitter },
        reviewed
      });
      const response = await this.client.send('Runtime.callFunctionOn', {
        objectId: form.objectId,
        functionDeclaration: REVIEWED_FORM_SUBMIT_FUNCTION,
        arguments: [
          { objectId: field.objectId },
          { objectId: submitter.objectId },
          { value: policy }
        ],
        returnByValue: true,
        awaitPromise: false,
        userGesture: false
      }, this.sessionId, { signal });
      return parseDispatchResult((response.result as RemoteObject | undefined)?.value);
    } catch {
      // Includes context destruction, navigation, disconnect and cancellation.
      // The three handles have already been consumed, so none can be replayed.
      signal?.throwIfAborted();
      return { status: 'stale', reason: 'context-lost' };
    } finally {
      await release();
    }
  }

  /**
   * Uploads one staged file into the same observed file input and submits the
   * exact reviewed multipart form once. The path is used only for the CDP call;
   * it is never returned, journaled, or included in page output.
   */
  async submitReviewedFileUpload(formHandle: string, inputHandle: string, submitterHandle: string,
    currentDocumentToken: string, reviewed: ReviewedFileUpload, stagedPath: string,
    signal?: AbortSignal, beforeSubmit?: () => void): Promise<ReviewedFileUploadResult> {
    const suppliedHandles = [formHandle, inputHandle, submitterHandle];
    const pending = suppliedHandles.map(handle => this.handles.get(handle));
    for (const handle of new Set(suppliedHandles)) this.handles.delete(handle);
    const objects = [...new Set(pending.flatMap(item => item ? [item.objectId] : []))];
    const release = async () => { for (const objectId of objects) await this.releaseObject(objectId); };
    let submitAttempted = false;

    try {
      if (this.closed) return { status: 'stale', reason: 'context-lost' };
      signal?.throwIfAborted();
      if (new Set(suppliedHandles).size !== 3) return { status: 'policy-blocked', reason: 'invalid-handles' };
      if (pending.some(item => !item)) return { status: 'stale', reason: 'changed' };
      const [form, input, submitter] = pending as [PendingObservation, PendingObservation, PendingObservation];
      if ([form, input, submitter].some(item => item.documentToken !== currentDocumentToken || item.documentToken !== this.documentToken)) {
        return { status: 'stale', reason: 'document-changed' };
      }
      if (!isReviewedFileUpload(reviewed) || typeof stagedPath !== 'string' || !isAbsolute(stagedPath) ||
          stagedPath.length > 32_767 || /[\u0000-\u001f\u007f]/u.test(stagedPath)) {
        return { status: 'policy-blocked', reason: 'review-mismatch' };
      }
      if (form.snapshot.form === null || form.snapshot.tag !== 'form') {
        return { status: 'policy-blocked', reason: 'form-policy' };
      }
      if (input.snapshot.tag !== 'input' || input.snapshot.field === null ||
          input.snapshot.field.type !== 'file' || input.snapshot.field.disabled) {
        return { status: 'policy-blocked', reason: 'field-policy' };
      }
      if (submitter.snapshot.submitter === null || !['button', 'input'].includes(submitter.snapshot.tag)) {
        return { status: 'policy-blocked', reason: 'submitter-policy' };
      }
      if (form.snapshot.elementId !== reviewed.formId || input.snapshot.elementId !== reviewed.inputId ||
          submitter.snapshot.elementId !== reviewed.submitterId) {
        return { status: 'policy-blocked', reason: 'review-mismatch' };
      }
      const formState = form.snapshot.form;
      if (formState.action !== reviewed.actionUrl) return { status: 'policy-blocked', reason: 'review-mismatch' };
      if (formState.method !== 'POST' || formState.enctype !== 'multipart/form-data' ||
          (formState.target !== '' && formState.target !== '_self')) {
        return { status: 'policy-blocked', reason: 'form-policy' };
      }
      const inputState = input.snapshot.field;
      if (inputState.type !== 'file' || inputState.disabled || inputState.name.length === 0) {
        return { status: 'policy-blocked', reason: 'field-policy' };
      }
      const submitterState = submitter.snapshot.submitter;
      if (submitterState.type !== 'submit' || submitterState.disabled || submitterState.hasFormAction ||
          submitterState.hasFormMethod || submitterState.hasFormEnctype || submitterState.hasFormTarget) {
        return { status: 'policy-blocked', reason: 'submitter-policy' };
      }

      const destination = new URL(reviewed.actionUrl);
      if (!['http:', 'https:'].includes(destination.protocol) ||
          !['127.0.0.1', 'localhost', '[::1]'].includes(destination.hostname) ||
          destination.username || destination.password || destination.hash) {
        return { status: 'policy-blocked', reason: 'review-mismatch' };
      }
      const policy = JSON.stringify({
        baseline: { form: form.snapshot.form, field: inputState, submitter: submitterState },
        reviewed
      });

      const preflight = await this.send('Runtime.callFunctionOn', {
        objectId: form.objectId,
        functionDeclaration: REVIEWED_FILE_UPLOAD_PREFLIGHT_FUNCTION,
        arguments: [{ objectId: input.objectId }, { objectId: submitter.objectId }, { value: policy }],
        returnByValue: true,
        awaitPromise: false,
        userGesture: false
      }, signal);
      const preflightResult = parseFileUploadPreflight((preflight.result as RemoteObject | undefined)?.value);
      if (preflightResult.status !== 'ready') return preflightResult;

      signal?.throwIfAborted();
      // Use the exact isolated-world object already reviewed above. Looking the
      // node up again in the page DOM creates an unnecessary identity gap.
      await this.send('DOM.setFileInputFiles', { files: [stagedPath], objectId: input.objectId }, signal);
      signal?.throwIfAborted();

      if (this.client.supportsCommand && !this.client.supportsCommand('DOM.getFileInfo')) {
        return { status: 'policy-blocked', reason: 'field-policy' };
      }
      const selectedFileResponse = await this.send('Runtime.callFunctionOn', {
        objectId: input.objectId,
        functionDeclaration: 'function() { /* echa:resolve-reviewed-file-object */ return this instanceof HTMLInputElement && this.type === "file" && this.files?.length === 1 ? this.files[0] : null; }',
        returnByValue: false,
        awaitPromise: false,
        objectGroup: this.objectGroup,
        userGesture: false
      }, signal);
      const selectedFile = (selectedFileResponse.result as RemoteObject | undefined)?.objectId;
      if (typeof selectedFile !== 'string' || selectedFile.length === 0) {
        return { status: 'policy-blocked', reason: 'field-policy' };
      }
      objects.push(selectedFile);
      const fileInfo = await this.send('DOM.getFileInfo', { objectId: selectedFile }, signal);
      if (typeof fileInfo.path !== 'string' || !isAbsolute(fileInfo.path) || !sameLocalPath(fileInfo.path, stagedPath)) {
        return { status: 'policy-blocked', reason: 'field-policy' };
      }
      signal?.throwIfAborted();
      beforeSubmit?.();

      submitAttempted = true;
      try {
        const submitted = await this.send('Runtime.callFunctionOn', {
          objectId: form.objectId,
          functionDeclaration: REVIEWED_FILE_UPLOAD_SUBMIT_FUNCTION,
          arguments: [{ objectId: input.objectId }, { objectId: submitter.objectId }, { objectId: selectedFile }, { value: policy }],
          returnByValue: true,
          awaitPromise: false,
          userGesture: false
        }, signal);
        return parseReviewedFileUploadResult((submitted.result as RemoteObject | undefined)?.value);
      } catch {
        signal?.throwIfAborted();
        return { status: 'uncertain' };
      }
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof ObservationContextLostError) {
        return submitAttempted ? { status: 'uncertain' } : { status: 'stale', reason: 'context-lost' };
      }
      return { status: 'policy-blocked', reason: 'field-policy' };
    } finally {
      await release();
    }
  }

  /** Consumes one observed anchor and navigates only to its exact reviewed href. */
  async navigateReviewedLink(handle: string, currentDocumentToken: string, reviewed: ReviewedLinkNavigation,
    signal?: AbortSignal): Promise<ReviewedLinkNavigationResult> {
    const pending = this.handles.get(handle);
    if (pending) this.handles.delete(handle);
    if (this.closed) {
      if (pending) await this.releaseObject(pending.objectId);
      return { status: 'stale', reason: 'context-lost' };
    }
    if (!pending) return { status: 'policy-blocked', reason: 'invalid-handle' };

    try {
      signal?.throwIfAborted();
      if (pending.documentToken !== currentDocumentToken || pending.documentToken !== this.documentToken) {
        return { status: 'stale', reason: 'document-changed' };
      }
      if (pending.snapshot.tag !== 'a' || pending.snapshot.link === null) {
        return { status: 'policy-blocked', reason: 'link-policy' };
      }
      if (!isReviewedLinkNavigation(reviewed) || reviewed.anchorId !== pending.snapshot.elementId) {
        return { status: 'policy-blocked', reason: 'review-mismatch' };
      }
      const baseline = pending.snapshot.link;
      if (baseline.href !== reviewed.destinationUrl) return { status: 'policy-blocked', reason: 'review-mismatch' };
      if (!isEligibleReviewedLink(baseline)) return { status: 'policy-blocked', reason: 'link-policy' };

      signal?.throwIfAborted();
      try {
        const response = await this.client.send('Runtime.callFunctionOn', {
          objectId: pending.objectId,
          functionDeclaration: REVIEWED_LINK_NAVIGATION_FUNCTION,
          arguments: [{ value: JSON.stringify({
            baseline,
            reviewed
          }) }],
          returnByValue: true,
          awaitPromise: false,
          userGesture: false
        }, this.sessionId, { signal });
        return parseLinkNavigationResult((response.result as RemoteObject | undefined)?.value);
      } catch {
        // Once the isolated call begins, navigation may have started even if its
        // response is lost. Never retry a possibly dispatched location change.
        return { status: 'uncertain' };
      }
    } finally {
      await this.releaseObject(pending.objectId);
    }
  }

  /** Consumes one observed anchor and starts a download only from its exact reviewed same-origin URL. */
  async downloadReviewedLink(handle: string, currentDocumentToken: string, reviewed: ReviewedLinkDownload,
    signal?: AbortSignal): Promise<ReviewedLinkNavigationResult> {
    const pending = this.handles.get(handle);
    if (pending) this.handles.delete(handle);
    if (this.closed) {
      if (pending) await this.releaseObject(pending.objectId);
      return { status: 'stale', reason: 'context-lost' };
    }
    if (!pending) return { status: 'policy-blocked', reason: 'invalid-handle' };
    try {
      signal?.throwIfAborted();
      if (pending.documentToken !== currentDocumentToken || pending.documentToken !== this.documentToken) {
        return { status: 'stale', reason: 'document-changed' };
      }
      if (pending.snapshot.tag !== 'a' || pending.snapshot.link === null) {
        return { status: 'policy-blocked', reason: 'link-policy' };
      }
      if (!isReviewedLinkDownload(reviewed) || reviewed.anchorId !== pending.snapshot.elementId ||
          pending.snapshot.link.href !== reviewed.destinationUrl ||
          (pending.snapshot.link.hasDownload && pending.snapshot.link.downloadName !== '' &&
            pending.snapshot.link.downloadName !== reviewed.fileName) ||
          !isEligibleReviewedDownloadLink(pending.snapshot.link)) {
        return { status: 'policy-blocked', reason: 'review-mismatch' };
      }
      try {
        const response = await this.client.send('Runtime.callFunctionOn', {
          objectId: pending.objectId,
          functionDeclaration: REVIEWED_LINK_DOWNLOAD_FUNCTION,
          arguments: [{ value: JSON.stringify({ baseline: pending.snapshot.link, reviewed }) }],
          returnByValue: true,
          awaitPromise: false,
          userGesture: false
        }, this.sessionId, { signal });
        return parseLinkNavigationResult((response.result as RemoteObject | undefined)?.value);
      } catch {
        signal?.throwIfAborted();
        return { status: 'uncertain' };
      }
    } finally { await this.releaseObject(pending.objectId); }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.handles.clear();
    this.shadowHandles.clear();
    try {
      await this.client.send('Runtime.releaseObjectGroup', { objectGroup: this.objectGroup }, this.sessionId, { timeoutMs: 1000 });
    } catch { /* The page or CDP session may already have closed. */ }
  }

  private async send(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
    try { return await this.client.send(method, params, this.sessionId, { signal }); }
    catch (error) {
      signal?.throwIfAborted();
      if (method === 'Runtime.callFunctionOn' && error instanceof Error &&
          /execution context (?:was )?destroyed|cannot find context with specified id|cannot find object with given id/iu.test(error.message)) {
        throw new ObservationContextLostError();
      }
      throw new BrowserObservationError('cdp-failure');
    }
  }

  private async releaseObject(objectId: string): Promise<void> {
    try { await this.client.send('Runtime.releaseObject', { objectId }, this.sessionId, { timeoutMs: 1000 }); }
    catch { /* Object groups are also released when the observer closes. */ }
  }

  private assertOpen(): void {
    if (this.closed) throw new BrowserObservationError('observation-expired');
  }
}

function parseSnapshot(value: unknown): ElementSnapshot | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  if (item.connected !== true || typeof item.elementId !== 'string' || typeof item.tag !== 'string' || typeof item.role !== 'string' ||
      typeof item.label !== 'string' || typeof item.text !== 'string' || typeof item.disabled !== 'boolean') return undefined;
  const form = parseFormSnapshot(item.form);
  const field = parseFieldSnapshot(item.field);
  const submitter = parseSubmitterSnapshot(item.submitter);
  const link = parseLinkSnapshot(item.link);
  if (form === undefined || field === undefined || submitter === undefined || link === undefined) return undefined;
  return {
    connected: true,
    elementId: item.elementId.slice(0, 65),
    tag: item.tag.slice(0, 40), role: item.role.slice(0, 80),
    label: item.label.slice(0, MAX_SUMMARY_TEXT), text: item.text.slice(0, MAX_SUMMARY_TEXT), disabled: item.disabled,
    form, field, submitter, link
  };
}

function parseFormSnapshot(value: unknown): FormSnapshot | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.action !== 'string' || typeof item.method !== 'string' || typeof item.enctype !== 'string' || typeof item.target !== 'string') return undefined;
  return { action: item.action.slice(0, 2049), method: item.method.slice(0, 16), enctype: item.enctype.slice(0, 128), target: item.target.slice(0, 256) };
}

function parseFieldSnapshot(value: unknown): FieldSnapshot | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.name !== 'string' || typeof item.type !== 'string' || typeof item.disabled !== 'boolean' || typeof item.readOnly !== 'boolean') return undefined;
  return { name: item.name.slice(0, 65), type: item.type.slice(0, 32), disabled: item.disabled, readOnly: item.readOnly };
}

function parseSubmitterSnapshot(value: unknown): SubmitterSnapshot | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.tag !== 'string' || typeof item.type !== 'string' || typeof item.disabled !== 'boolean' ||
      typeof item.hasFormAction !== 'boolean' || typeof item.hasFormMethod !== 'boolean' ||
      typeof item.hasFormEnctype !== 'boolean' || typeof item.hasFormTarget !== 'boolean') return undefined;
  return { tag: item.tag.slice(0, 40), type: item.type.slice(0, 32), disabled: item.disabled,
    hasFormAction: item.hasFormAction, hasFormMethod: item.hasFormMethod,
    hasFormEnctype: item.hasFormEnctype, hasFormTarget: item.hasFormTarget };
}

function parseLinkSnapshot(value: unknown): LinkSnapshot | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.href !== 'string' || item.href.length > 2048 || typeof item.target !== 'string' || item.target.length > 256 ||
      typeof item.hasDownload !== 'boolean' || (item.downloadName !== undefined && typeof item.downloadName !== 'string')) return undefined;
  return { href: item.href, target: item.target, hasDownload: item.hasDownload,
    downloadName: typeof item.downloadName === 'string' ? item.downloadName.slice(0, 128) : '' };
}

function publicSummary(snapshot: ElementSnapshot): BrowserElementSummary {
  return { tag: snapshot.tag, role: snapshot.role, label: snapshot.label, text: snapshot.text, disabled: snapshot.disabled };
}

function isReviewedSubmission(value: ReviewedFormSubmission): boolean {
  if (!value || typeof value !== 'object' ||
      typeof value.formId !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(value.formId) ||
      typeof value.submitterId !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(value.submitterId) ||
      typeof value.actionUrl !== 'string' || value.actionUrl.length === 0 || value.actionUrl.length > 2048 || /[\u0000-\u001f\u007f]/u.test(value.actionUrl) ||
      typeof value.fieldName !== 'string' || !/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/u.test(value.fieldName) ||
      typeof value.fieldValue !== 'string' || value.fieldValue.length > 2000) return false;
  try {
    const url = new URL(value.actionUrl);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.hash;
  } catch { return false; }
}

function isReviewedFileUpload(value: ReviewedFileUpload): boolean {
  if (!value || typeof value !== 'object' ||
      typeof value.formId !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(value.formId) ||
      typeof value.inputId !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(value.inputId) ||
      typeof value.fieldName !== 'string' || !/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/u.test(value.fieldName) ||
      typeof value.submitterId !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(value.submitterId) ||
      typeof value.actionUrl !== 'string' || value.actionUrl.length === 0 || value.actionUrl.length > 2048 ||
      /[\u0000-\u001f\u007f]/u.test(value.actionUrl) ||
      !browserUploadMetadataAllowed(value.fileName, value.mediaType, value.fileSize)) return false;
  try {
    const url = new URL(value.actionUrl);
    return ['http:', 'https:'].includes(url.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      !url.username && !url.password && !url.hash;
  } catch { return false; }
}

function isReviewedLinkNavigation(value: ReviewedLinkNavigation): boolean {
  if (!value || typeof value !== 'object' || typeof value.anchorId !== 'string' ||
      !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(value.anchorId) || typeof value.destinationUrl !== 'string' ||
      value.destinationUrl.length === 0 || value.destinationUrl.length > 2048 || value.destinationUrl.includes('#') ||
      /[\u0000-\u001f\u007f]/u.test(value.destinationUrl)) return false;
  try {
    const url = new URL(value.destinationUrl);
    return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      !url.username && !url.password && !url.hash;
  } catch { return false; }
}

function isEligibleReviewedLink(value: LinkSnapshot): boolean {
  if ((value.target !== '' && value.target !== '_self') || value.hasDownload) return false;
  try {
    const url = new URL(value.href);
    return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      !url.username && !url.password && !url.hash;
  } catch { return false; }
}

function isReviewedLinkDownload(value: ReviewedLinkDownload): boolean {
  if (!value || typeof value !== 'object' || !isReviewedLinkNavigation(value) ||
      !browserDownloadMetadataAllowed(value.fileName, extMediaType(value.fileName), 1)) return false;
  return true;
}

function extMediaType(fileName: string): BrowserDownloadMediaType {
  const extension = fileName.toLowerCase().split('.').at(-1);
  return extension === 'txt' ? 'text/plain' : extension === 'csv' ? 'text/csv' :
    extension === 'json' ? 'application/json' : 'application/pdf';
}

function isEligibleReviewedDownloadLink(value: LinkSnapshot): boolean {
  if (value.target !== '' && value.target !== '_self') return false;
  try {
    const url = new URL(value.href);
    return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      !url.username && !url.password && !url.hash;
  } catch { return false; }
}

function containsReviewedValue(observations: PendingObservation[], fieldValue: string): boolean {
  if (!fieldValue) return false;
  return observations.some(item => JSON.stringify(item.snapshot).includes(fieldValue));
}

function parseDispatchResult(value: unknown): ReviewedFormDispatchResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { status: 'stale', reason: 'context-lost' };
  const result = value as Record<string, unknown>;
  if (result.status === 'dispatched') return { status: 'dispatched' };
  if (result.status === 'stale' && ['detached', 'replaced', 'changed'].includes(String(result.reason))) {
    return { status: 'stale', reason: result.reason as 'detached' | 'replaced' | 'changed' };
  }
  if (result.status === 'policy-blocked' && ['invalid-handles', 'review-mismatch', 'form-policy', 'field-policy', 'submitter-policy'].includes(String(result.reason))) {
    return { status: 'policy-blocked', reason: result.reason as 'invalid-handles' | 'review-mismatch' | 'form-policy' | 'field-policy' | 'submitter-policy' };
  }
  return { status: 'stale', reason: 'context-lost' };
}

function parseReviewedFileUploadResult(value: unknown): ReviewedFileUploadResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { status: 'uncertain' };
  const result = value as Record<string, unknown>;
  if (result.status === 'dispatched') return { status: 'dispatched' };
  if (result.status === 'uncertain') return { status: 'uncertain' };
  if (result.status === 'stale' && ['detached', 'replaced', 'changed', 'document-changed', 'context-lost'].includes(String(result.reason))) {
    return { status: 'stale', reason: result.reason as 'detached' | 'replaced' | 'changed' | 'document-changed' | 'context-lost' };
  }
  if (result.status === 'policy-blocked' &&
      ['invalid-handles', 'review-mismatch', 'form-policy', 'field-policy', 'submitter-policy'].includes(String(result.reason))) {
    return { status: 'policy-blocked', reason: result.reason as
      'invalid-handles' | 'review-mismatch' | 'form-policy' | 'field-policy' | 'submitter-policy' };
  }
  return { status: 'uncertain' };
}

function parseFileUploadPreflight(value: unknown): { status: 'ready' } | Exclude<ReviewedFileUploadResult, { status: 'dispatched' | 'uncertain' }> {
  if (value && typeof value === 'object' && !Array.isArray(value) &&
      (value as Record<string, unknown>).status === 'ready') return { status: 'ready' };
  const result = parseReviewedFileUploadResult(value);
  if (result.status === 'stale' || result.status === 'policy-blocked') return result;
  return { status: 'stale', reason: 'context-lost' };
}

function parseLinkNavigationResult(value: unknown): ReviewedLinkNavigationResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { status: 'uncertain' };
  const result = value as Record<string, unknown>;
  if (result.status === 'dispatched') return { status: 'dispatched' };
  if (result.status === 'stale' && ['detached', 'replaced', 'changed', 'document-changed', 'context-lost'].includes(String(result.reason))) {
    return { status: 'stale', reason: result.reason as 'detached' | 'replaced' | 'changed' | 'document-changed' | 'context-lost' };
  }
  if (result.status === 'policy-blocked' && ['invalid-handle', 'review-mismatch', 'link-policy'].includes(String(result.reason))) {
    return { status: 'policy-blocked', reason: result.reason as 'invalid-handle' | 'review-mismatch' | 'link-policy' };
  }
  return { status: 'uncertain' };
}
