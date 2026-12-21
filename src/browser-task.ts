import { existsSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createPage, evaluate, launchIsolatedBrowser, parseLocalBrowserUrl, type ApprovedBrowserRequest,
  type CdpJavaScriptDialogType, type IsolatedBrowser } from './cdp.js';
import { BrowserElementObserver, BrowserObservationError, type BrowserShadowElementSummary, type BrowserShadowObservation } from './browser-observation.js';
import { browserDownloadMetadataAllowed, MAX_BROWSER_DOWNLOAD_BYTES, readStagedBrowserDownload,
  type BrowserDownloadAction, type BrowserDownloadedFile } from './browser-download.js';
import { browserMultipartEnvelopeMatches, browserMultipartRequestMatches, browserUploadMetadataAllowed, withStagedBrowserUpload,
  type BrowserUploadMediaType } from './browser-upload.js';
import type { Store } from './storage.js';

export type BrowserFormAction = {
  kind: 'submit-form'; formId: string; fieldName: string; value: string; submitButtonId: string; destinationUrl: string;
};
export type BrowserLinkAction = { kind: 'navigate-link'; anchorId: string; destinationUrl: string };
export type BrowserAction = BrowserFormAction | BrowserLinkAction | BrowserDownloadAction;
export type BrowserUploadReview = {
  formId: string; inputId: string; fieldName: string; submitButtonId: string; destinationUrl: string;
  fileName: string; mediaType: BrowserUploadMediaType; fileSize: number;
};
export type BrowserUploadAction = Omit<BrowserUploadReview, 'fileSize'> & { bytes: Uint8Array };

class BrowserActionOutcomeUnknown extends Error {
  readonly outcomeUnknown = true;

  constructor() {
    super('BROWSER_ACTION_OUTCOME_UNKNOWN');
    this.name = 'BrowserActionOutcomeUnknown';
  }
}

const MAX_PAGE_TEXT_BYTES = 8_000;
const MAX_BROWSER_SCREENSHOT_BYTES = 2_000_000;
const MAX_BROWSER_SCREENSHOT_BASE64_CHARACTERS = Math.ceil(MAX_BROWSER_SCREENSHOT_BYTES / 3) * 4;
const MAX_BROWSER_SCREENSHOT_WIDTH = 1280;
const MAX_BROWSER_SCREENSHOT_HEIGHT = 800;
const MAX_BROWSER_DOWNLOAD_CHUNK_BYTES = 16 * 1024;
const MAX_ACCESSIBILITY_DEPTH = 4;
const MAX_ACCESSIBILITY_SOURCE_NODES = 2_048;
const MAX_ACCESSIBILITY_NODES = 120;
const MAX_ACCESSIBILITY_FIELD_CODEPOINTS = 180;
const MAX_ACCESSIBILITY_JSON_BYTES = 12_000;
const MAX_CHILD_FRAME_DEPTH = 4;
const MAX_CHILD_FRAME_COUNT = 24;
const MAX_CHILD_FRAME_TREE_NODES = 128;
const CHILD_FRAME_HANDLE_TTL_MS = 60_000;
const ACCESSIBILITY_VALUE_CONTROL_ROLES = new Set([
  'textbox', 'searchbox', 'combobox', 'spinbutton', 'slider', 'checkbox', 'radio', 'switch', 'button', 'togglebutton', 'listbox', 'option'
]);
const PAGE_SNAPSHOT_EXPRESSION = `(() => ({
  url: location.href,
  readyState: document.readyState,
  title: document.title,
  text: document.body ? document.body.innerText.slice(0, 12000) : ''
}))()`;

export function discoverBrowserExecutable(configured = process.env.ECHA_BROWSER_PATH): string | undefined {
  const candidates = configured ? [configured] : process.platform === 'win32' ? [
    process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)']!, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
  ].filter((value): value is string => Boolean(value)) : [
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ];
  for (const candidate of candidates) {
    try {
      const absolute = resolve(candidate);
      if (statSync(absolute).isFile()) return absolute;
    } catch { /* Continue through fixed, well-known browser installation paths. */ }
  }
  return undefined;
}

function boundedUtf8(value: string, maxBytes: number): string {
  let result = '';
  let bytes = 0;
  for (const character of value) {
    const length = Buffer.byteLength(character, 'utf8');
    if (bytes + length > maxBytes) break;
    result += character;
    bytes += length;
  }
  return result;
}

function safePageText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const normalized = value.replace(/\r\n?/gu, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '').trim();
  return boundedUtf8(normalized, MAX_PAGE_TEXT_BYTES);
}

function hasExpectedOrigin(value: unknown, expected: string): boolean {
  if (typeof value !== 'string') return false;
  try { return new URL(value).origin === expected; } catch { return false; }
}

function responseHeaderValues(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length > 128) return [];
  return value.flatMap(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
    const entry = raw as Record<string, unknown>;
    return typeof entry.name === 'string' && entry.name.toLowerCase() === name && typeof entry.value === 'string'
      ? [entry.value] : [];
  });
}

function browserDownloadResponseHeaders(value: unknown, review: BrowserDownloadAction): boolean {
  const types = responseHeaderValues(value, 'content-type');
  const lengths = responseHeaderValues(value, 'content-length');
  const encodings = responseHeaderValues(value, 'content-encoding');
  const dispositions = responseHeaderValues(value, 'content-disposition');
  if (types.length !== 1 || lengths.length > 1 || encodings.length > 1 || dispositions.length > 1) return false;
  const type = types[0]!.split(';', 1)[0]!.trim().toLowerCase();
  if (type !== review.mediaType || (encodings.length === 1 && encodings[0]!.trim().toLowerCase() !== 'identity')) return false;
  if (lengths.length === 1) {
    const value = lengths[0]!.trim();
    if (!/^(?:0|[1-9][0-9]{0,8})$/u.test(value) || Number(value) < 1 || Number(value) > review.maxBytes) return false;
  }
  if (dispositions.length === 1) {
    const disposition = dispositions[0]!;
    if (/filename\*/iu.test(disposition)) return false;
    const filename = /(?:^|;)\s*filename\s*=\s*(?:"([^"]*)"|([^;\s]*))/iu.exec(disposition);
    if (/filename\s*=/iu.test(disposition) && !filename) return false;
    if (filename && (filename[1] ?? filename[2]) !== review.fileName) return false;
  }
  return true;
}

function browserDownloadDeclaredLength(value: unknown): number | undefined {
  const lengths = responseHeaderValues(value, 'content-length');
  return lengths.length === 1 ? Number(lengths[0]!.trim()) : undefined;
}

function browserDownloadBytesValid(file: BrowserDownloadedFile, maxBytes: number): boolean {
  if (!browserDownloadMetadataAllowed(file.fileName, file.mediaType, file.bytes.byteLength) || file.bytes.byteLength > maxBytes) return false;
  if (file.mediaType === 'application/pdf') return file.bytes.subarray(0, 5).equals(Buffer.from('%PDF-', 'ascii'));
  let content: string;
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes); } catch { return false; }
  if (file.mediaType === 'application/json') {
    try { JSON.parse(content); } catch { return false; }
  }
  return true;
}

export type BrowserAccessibilityNode = { depth: number; role?: string; name?: string; description?: string };
export type BrowserAccessibilityTree = { nodes: BrowserAccessibilityNode[]; truncated: boolean };
export type BrowserChildFrameReference = { frameHandle: string; documentHandle: string; depth: number; ordinal: number };
export type BrowserChildFrameList = { frames: BrowserChildFrameReference[]; truncated: boolean };
export type BrowserChildFrameRead = BrowserChildFrameReference & { title: string; text: string };
export type BrowserScreenshot = { mediaType: 'image/png'; bytes: Uint8Array; width: number; height: number };

type CdpFrame = { id: string; loaderId: string; url: string; securityOrigin: string; parentId?: string };
type CdpFrameTree = { frame: CdpFrame; childFrames: CdpFrameTree[] };
type ChildFrameCandidate = CdpFrame & { depth: number; ordinal: number; ancestorIds: string[] };
type ChildFrameIdentity = ChildFrameCandidate & {
  frameHandle: string; documentHandle: string; root: CdpFrame; generation: number; expiresAt: number;
};
type ParsedChildFrameTree = { root: CdpFrame; frames: ChildFrameCandidate[]; truncated: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCdpFrame(raw: unknown, parentId?: string): CdpFrame {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > 256 ||
      /[\u0000-\u001f\u007f]/u.test(raw.id) || typeof raw.loaderId !== 'string' || raw.loaderId.length === 0 ||
      raw.loaderId.length > 256 || /[\u0000-\u001f\u007f]/u.test(raw.loaderId) || typeof raw.url !== 'string' ||
      raw.url.length === 0 || raw.url.length > 4096 || /[\u0000-\u001f\u007f]/u.test(raw.url) ||
      typeof raw.securityOrigin !== 'string' || raw.securityOrigin.length > 512 ||
      /[\u0000-\u001f\u007f]/u.test(raw.securityOrigin)) throw new Error('BROWSER_CHILD_FRAME_TREE_INVALID');
  if (parentId !== undefined && raw.parentId !== parentId) throw new Error('BROWSER_CHILD_FRAME_TREE_INVALID');
  if (parentId === undefined && raw.parentId !== undefined) throw new Error('BROWSER_CHILD_FRAME_TREE_INVALID');
  return { id: raw.id, loaderId: raw.loaderId, url: raw.url, securityOrigin: raw.securityOrigin,
    ...(parentId === undefined ? {} : { parentId }) };
}

function childFrameHasExpectedOrigin(frame: CdpFrame, expectedOrigin: string): boolean {
  try {
    const url = new URL(frame.url);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password &&
      url.origin === expectedOrigin && frame.securityOrigin === expectedOrigin;
  } catch { return false; }
}

function parseChildFrameTree(value: unknown, expectedOrigin: string): ParsedChildFrameTree {
  if (!isRecord(value) || !isRecord(value.frameTree)) throw new Error('BROWSER_CHILD_FRAME_TREE_INVALID');
  const rootTree = value.frameTree as unknown as Record<string, unknown>;
  const root = parseCdpFrame(rootTree.frame);
  if (!childFrameHasExpectedOrigin(root, expectedOrigin)) throw new Error('BROWSER_ORIGIN_BLOCKED');
  const frames: ChildFrameCandidate[] = [];
  let visited = 1;
  let ordinal = 0;
  let truncated = false;
  let exhausted = false;
  const visit = (tree: Record<string, unknown>, parent: CdpFrame, depth: number, ancestorIds: string[]) => {
    if (exhausted) return;
    const rawChildren = tree.childFrames === undefined ? [] : tree.childFrames;
    if (!Array.isArray(rawChildren)) throw new Error('BROWSER_CHILD_FRAME_TREE_INVALID');
    for (const rawChild of rawChildren) {
      if (visited >= MAX_CHILD_FRAME_TREE_NODES) { truncated = true; exhausted = true; return; }
      visited++;
      if (!isRecord(rawChild)) throw new Error('BROWSER_CHILD_FRAME_TREE_INVALID');
      const frame = parseCdpFrame(rawChild.frame, parent.id);
      const children = rawChild.childFrames === undefined ? [] : rawChild.childFrames;
      if (!Array.isArray(children)) throw new Error('BROWSER_CHILD_FRAME_TREE_INVALID');
      if (!childFrameHasExpectedOrigin(frame, expectedOrigin)) {
        truncated = true;
        continue;
      }
      if (depth > MAX_CHILD_FRAME_DEPTH || frames.length >= MAX_CHILD_FRAME_COUNT) {
        truncated = true;
        continue;
      }
      ordinal++;
      frames.push({ ...frame, depth, ordinal, ancestorIds: [...ancestorIds, frame.id] });
      visit(rawChild, frame, depth + 1, [...ancestorIds, frame.id]);
    }
  };
  visit(rootTree, root, 1, [root.id]);
  return { root, frames, truncated };
}

function sameCdpFrame(left: CdpFrame, right: CdpFrame): boolean {
  return left.id === right.id && left.loaderId === right.loaderId && left.url === right.url &&
    left.securityOrigin === right.securityOrigin && left.parentId === right.parentId;
}

function isOpaqueHandle(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

/** Decode only a canonical, bounded PNG returned by Page.captureScreenshot. */
export function decodeBrowserScreenshot(value: unknown): BrowserScreenshot {
  if (typeof value !== 'string' || value.length < 32 || value.length > MAX_BROWSER_SCREENSHOT_BASE64_CHARACTERS ||
      value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) {
    throw new Error('BROWSER_SCREENSHOT_INVALID');
  }
  const bytes = Buffer.from(value, 'base64');
  try {
    if (bytes.toString('base64') !== value || bytes.byteLength < 24 || bytes.byteLength > MAX_BROWSER_SCREENSHOT_BYTES ||
        !bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
        bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
      throw new Error('BROWSER_SCREENSHOT_INVALID');
    }
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (width < 1 || height < 1 || width > MAX_BROWSER_SCREENSHOT_WIDTH || height > MAX_BROWSER_SCREENSHOT_HEIGHT) {
      throw new Error('BROWSER_SCREENSHOT_DIMENSIONS_INVALID');
    }
    return { mediaType: 'image/png', bytes, width, height };
  } catch (error) {
    bytes.fill(0);
    if (error instanceof Error && /^BROWSER_SCREENSHOT_[A-Z_]+$/u.test(error.message)) throw error;
    throw new Error('BROWSER_SCREENSHOT_INVALID');
  }
}

function safeAccessibilityText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (!normalized) return undefined;
  return Array.from(normalized).slice(0, MAX_ACCESSIBILITY_FIELD_CODEPOINTS).join('');
}

function axValueText(value: unknown): unknown {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>).value : undefined;
}

/** Allowlist safe, bounded accessibility summaries; raw CDP identifiers and control values never leave this boundary. */
export function sanitizeAccessibilityTree(value: unknown): BrowserAccessibilityTree {
  if (typeof value !== 'object' || value === null || Array.isArray(value) ||
      !Array.isArray((value as Record<string, unknown>).nodes)) {
    throw new Error('BROWSER_ACCESSIBILITY_RESPONSE_INVALID');
  }
  const sourceNodes = (value as { nodes: unknown[] }).nodes;
  const boundedSource = sourceNodes.slice(0, MAX_ACCESSIBILITY_SOURCE_NODES);
  const depthById = new Map<string, number>();
  const valueControlSubtreeIds = new Set<string>();
  const nodes: BrowserAccessibilityNode[] = [];
  let truncated = sourceNodes.length > boundedSource.length;
  for (const raw of boundedSource) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const node = raw as Record<string, unknown>;
    const nodeId = typeof node.nodeId === 'string' ? node.nodeId : undefined;
    const parentId = typeof node.parentId === 'string' ? node.parentId : undefined;
    const parentDepth = parentId ? depthById.get(parentId) : undefined;
    const depth = Math.min(MAX_ACCESSIBILITY_DEPTH, parentDepth === undefined ? 0 : parentDepth + 1);
    if (nodeId) depthById.set(nodeId, depth);
    if (parentId && valueControlSubtreeIds.has(parentId)) {
      if (nodeId) valueControlSubtreeIds.add(nodeId);
      continue;
    }
    if (node.ignored === true) continue;

    const role = safeAccessibilityText(axValueText(node.role));
    const name = safeAccessibilityText(axValueText(node.name));
    const description = safeAccessibilityText(axValueText(node.description));
    if (!role && !name && !description) continue;
    if (nodeId && role && ACCESSIBILITY_VALUE_CONTROL_ROLES.has(role.toLowerCase())) valueControlSubtreeIds.add(nodeId);
    const summary: BrowserAccessibilityNode = {
      depth,
      ...(role ? { role } : {}),
      ...(name ? { name } : {}),
      ...(description ? { description } : {})
    };
    if (nodes.length >= MAX_ACCESSIBILITY_NODES ||
        Buffer.byteLength(JSON.stringify({ nodes: [...nodes, summary], truncated: true }), 'utf8') > MAX_ACCESSIBILITY_JSON_BYTES) {
      truncated = true;
      break;
    }
    nodes.push(summary);
  }
  return { nodes, truncated };
}

/** One task-scoped browser with a user-selected local origin and read-only CDP capabilities. */
export class LocalBrowserTask {
  private browser?: IsolatedBrowser;
  private page?: { targetId: string; sessionId: string; close: () => void };
  private observer?: BrowserElementObserver;
  private observerFrameId?: string;
  private observerDocumentToken?: string;
  private topDocumentGeneration = 0;
  private observerTopDocumentGeneration = 0;
  private readonly approvedOrigin: string;
  private readonly executablePath: string;
  private approvedRequest?: ApprovedBrowserRequest & { used: boolean; networkId?: string; allowReadOnlyRequests?: boolean;
    captureResponse?: boolean };
  private pendingDispatch?: () => void;
  private responseInterceptor?: (event: import('./cdp.js').CdpEvent) => boolean;
  private frameEventUnsubscribe?: () => void;
  private browserClosedUnsubscribe?: () => void;
  private browserProcessExitHandler?: (code: number | null, signal: NodeJS.Signals | null) => void;
  private browserProcessErrorHandler?: (error: Error) => void;
  private browserUnavailable = false;
  private browserClosing = false;
  private closingPromise?: Promise<void>;
  private javascriptDialogInterrupted = false;
  private frameTreeGeneration = 0;
  private readonly childFrameIdentities = new Map<string, ChildFrameIdentity>();
  private readonly childFrameWorlds = new Map<string, { contextId: number; frameId: string }>();

  constructor(executablePath: string, private readonly store: Store, private readonly projectId: string, private readonly taskId: string,
    private readonly startUrl: string, private readonly interruptTask?: (reason: Error) => void) {
    this.approvedOrigin = parseLocalBrowserUrl(startUrl).origin;
    this.executablePath = resolve(executablePath);
  }

  async open(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.access-enabled', 'granted');
    try {
      const url = parseLocalBrowserUrl(this.startUrl).href;
      const browser = await launchIsolatedBrowser(this.executablePath);
      this.browser = browser;
      this.browserProcessExitHandler = (code, signal) => {
        // Windows Edge can hand off to another process and exit successfully.
        // The authenticated CDP connection remains the lifecycle authority after handoff.
        if (process.platform !== 'win32' || code !== 0 || signal) this.handleBrowserUnavailable();
      };
      this.browserProcessErrorHandler = () => this.handleBrowserUnavailable();
      browser.process.on('exit', this.browserProcessExitHandler);
      browser.process.on('error', this.browserProcessErrorHandler);
      if (browser.process.signalCode !== null || (browser.process.exitCode !== null &&
          (process.platform !== 'win32' || browser.process.exitCode !== 0))) this.handleBrowserUnavailable();
      if (this.browserClosing || this.browserUnavailable || this.browser !== browser) throw new Error('BROWSER_CONNECTION_LOST');
      this.browserClosedUnsubscribe = browser.client.onClosed(reason => {
        if (reason !== 'local-close') this.handleBrowserUnavailable();
      });
      if (this.browserClosing || this.browserUnavailable || this.browser !== browser) throw new Error('BROWSER_CONNECTION_LOST');
      signal.throwIfAborted();
      await this.browser.client.send('Browser.setDownloadBehavior', { behavior: 'deny', eventsEnabled: true }, undefined, { signal });
      signal.throwIfAborted();
      this.page = await createPage(this.browser.client, url, signal, request => {
        const approved = this.approvedRequest;
        if (!approved || approved.used || request.method !== approved.method || request.url !== approved.url ||
            request.frameId !== approved.frameId || request.resourceType !== approved.resourceType ||
            request.readOnly !== (approved.method === 'GET')) return false;
        if (approved.method === 'POST' && approved.contentType === 'multipart/form-data') {
          const multipartMatches = browserMultipartRequestMatches(request.contentType, request.postData, request.postDataEntries,
            approved.expectedMultipart) || browserMultipartEnvelopeMatches(request.contentType, request.postDataEntries,
            approved.expectedMultipart);
          if (!multipartMatches) return false;
        } else if (approved.method === 'POST' && (request.postData !== approved.postData ||
            typeof request.contentType !== 'string' || request.contentType.split(';', 1)[0]?.trim().toLowerCase() !== approved.contentType)) return false;
        if (approved.method === 'GET' && (request.postData !== undefined || request.contentType !== undefined || typeof request.networkId !== 'string')) return false;
        const markDispatched = this.pendingDispatch;
        if (!markDispatched) return false;
        try { markDispatched(); } catch { return false; }
        approved.used = true;
        if (typeof request.networkId === 'string') approved.networkId = request.networkId;
        return approved.captureResponse ? 'capture-response' : true;
      }, request => {
        const approved = this.approvedRequest;
        if (!approved) return false;
        if (approved.allowReadOnlyRequests !== true) return true;
        const resourceType = typeof request.resourceType === 'string' ? request.resourceType : '';
        return resourceType === 'Document' || resourceType === 'WebSocket' || resourceType === 'EventSource';
      }, event => this.responseInterceptor?.(event) === true, (dialogType, outcome) => {
        this.javascriptDialogInterrupted = true;
        try {
          this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.javascript-dialog',
            outcome === 'dismissed' ? 'succeeded' : 'failed', { dialogType });
        } catch { /* Task deletion or shutdown cannot expose dialog data or prevent target cleanup. */ }
        try { this.interruptTask?.(new Error('BROWSER_JAVASCRIPT_DIALOG_DISMISSED')); }
        catch { /* Task interruption failure must still close the isolated browser below. */ }
        // Dismiss the modal first in createPage, then close the isolated browser so a tool
        // cannot continue against a page whose behavior depended on a dialog decision.
        void this.close().catch(() => {});
      }, () => this.handleBrowserUnavailable());
      if (this.javascriptDialogInterrupted) throw new Error('BROWSER_JAVASCRIPT_DIALOG_DISMISSED');
      this.frameEventUnsubscribe = this.browser.client.onEvent(event => {
        if (event.sessionId !== this.page?.sessionId) return;
        if (event.method === 'Page.frameAttached') {
          const frameId = event.params.frameId;
          this.invalidateChildFrames(typeof frameId === 'string' ? frameId : undefined);
        } else if (event.method === 'Page.frameNavigated') {
          const frame = event.params.frame;
          if (isRecord(frame) && typeof frame.id === 'string') {
            if (frame.parentId === undefined) this.topDocumentGeneration++;
            this.invalidateChildFrames(frame.id, frame.parentId === undefined);
          } else this.invalidateChildFrames(undefined, true);
        } else if (event.method === 'Page.frameDetached') {
          if (event.params.frameId === this.observerFrameId) this.topDocumentGeneration++;
          this.invalidateChildFrames(undefined, true);
        } else if (event.method === 'Page.navigatedWithinDocument') {
          if (event.params.frameId === this.observerFrameId) this.topDocumentGeneration++;
          this.invalidateChildFrames();
        } else if (event.method === 'Runtime.executionContextsCleared') {
          this.topDocumentGeneration++;
          this.invalidateChildFrames(undefined, true);
        } else if (event.method === 'Runtime.executionContextDestroyed') {
          const contextId = event.params.executionContextId;
          for (const [key, world] of this.childFrameWorlds) if (world.contextId === contextId) this.childFrameWorlds.delete(key);
          this.invalidateChildFrames();
        }
      });
      const frame = await this.mainFrame(signal);
      this.observer = await BrowserElementObserver.create(this.browser.client, this.page.sessionId, frame.id, frame.documentToken, signal);
      this.observerFrameId = frame.id;
      this.observerDocumentToken = frame.documentToken;
      this.observerTopDocumentGeneration = this.topDocumentGeneration;
      for (let attempt = 0; attempt < 100; attempt++) {
        signal.throwIfAborted();
        const state = await evaluate<{ url: string; readyState: string }>(this.browser.client, this.page.sessionId,
          '({ url: location.href, readyState: document.readyState })', signal);
        if (!hasExpectedOrigin(state.url, this.approvedOrigin)) {
          if (state.url === 'about:blank') { await delay(100, undefined, { signal }); continue; }
          throw new Error('BROWSER_ORIGIN_BLOCKED');
        }
        if (state.readyState === 'complete' || state.readyState === 'interactive') break;
        await delay(100, undefined, { signal });
      }
      signal.throwIfAborted();
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.page-opened', 'succeeded');
    } catch (error) {
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.page-opened', signal.aborted ? 'cancelled' : 'failed');
      if (this.javascriptDialogInterrupted) {
        await this.close().catch(() => {});
        throw new Error('BROWSER_JAVASCRIPT_DIALOG_DISMISSED');
      }
      throw error;
    }
  }

  async readPage(signal: AbortSignal): Promise<{ title: string; text: string }> {
    if (!this.browser || !this.page) throw new Error('BROWSER_PAGE_NOT_OPEN');
    signal.throwIfAborted();
    try {
      const snapshot = await evaluate<{ url?: unknown; title?: unknown; text?: unknown }>(this.browser.client, this.page.sessionId,
        PAGE_SNAPSHOT_EXPRESSION, signal);
      if (!hasExpectedOrigin(snapshot.url, this.approvedOrigin)) {
        throw new Error('BROWSER_ORIGIN_BLOCKED');
      }
      const result = {
        title: safePageText(snapshot.title).slice(0, 300),
        text: safePageText(snapshot.text)
      };
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.page-read', 'succeeded');
      return result;
    } catch (error) {
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.page-read', signal.aborted ? 'cancelled' : 'failed');
      throw error;
    }
  }

  supportsChildFrameObservation(): boolean {
    const client = this.browser?.client;
    if (!client || !client.supportsCommand('Page.getFrameTree') || !client.supportsCommand('Page.createIsolatedWorld') ||
        !client.supportsCommand('Runtime.evaluate') || typeof client.supportsEvent !== 'function') return false;
    return client.supportsEvent('Page.frameNavigated') && client.supportsEvent('Page.frameDetached') &&
      client.supportsEvent('Page.navigatedWithinDocument');
  }

  supportsOpenShadowObservation(): boolean {
    const client = this.browser?.client;
    return Boolean(this.observer && client && client.supportsCommand('Page.getFrameTree') &&
      client.supportsCommand('Page.createIsolatedWorld') &&
      client.supportsCommand('Runtime.evaluate') && client.supportsCommand('Runtime.getProperties') &&
      client.supportsCommand('Runtime.callFunctionOn'));
  }

  async observeOpenShadowPath(hostSelectors: readonly string[], targetSelector: string, signal: AbortSignal): Promise<BrowserShadowObservation> {
    if (!this.browser || !this.page || !this.observer) throw new Error('BROWSER_PAGE_NOT_OPEN');
    let outcome: 'succeeded' | 'failed' | 'cancelled' = 'failed';
    try {
      signal.throwIfAborted();
      if (!this.supportsOpenShadowObservation()) throw new Error('BROWSER_OPEN_SHADOW_UNAVAILABLE');
      await this.assertShadowDocument(signal);
      const observed = await this.observer.observeOpenShadowPath(hostSelectors, targetSelector, signal);
      try {
        await this.assertShadowDocument(signal);
      } catch (error) {
        await this.observer.discardOpenShadowObservation(observed.handle);
        throw error;
      }
      outcome = 'succeeded';
      return observed;
    } catch (error) {
      if (signal.aborted) { outcome = 'cancelled'; throw new Error('BROWSER_OPEN_SHADOW_CANCELLED'); }
      if (error instanceof BrowserObservationError) throw new Error(`BROWSER_${error.code.replaceAll('-', '_').toUpperCase()}`);
      if (error instanceof Error && /^BROWSER_[A-Z_]+$/u.test(error.message)) throw error;
      throw new Error('BROWSER_OPEN_SHADOW_READ_FAILED');
    } finally {
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.open-shadow-observation', outcome);
    }
  }

  async readOpenShadowObservation(handle: string, signal: AbortSignal): Promise<{
    status: 'current'; element: BrowserShadowElementSummary;
  } | { status: 'stale'; reason: 'detached' | 'changed' | 'document-changed' | 'context-lost' }> {
    if (!this.browser || !this.page || !this.observer) throw new Error('BROWSER_PAGE_NOT_OPEN');
    let outcome: 'succeeded' | 'failed' | 'cancelled' = 'failed';
    try {
      if (!this.supportsOpenShadowObservation()) throw new Error('BROWSER_OPEN_SHADOW_UNAVAILABLE');
      if (!isOpaqueHandle(handle)) throw new Error('BROWSER_OPEN_SHADOW_HANDLE_INVALID');
      try {
        await this.assertShadowDocument(signal);
      } catch (error) {
        await this.observer.discardOpenShadowObservation(handle);
        throw error;
      }
      const result = await this.observer.validateAndReadOpenShadowObservation(handle, this.observerDocumentToken!, signal);
      await this.assertShadowDocument(signal);
      outcome = result.status === 'current' ? 'succeeded' : 'failed';
      return result;
    } catch (error) {
      if (signal.aborted) { outcome = 'cancelled'; throw new Error('BROWSER_OPEN_SHADOW_CANCELLED'); }
      if (error instanceof BrowserObservationError) throw new Error(`BROWSER_${error.code.replaceAll('-', '_').toUpperCase()}`);
      if (error instanceof Error && /^BROWSER_[A-Z_]+$/u.test(error.message)) throw error;
      throw new Error('BROWSER_OPEN_SHADOW_READ_FAILED');
    } finally {
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.open-shadow-read', outcome);
    }
  }

  async listSameOriginChildFrames(signal: AbortSignal): Promise<BrowserChildFrameList> {
    if (!this.browser || !this.page) throw new Error('BROWSER_PAGE_NOT_OPEN');
    let outcome: 'succeeded' | 'failed' | 'cancelled' = 'failed';
    try {
      signal.throwIfAborted();
      if (!this.supportsChildFrameObservation()) throw new Error('BROWSER_CHILD_FRAME_UNAVAILABLE');
      const { tree, generation } = await this.readStableChildFrameTree(signal);
      const currentWorldKeys = new Set(tree.frames.map(frame => this.childFrameWorldKey(frame.id, frame.loaderId)));
      for (const key of this.childFrameWorlds.keys()) if (!currentWorldKeys.has(key)) this.childFrameWorlds.delete(key);
      const frames: BrowserChildFrameReference[] = tree.frames.map(frame => {
        const frameHandle = randomUUID();
        const documentHandle = randomUUID();
        this.childFrameIdentities.set(frameHandle, {
          ...frame, frameHandle, documentHandle, root: tree.root, generation,
          expiresAt: Date.now() + CHILD_FRAME_HANDLE_TTL_MS
        });
        return { frameHandle, documentHandle, depth: frame.depth, ordinal: frame.ordinal };
      });
      outcome = 'succeeded';
      return { frames, truncated: tree.truncated };
    } catch (error) {
      if (signal.aborted) { outcome = 'cancelled'; throw new Error('BROWSER_CHILD_FRAME_CANCELLED'); }
      if (error instanceof Error && /^BROWSER_[A-Z_]+$/u.test(error.message)) throw error;
      throw new Error('BROWSER_CHILD_FRAME_READ_FAILED');
    } finally {
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.child-frames-listed', outcome);
    }
  }

  async readSameOriginChildFrame(frameHandle: string, documentHandle: string, signal: AbortSignal): Promise<BrowserChildFrameRead> {
    if (!this.browser || !this.page) throw new Error('BROWSER_PAGE_NOT_OPEN');
    let outcome: 'succeeded' | 'failed' | 'cancelled' = 'failed';
    try {
      signal.throwIfAborted();
      if (!this.supportsChildFrameObservation()) throw new Error('BROWSER_CHILD_FRAME_UNAVAILABLE');
      if (!isOpaqueHandle(frameHandle) || !isOpaqueHandle(documentHandle)) throw new Error('BROWSER_CHILD_FRAME_HANDLE_INVALID');
      const identity = this.childFrameIdentities.get(frameHandle);
      this.childFrameIdentities.delete(frameHandle);
      if (!identity || identity.documentHandle !== documentHandle || identity.expiresAt < Date.now() ||
          identity.generation !== this.frameTreeGeneration) throw new Error('BROWSER_CHILD_FRAME_STALE');

      const before = await this.readCurrentChildFrameTree(signal);
      this.assertChildFrameGeneration(identity.generation);
      const frameBefore = before.frames.find(frame => frame.id === identity.id);
      if (!sameCdpFrame(before.root, identity.root) || !frameBefore || !sameCdpFrame(frameBefore, identity) ||
          frameBefore.ordinal !== identity.ordinal || frameBefore.depth !== identity.depth ||
          frameBefore.ancestorIds.join('\u0000') !== identity.ancestorIds.join('\u0000')) {
        throw new Error('BROWSER_CHILD_FRAME_STALE');
      }

      const worldKey = this.childFrameWorldKey(identity.id, identity.loaderId);
      let world = this.childFrameWorlds.get(worldKey);
      if (!world) {
        const created = await this.browser.client.send('Page.createIsolatedWorld', {
          frameId: identity.id, worldName: 'echa-child-frame-observer', grantUniveralAccess: false
        }, this.page.sessionId, { signal });
        this.assertChildFrameGeneration(identity.generation);
        if (!Number.isSafeInteger(created.executionContextId)) throw new Error('BROWSER_CHILD_FRAME_READ_FAILED');
        world = { contextId: created.executionContextId as number, frameId: identity.id };
        this.childFrameWorlds.set(worldKey, world);
      }

      const read = await this.browser.client.send('Runtime.evaluate', {
        expression: '(() => ({ url: location.href, origin: location.origin, title: document.title.slice(0, 300), text: document.body ? document.body.innerText.slice(0, 12000) : "" }))()',
        contextId: world.contextId, returnByValue: true, awaitPromise: false, userGesture: false
      }, this.page.sessionId, { signal });
      this.assertChildFrameGeneration(identity.generation);
      const raw = isRecord(read.result) && isRecord(read.result.value) ? read.result.value : undefined;
      if (read.exceptionDetails || !raw || typeof raw.url !== 'string' || raw.url !== identity.url ||
          raw.origin !== this.approvedOrigin || !hasExpectedOrigin(raw.url, this.approvedOrigin)) {
        throw new Error('BROWSER_CHILD_FRAME_STALE');
      }
      const after = await this.readCurrentChildFrameTree(signal);
      this.assertChildFrameGeneration(identity.generation);
      const frameAfter = after.frames.find(frame => frame.id === identity.id);
      if (!sameCdpFrame(after.root, identity.root) || !frameAfter || !sameCdpFrame(frameAfter, identity) ||
          frameAfter.ordinal !== identity.ordinal || frameAfter.depth !== identity.depth ||
          frameAfter.ancestorIds.join('\u0000') !== identity.ancestorIds.join('\u0000')) {
        throw new Error('BROWSER_CHILD_FRAME_STALE');
      }
      const result = {
        frameHandle: identity.frameHandle, documentHandle: identity.documentHandle,
        depth: identity.depth, ordinal: identity.ordinal,
        title: safePageText(raw.title).slice(0, 300), text: safePageText(raw.text)
      };
      outcome = 'succeeded';
      return result;
    } catch (error) {
      if (signal.aborted) { outcome = 'cancelled'; throw new Error('BROWSER_CHILD_FRAME_CANCELLED'); }
      if (error instanceof Error && /^BROWSER_[A-Z_]+$/u.test(error.message)) throw error;
      throw new Error('BROWSER_CHILD_FRAME_READ_FAILED');
    } finally {
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.child-frame-read', outcome);
    }
  }

  supportsAccessibilityTree(): boolean {
    return this.browser?.client.supportsCommand('Accessibility.getFullAXTree') === true;
  }

  supportsScreenshot(): boolean {
    const client = this.browser?.client;
    return client?.supportsCommand('Page.getLayoutMetrics') === true && client.supportsCommand('Page.captureScreenshot') === true;
  }

  /** Capture one bounded visible viewport into memory; callers must erase the returned bytes after local vision. */
  async captureViewportScreenshot(signal: AbortSignal): Promise<BrowserScreenshot> {
    if (!this.browser || !this.page) throw new Error('BROWSER_PAGE_NOT_OPEN');
    const client = this.browser.client;
    let screenshot: BrowserScreenshot | undefined;
    try {
      signal.throwIfAborted();
      if (!this.supportsScreenshot()) throw new Error('BROWSER_SCREENSHOT_UNAVAILABLE');
      const before = await this.mainFrame(signal);
      if (!hasExpectedOrigin(before.url, this.approvedOrigin)) throw new Error('BROWSER_ORIGIN_BLOCKED');
      const metrics = await client.send('Page.getLayoutMetrics', {}, this.page.sessionId, { signal });
      const viewport = metrics.cssVisualViewport as { clientWidth?: unknown; clientHeight?: unknown; pageX?: unknown; pageY?: unknown } | undefined;
      const pageX = typeof viewport?.pageX === 'number' && Number.isFinite(viewport.pageX) ? viewport.pageX : undefined;
      const pageY = typeof viewport?.pageY === 'number' && Number.isFinite(viewport.pageY) ? viewport.pageY : undefined;
      const clientWidth = typeof viewport?.clientWidth === 'number' ? viewport.clientWidth : 0;
      const clientHeight = typeof viewport?.clientHeight === 'number' ? viewport.clientHeight : 0;
      if (!Number.isFinite(clientWidth) || !Number.isFinite(clientHeight) || clientWidth <= 0 || clientHeight <= 0 ||
          pageX === undefined || pageY === undefined) throw new Error('BROWSER_VIEWPORT_UNAVAILABLE');
      const width = Math.min(clientWidth, MAX_BROWSER_SCREENSHOT_WIDTH);
      const height = Math.min(clientHeight, MAX_BROWSER_SCREENSHOT_HEIGHT);
      signal.throwIfAborted();
      const capture = await client.send('Page.captureScreenshot', {
        format: 'png', fromSurface: true, captureBeyondViewport: false,
        clip: { x: pageX, y: pageY, width, height, scale: 1 }
      }, this.page.sessionId, { signal, timeoutMs: 15_000 });
      const after = await this.mainFrame(signal);
      if (!hasExpectedOrigin(after.url, this.approvedOrigin)) throw new Error('BROWSER_ORIGIN_BLOCKED');
      if (before.documentToken !== after.documentToken) throw new Error('BROWSER_DOCUMENT_CHANGED');
      screenshot = decodeBrowserScreenshot(capture.data);
      signal.throwIfAborted();
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.screenshot-captured', 'succeeded');
      return screenshot;
    } catch (error) {
      screenshot?.bytes.fill(0);
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.screenshot-captured', signal.aborted ? 'cancelled' : 'failed');
      if (signal.aborted) throw new Error('BROWSER_SCREENSHOT_CANCELLED');
      if (error instanceof Error && /^BROWSER_[A-Z_]+$/u.test(error.message)) throw error;
      throw new Error('BROWSER_SCREENSHOT_FAILED');
    }
  }

  async readAccessibilityTree(signal: AbortSignal): Promise<BrowserAccessibilityTree> {
    if (!this.browser || !this.page) throw new Error('BROWSER_PAGE_NOT_OPEN');
    try {
      signal.throwIfAborted();
      if (!this.supportsAccessibilityTree()) throw new Error('BROWSER_ACCESSIBILITY_UNAVAILABLE');
      const before = await this.mainFrame(signal);
      if (!hasExpectedOrigin(before.url, this.approvedOrigin)) throw new Error('BROWSER_ORIGIN_BLOCKED');
      const rawTree = await this.browser.client.send('Accessibility.getFullAXTree',
        { frameId: before.id, depth: MAX_ACCESSIBILITY_DEPTH }, this.page.sessionId, { signal });
      const after = await this.mainFrame(signal);
      if (!hasExpectedOrigin(after.url, this.approvedOrigin)) throw new Error('BROWSER_ORIGIN_BLOCKED');
      if (before.documentToken !== after.documentToken) throw new Error('BROWSER_DOCUMENT_CHANGED');
      const result = sanitizeAccessibilityTree(rawTree);
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.accessibility-read', 'succeeded');
      return result;
    } catch (error) {
      this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.accessibility-read', signal.aborted ? 'cancelled' : 'failed');
      if (signal.aborted || (error instanceof Error && /^BROWSER_[A-Z_]+$/u.test(error.message))) throw error;
      throw new Error('BROWSER_ACCESSIBILITY_READ_FAILED');
    }
  }

  async navigateLink(action: BrowserLinkAction, signal: AbortSignal, markDispatched?: () => void): Promise<{ navigated: true }> {
    if (!this.browser || !this.page) throw new Error('BROWSER_PAGE_NOT_OPEN');
    signal.throwIfAborted();
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(action.anchorId)) throw new Error('BROWSER_LINK_POLICY_BLOCKED');
    let destination: URL;
    try { destination = parseLocalBrowserUrl(action.destinationUrl); }
    catch { throw new Error('BROWSER_LINK_DESTINATION_NOT_ALLOWED'); }
    if (destination.origin !== this.approvedOrigin || destination.hash) throw new Error('BROWSER_LINK_DESTINATION_NOT_ALLOWED');

    let dispatchMarked = false;
    let navigationMayHaveDispatched = false;
    const markOnce = () => {
      if (dispatchMarked) return;
      markDispatched?.();
      dispatchMarked = true;
    };
    try {
      const observer = this.observer;
      if (!observer) throw new Error('BROWSER_OBSERVER_UNAVAILABLE');
      const before = await this.mainFrame(signal);
      if (!hasExpectedOrigin(before.url, this.approvedOrigin)) throw new Error('BROWSER_ORIGIN_BLOCKED');

      let linkObservation: Awaited<ReturnType<BrowserElementObserver['observe']>>;
      try { linkObservation = await observer.observe(`#${action.anchorId}`, signal); }
      catch (error) {
        if (error instanceof BrowserObservationError) {
          throw new Error(error.code === 'target-ambiguous' ? 'BROWSER_LINK_TARGET_AMBIGUOUS' :
            error.code === 'target-not-found' ? 'BROWSER_LINK_TARGET_NOT_FOUND' : 'BROWSER_LINK_OBSERVATION_FAILED');
        }
        throw error;
      }
      if (linkObservation.element.tag !== 'a') throw new Error('BROWSER_LINK_TARGET_INVALID');

      this.approvedRequest = { url: destination.href, method: 'GET', frameId: before.id, resourceType: 'Document',
        used: false, allowReadOnlyRequests: false };
      this.pendingDispatch = markOnce;
      let resolveResponse!: (result: { response?: { status: number; url: string; frameId: string; loaderId: string; resourceType: string }; completed: boolean }) => void;
      const responsePromise = new Promise<{ response?: { status: number; url: string; frameId: string; loaderId: string; resourceType: string }; completed: boolean }>(resolve => {
        resolveResponse = resolve;
      });
      let responseInfo: { status: number; url: string; frameId: string; loaderId: string; resourceType: string } | undefined;
      let responseSettled = false;
      let downloadStarted = false;
      const resolveOnce = (completed: boolean) => {
        if (responseSettled) return;
        responseSettled = true;
        resolveResponse({ response: responseInfo, completed });
      };
      const unsubscribeResponse = this.browser.client.onEvent(event => {
        if (event.method === 'Browser.downloadWillBegin') {
          if (event.params.frameId === before.id) {
            downloadStarted = true;
            resolveOnce(false);
          }
          return;
        }
        const requestId = event.params.requestId;
        if (typeof requestId !== 'string' || requestId !== this.approvedRequest?.networkId) return;
        if (event.method === 'Network.responseReceived') {
          const response = event.params.response as { status?: unknown; url?: unknown } | undefined;
          const status = typeof response?.status === 'number' && Number.isFinite(response.status) ? response.status : 0;
          const url = typeof response?.url === 'string' ? response.url : '';
          const frameId = typeof event.params.frameId === 'string' ? event.params.frameId : '';
          const loaderId = typeof event.params.loaderId === 'string' ? event.params.loaderId : '';
          const resourceType = typeof event.params.type === 'string' ? event.params.type : '';
          responseInfo = { status, url, frameId, loaderId, resourceType };
          if (status >= 200 && status < 300 && url === destination.href && frameId === before.id &&
              loaderId.length > 0 && loaderId !== before.loaderId && resourceType === 'Document' && this.approvedRequest && !downloadStarted) {
            // Permit bounded same-origin page resources after the exact reviewed
            // main-frame response, while keeping further document navigations fenced.
            this.approvedRequest.allowReadOnlyRequests = true;
          }
        } else if (event.method === 'Network.requestWillBeSent' && event.params.redirectResponse) {
          const redirect = event.params.redirectResponse as { status?: unknown; url?: unknown };
          responseInfo = {
            status: typeof redirect.status === 'number' && Number.isFinite(redirect.status) ? redirect.status : 0,
            url: typeof redirect.url === 'string' ? redirect.url : '',
            frameId: before.id,
            loaderId: '',
            resourceType: 'Document'
          };
          resolveOnce(false);
        } else if (event.method === 'Network.loadingFinished') {
          resolveOnce(true);
        } else if (event.method === 'Network.loadingFailed') {
          resolveOnce(false);
        }
      });

      try {
        const dispatch = await observer.navigateReviewedLink(linkObservation.handle, before.documentToken,
          { anchorId: action.anchorId, destinationUrl: destination.href }, signal);
        if (dispatch.status === 'stale') throw new Error('BROWSER_LINK_ELEMENTS_STALE');
        if (dispatch.status === 'policy-blocked') throw new Error(dispatch.reason === 'review-mismatch'
          ? 'BROWSER_LINK_REVIEW_MISMATCH' : 'BROWSER_LINK_POLICY_BLOCKED');
        if (dispatch.status === 'uncertain') {
          navigationMayHaveDispatched = true;
          markOnce();
          throw new BrowserActionOutcomeUnknown();
        }
        // The isolated DOM call itself can navigate even if a CDP request event
        // is lost. Record that possibility before waiting for response evidence.
        navigationMayHaveDispatched = true;
        markOnce();
        for (let attempt = 0; attempt < 100 && !this.approvedRequest.used; attempt++) {
          signal.throwIfAborted();
          await delay(50, undefined, { signal });
        }
        if (!this.approvedRequest.used || !this.approvedRequest.networkId) throw new BrowserActionOutcomeUnknown();

        const response = await new Promise<{ response?: { status: number; url: string; frameId: string; loaderId: string; resourceType: string }; completed: boolean }>((resolve, reject) => {
          const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve({ response: responseInfo, completed: false }); }, 10_000);
          const abort = () => { clearTimeout(timer); reject(new Error('BROWSER_ACTION_CANCELLED')); };
          signal.addEventListener('abort', abort, { once: true });
          if (signal.aborted) { abort(); return; }
          responsePromise.then(result => {
            clearTimeout(timer);
            signal.removeEventListener('abort', abort);
            resolve(result);
          });
        });
        signal.throwIfAborted();
        if (!response.completed || !response.response || response.response.status < 200 || response.response.status >= 300 ||
            response.response.url !== destination.href || response.response.frameId !== before.id ||
            response.response.loaderId === '' || response.response.loaderId === before.loaderId ||
            response.response.resourceType !== 'Document') throw new BrowserActionOutcomeUnknown();

        let verifiedFrame: Awaited<ReturnType<LocalBrowserTask['mainFrame']>> | undefined;
        for (let attempt = 0; attempt < 100; attempt++) {
          signal.throwIfAborted();
          verifiedFrame = await this.mainFrame(signal);
          if (verifiedFrame.id !== before.id) throw new BrowserActionOutcomeUnknown();
          if (verifiedFrame.loaderId === response.response.loaderId && verifiedFrame.url === destination.href) {
            const state = await evaluate<{ url: string; readyState: string }>(this.browser.client, this.page.sessionId,
              '({ url: location.href, readyState: document.readyState })', signal);
            if (state.url === destination.href && (state.readyState === 'interactive' || state.readyState === 'complete')) break;
          } else if (verifiedFrame.url !== before.url && verifiedFrame.url !== 'about:blank') {
            throw new BrowserActionOutcomeUnknown();
          }
          await delay(50, undefined, { signal });
        }
        if (!verifiedFrame || verifiedFrame.id !== before.id || verifiedFrame.loaderId !== response.response.loaderId || verifiedFrame.url !== destination.href) {
          throw new BrowserActionOutcomeUnknown();
        }
        const verifiedState = await evaluate<{ url: string; readyState: string }>(this.browser.client, this.page.sessionId,
          '({ url: location.href, readyState: document.readyState })', signal);
        if (verifiedState.url !== destination.href || !['interactive', 'complete'].includes(verifiedState.readyState)) {
          throw new BrowserActionOutcomeUnknown();
        }
        await observer.close();
        this.observer = await BrowserElementObserver.create(this.browser.client, this.page.sessionId, verifiedFrame.id, verifiedFrame.documentToken, signal);
        this.pendingDispatch = undefined;
        return { navigated: true };
      } finally { unsubscribeResponse(); }
    } catch (error) {
      const outcomeUnknown = navigationMayHaveDispatched || this.approvedRequest?.used === true ||
        Boolean(error && typeof error === 'object' && 'outcomeUnknown' in error && error.outcomeUnknown === true);
      this.pendingDispatch = undefined;
      if (!outcomeUnknown) this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.link-navigated', signal.aborted ? 'cancelled' : 'failed');
      if (outcomeUnknown && !(error && typeof error === 'object' && 'outcomeUnknown' in error && error.outcomeUnknown === true)) {
        throw new BrowserActionOutcomeUnknown();
      }
      throw error;
    }
  }

  async downloadLink(action: BrowserDownloadAction, signal: AbortSignal, markDispatched?: () => void): Promise<BrowserDownloadedFile> {
    if (!this.browser || !this.page) throw new Error('BROWSER_PAGE_NOT_OPEN');
    signal.throwIfAborted();
    const cdp = this.browser.client;
    const requiredCommands = ['Fetch.continueRequest', 'Fetch.takeResponseBodyAsStream', 'Fetch.failRequest', 'IO.read', 'IO.close'];
    if (requiredCommands.some(command => !cdp.supportsCommand(command))) throw new Error('BROWSER_DOWNLOAD_CAPABILITY_UNAVAILABLE');
    if (!browserDownloadMetadataAllowed(action.fileName, action.mediaType, 1)) throw new Error('BROWSER_DOWNLOAD_NOT_ALLOWED');
    let destination: URL;
    try { destination = parseLocalBrowserUrl(action.destinationUrl); }
    catch { throw new Error('BROWSER_DOWNLOAD_DESTINATION_NOT_ALLOWED'); }
    if (destination.origin !== this.approvedOrigin || destination.hash) throw new Error('BROWSER_DOWNLOAD_DESTINATION_NOT_ALLOWED');
    const observer = this.observer;
    if (!observer) throw new Error('BROWSER_OBSERVER_UNAVAILABLE');
    const before = await this.mainFrame(signal);
    if (!hasExpectedOrigin(before.url, this.approvedOrigin)) throw new Error('BROWSER_ORIGIN_BLOCKED');

    let linkObservation: Awaited<ReturnType<BrowserElementObserver['observe']>>;
    try { linkObservation = await observer.observe(`#${action.anchorId}`, signal); }
    catch (error) {
      if (error instanceof BrowserObservationError) throw new Error(error.code === 'target-ambiguous'
        ? 'BROWSER_DOWNLOAD_TARGET_AMBIGUOUS' : error.code === 'target-not-found'
          ? 'BROWSER_DOWNLOAD_TARGET_NOT_FOUND' : 'BROWSER_DOWNLOAD_OBSERVATION_FAILED');
      throw error;
    }
    if (linkObservation.element.tag !== 'a') throw new Error('BROWSER_DOWNLOAD_TARGET_INVALID');

    let dispatchClaimed = false;
    let navigationMayHaveDispatched = false;
    let capturedFile: BrowserDownloadedFile | undefined;
    let stagedFile: BrowserDownloadedFile | undefined;
    const markOnce = () => {
      if (dispatchClaimed) return;
      markDispatched?.();
      dispatchClaimed = true;
    };
    let resolveResponse!: (value: { file?: BrowserDownloadedFile; error?: string }) => void;
    let responseSettled = false;
    const responsePromise = new Promise<{ file?: BrowserDownloadedFile; error?: string }>(resolve => { resolveResponse = resolve; });
    const resolveOnce = (value: { file?: BrowserDownloadedFile; error?: string }) => {
      if (responseSettled) return;
      responseSettled = true;
      resolveResponse(value);
    };
    this.approvedRequest = { url: destination.href, method: 'GET', frameId: before.id, resourceType: 'Document',
      used: false, captureResponse: true, allowReadOnlyRequests: false };
    this.pendingDispatch = markOnce;
    this.responseInterceptor = event => {
      if (event.method !== 'Fetch.requestPaused') return false;
      const params = event.params;
      const request = params.request as { url?: unknown; method?: unknown } | undefined;
      const approved = this.approvedRequest;
      const fetchRequestId = params.requestId;
      const matches = approved?.captureResponse === true && approved.used &&
        typeof fetchRequestId === 'string' && typeof params.networkId === 'string' && params.networkId === approved.networkId &&
        params.frameId === before.id && params.resourceType === 'Document' && request?.url === destination.href &&
        typeof request.method === 'string' && request.method.toUpperCase() === 'GET';
      if (!matches) return false;
      void this.captureBrowserDownloadResponse(fetchRequestId as string, params, action, signal)
        .then(file => resolveOnce({ file }), error => resolveOnce({ error: error instanceof Error ? error.message : 'BROWSER_DOWNLOAD_RESPONSE_INVALID' }));
      return true;
    };

    try {
      const dispatch = await observer.downloadReviewedLink(linkObservation.handle, before.documentToken, {
        anchorId: action.anchorId, destinationUrl: destination.href, fileName: action.fileName
      }, signal);
      if (dispatch.status === 'stale') throw new Error('BROWSER_DOWNLOAD_LINK_STALE');
      if (dispatch.status === 'policy-blocked') throw new Error(dispatch.reason === 'review-mismatch'
        ? 'BROWSER_DOWNLOAD_REVIEW_MISMATCH' : 'BROWSER_DOWNLOAD_POLICY_BLOCKED');
      if (dispatch.status === 'uncertain') {
        // Chromium can destroy the isolated execution context during the
        // navigation before Runtime.callFunctionOn returns. Never dispatch
        // again, but still accept independently correlated CDP request and
        // response evidence for this one reviewed transfer.
        navigationMayHaveDispatched = true;
        markOnce();
      }
      navigationMayHaveDispatched = true;
      markOnce();
      for (let attempt = 0; attempt < 100 && !this.approvedRequest.used; attempt++) {
        signal.throwIfAborted();
        await delay(50, undefined, { signal });
      }
      if (!this.approvedRequest.used || !this.approvedRequest.networkId) throw new BrowserActionOutcomeUnknown();
      const result = await new Promise<{ file?: BrowserDownloadedFile; error?: string }>((resolve, reject) => {
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve({ error: 'BROWSER_DOWNLOAD_RESPONSE_TIMEOUT' }); }, 30_000);
        const abort = () => { clearTimeout(timer); reject(new Error('BROWSER_DOWNLOAD_CANCELLED')); };
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) { abort(); return; }
        responsePromise.then(value => {
          clearTimeout(timer);
          signal.removeEventListener('abort', abort);
          resolve(value);
        });
      });
      if (!result.file) throw new BrowserActionOutcomeUnknown();
      capturedFile = result.file;
      signal.throwIfAborted();
      try { stagedFile = await readStagedBrowserDownload(capturedFile, signal); }
      finally { capturedFile.bytes.fill(0); capturedFile = undefined; }
      if (!stagedFile || !browserDownloadBytesValid(stagedFile, action.maxBytes)) {
        stagedFile.bytes.fill(0);
        stagedFile = undefined;
        throw new BrowserActionOutcomeUnknown();
      }
      signal.throwIfAborted();
      await this.close();
      signal.throwIfAborted();
      const acceptedFile = stagedFile;
      stagedFile = undefined;
      return acceptedFile;
    } catch (error) {
      capturedFile?.bytes.fill(0);
      stagedFile?.bytes.fill(0);
      const dispatched = dispatchClaimed || this.approvedRequest?.used === true || navigationMayHaveDispatched ||
        Boolean(error && typeof error === 'object' && 'outcomeUnknown' in error && error.outcomeUnknown === true);
      this.responseInterceptor = undefined;
      this.pendingDispatch = undefined;
      if (dispatched) {
        await this.close().catch(() => {});
        if (!(error && typeof error === 'object' && 'outcomeUnknown' in error && error.outcomeUnknown === true)) {
          throw new BrowserActionOutcomeUnknown();
        }
      } else {
        this.approvedRequest = undefined;
        this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.file-downloaded', signal.aborted ? 'cancelled' : 'failed');
      }
      throw error;
    } finally {
      this.responseInterceptor = undefined;
      this.pendingDispatch = undefined;
    }
  }

  private async captureBrowserDownloadResponse(fetchRequestId: string, params: Record<string, unknown>,
    review: BrowserDownloadAction, signal: AbortSignal): Promise<BrowserDownloadedFile> {
    const status = params.responseStatusCode;
    const request = params.request as { url?: unknown; method?: unknown } | undefined;
    if (typeof status !== 'number' || status !== 200 || params.responseErrorReason !== undefined ||
        request?.url !== review.destinationUrl || typeof request.method !== 'string' || request.method.toUpperCase() !== 'GET' ||
        !browserDownloadResponseHeaders(params.responseHeaders, review)) {
      await this.browser!.client.send('Fetch.failRequest', { requestId: fetchRequestId, errorReason: 'BlockedByClient' }, this.page!.sessionId).catch(() => {});
      throw new Error('BROWSER_DOWNLOAD_RESPONSE_INVALID');
    }
    const declaredLength = browserDownloadDeclaredLength(params.responseHeaders);
    const streamResponse = await this.browser!.client.send('Fetch.takeResponseBodyAsStream', { requestId: fetchRequestId },
      this.page!.sessionId, { signal });
    if (typeof streamResponse.stream !== 'string' || streamResponse.stream.length > 256) {
      await this.browser!.client.send('Fetch.failRequest', { requestId: fetchRequestId, errorReason: 'BlockedByClient' }, this.page!.sessionId).catch(() => {});
      throw new Error('BROWSER_DOWNLOAD_STREAM_INVALID');
    }
    const handle = streamResponse.stream;
    const chunks: Buffer[] = [];
    let received = 0;
    try {
      while (true) {
        signal.throwIfAborted();
        const response = await this.browser!.client.send('IO.read', {
          handle, size: Math.min(MAX_BROWSER_DOWNLOAD_CHUNK_BYTES, review.maxBytes - received + 1)
        }, this.page!.sessionId, { signal });
        if (typeof response.data !== 'string' || response.data.length > Math.ceil((MAX_BROWSER_DOWNLOAD_CHUNK_BYTES + 1) / 3) * 4 + 4) {
          throw new Error('BROWSER_DOWNLOAD_STREAM_INVALID');
        }
        let chunk: Buffer;
        if (response.base64Encoded === true) {
          if (response.data.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(response.data)) {
            throw new Error('BROWSER_DOWNLOAD_STREAM_INVALID');
          }
          chunk = Buffer.from(response.data, 'base64');
          if (chunk.toString('base64') !== response.data) { chunk.fill(0); throw new Error('BROWSER_DOWNLOAD_STREAM_INVALID'); }
        } else if (response.base64Encoded === false) {
          for (let index = 0; index < response.data.length; index++) {
            const code = response.data.charCodeAt(index);
            if (code >= 0xd800 && code <= 0xdbff) {
              const next = response.data.charCodeAt(index + 1);
              if (!(next >= 0xdc00 && next <= 0xdfff)) throw new Error('BROWSER_DOWNLOAD_STREAM_INVALID');
              index++;
            } else if (code >= 0xdc00 && code <= 0xdfff) throw new Error('BROWSER_DOWNLOAD_STREAM_INVALID');
          }
          chunk = Buffer.from(response.data, 'utf8');
        } else throw new Error('BROWSER_DOWNLOAD_STREAM_INVALID');
        received += chunk.byteLength;
        if (chunk.byteLength > MAX_BROWSER_DOWNLOAD_CHUNK_BYTES + 1 || received > review.maxBytes) {
          chunk.fill(0);
          throw new Error('BROWSER_DOWNLOAD_LIMIT_EXCEEDED');
        }
        if (chunk.byteLength) chunks.push(chunk);
        if (response.eof === true) break;
        if (response.eof !== false || chunk.byteLength === 0) throw new Error('BROWSER_DOWNLOAD_STREAM_INVALID');
      }
      if (received < 1) throw new Error('BROWSER_DOWNLOAD_EMPTY');
      if (declaredLength !== undefined && received !== declaredLength) throw new Error('BROWSER_DOWNLOAD_LENGTH_MISMATCH');
      const bytes = Buffer.concat(chunks, received);
      return { fileName: review.fileName, mediaType: review.mediaType, bytes };
    } catch (error) {
      throw error;
    } finally {
      for (const chunk of chunks) chunk.fill(0);
      await this.browser!.client.send('IO.close', { handle }, this.page!.sessionId, { timeoutMs: 1000 }).catch(() => {});
      await this.browser!.client.send('Fetch.failRequest', { requestId: fetchRequestId, errorReason: 'BlockedByClient' },
        this.page!.sessionId, { timeoutMs: 1000 }).catch(() => {});
    }
  }

  async submitForm(action: BrowserFormAction, signal: AbortSignal, markDispatched?: () => void): Promise<{ submitted: true }> {
    if (!this.browser || !this.page) throw new Error('BROWSER_PAGE_NOT_OPEN');
    signal.throwIfAborted();
    let destination: URL;
    try { destination = parseLocalBrowserUrl(action.destinationUrl); }
    catch { throw new Error('FORM_DESTINATION_NOT_ALLOWED'); }
    if (destination.origin !== this.approvedOrigin || destination.hash) throw new Error('FORM_DESTINATION_NOT_ALLOWED');
    const args = JSON.stringify(JSON.stringify(action));
    const inspectExpression = `(() => {
      const a = JSON.parse(${args});
      const form = document.getElementById(a.formId);
      if (!(form instanceof HTMLFormElement)) return { error: 'FORM_NOT_FOUND' };
      if ((form.method || '').toUpperCase() !== 'POST' || form.enctype !== 'application/x-www-form-urlencoded' ||
          (form.target && form.target !== '_self')) return { error: 'FORM_POLICY_BLOCKED' };
      if (Array.from(form.elements).some(element => element instanceof HTMLInputElement && element.type === 'file')) return { error: 'FORM_FILE_INPUT_BLOCKED' };
      const fields = Array.from(form.elements).filter(element => element.name === a.fieldName &&
        (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement));
      if (fields.length !== 1) return { error: 'FORM_FIELD_INVALID' };
      const field = fields[0];
      if (!field || field.disabled || ('readOnly' in field && field.readOnly) ||
          field instanceof HTMLInputElement && ['password', 'file', 'submit', 'button', 'reset', 'image', 'hidden', 'checkbox', 'radio'].includes(field.type)) return { error: 'FORM_FIELD_INVALID' };
      const submitter = document.getElementById(a.submitButtonId);
      if (!(submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) || submitter.form !== form ||
          submitter.type !== 'submit' || submitter.disabled) return { error: 'FORM_SUBMITTER_INVALID' };
      if (['formaction', 'formmethod', 'formenctype', 'formtarget'].some(name => submitter.hasAttribute(name))) return { error: 'FORM_SUBMITTER_OVERRIDE_BLOCKED' };
      const url = new URL(form.action || location.href, location.href);
      if (url.origin !== location.origin || url.origin !== ${JSON.stringify(this.approvedOrigin)}) return { error: 'FORM_ORIGIN_BLOCKED' };
      if (url.href !== ${JSON.stringify(destination.href)} || url.hash) return { error: 'FORM_DESTINATION_MISMATCH' };
      const setter = field instanceof HTMLInputElement ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        : field instanceof HTMLTextAreaElement ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
          : Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (!setter) return { error: 'FORM_FIELD_INVALID' };
      setter.call(field, a.value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
      if (field.value !== a.value) return { error: 'FORM_FIELD_VALUE_CHANGED' };
      const data = new FormData(form, submitter);
      const entries = Array.from(data.entries());
      if (entries.some(([, value]) => typeof value !== 'string')) return { error: 'FORM_FILE_INPUT_BLOCKED' };
      if (entries.length !== 1 || entries[0]?.[0] !== a.fieldName || entries[0]?.[1] !== a.value) return { error: 'FORM_UNREVIEWED_FIELDS' };
      const postData = new URLSearchParams(entries.map(([name, value]) => [name, value])).toString();
      if (postData.length > 8192) return { error: 'FORM_TOO_LARGE' };
      return { url: url.href, method: 'POST', postData };
    })()`;
    // Lock page requests before exposing the approved value to page event handlers.
    // The exact POST is installed below only after the inspected form matches the reviewed fields.
    this.approvedRequest = { url: '', method: 'POST', postData: '', frameId: '', resourceType: 'Document',
      contentType: 'application/x-www-form-urlencoded', used: false, allowReadOnlyRequests: false };
    let dispatchClaimed = false;
    try {
      const observer = this.observer;
      if (!observer) throw new Error('BROWSER_OBSERVER_UNAVAILABLE');
      let formObservation: Awaited<ReturnType<BrowserElementObserver['observe']>>;
      let fieldObservation: Awaited<ReturnType<BrowserElementObserver['observe']>>;
      let submitterObservation: Awaited<ReturnType<BrowserElementObserver['observe']>>;
      try {
        formObservation = await observer.observe(`#${action.formId}`, signal);
        fieldObservation = await observer.observe(`#${action.formId} [name="${action.fieldName}"]`, signal);
        submitterObservation = await observer.observe(`#${action.submitButtonId}`, signal);
      } catch (error) {
        if (error instanceof BrowserObservationError) {
          throw new Error(error.code === 'target-ambiguous' ? 'FORM_CONTROL_AMBIGUOUS' :
            error.code === 'target-not-found' ? 'FORM_CONTROL_NOT_FOUND' : 'FORM_OBSERVATION_FAILED');
        }
        throw error;
      }
      if (formObservation.element.tag !== 'form') throw new Error('FORM_NOT_FOUND');
      if (!['input', 'textarea', 'select'].includes(fieldObservation.element.tag) || fieldObservation.element.disabled) {
        throw new Error('FORM_FIELD_INVALID');
      }
      if (!['button', 'input'].includes(submitterObservation.element.tag) || submitterObservation.element.disabled) {
        throw new Error('FORM_SUBMITTER_INVALID');
      }
      let plan: { url?: unknown; method?: unknown; postData?: unknown; error?: unknown };
      try { plan = await evaluate(this.browser.client, this.page.sessionId, inspectExpression, signal); }
      catch { throw new Error('BROWSER_FORM_INSPECTION_FAILED'); }
      if (plan.error === 'FORM_NOT_FOUND' || plan.error === 'FORM_FIELD_INVALID' || plan.error === 'FORM_SUBMITTER_INVALID' ||
          plan.error === 'FORM_POLICY_BLOCKED' || plan.error === 'FORM_FILE_INPUT_BLOCKED' || plan.error === 'FORM_ORIGIN_BLOCKED' ||
          plan.error === 'FORM_DESTINATION_MISMATCH' || plan.error === 'FORM_SUBMITTER_OVERRIDE_BLOCKED' ||
          plan.error === 'FORM_FIELD_VALUE_CHANGED' || plan.error === 'FORM_UNREVIEWED_FIELDS' || plan.error === 'FORM_TOO_LARGE') throw new Error(String(plan.error));
      if (plan.method !== 'POST' || typeof plan.url !== 'string' || typeof plan.postData !== 'string' ||
          plan.postData.length > 8192 || !hasExpectedOrigin(plan.url, this.approvedOrigin)) throw new Error('FORM_POLICY_BLOCKED');
      const currentFrame = await this.mainFrame(signal);
      this.approvedRequest = { url: plan.url, method: 'POST', postData: plan.postData, frameId: currentFrame.id,
        resourceType: 'Document', contentType: 'application/x-www-form-urlencoded', used: false, allowReadOnlyRequests: false };
      this.pendingDispatch = () => {
        if (dispatchClaimed) return;
        if (!markDispatched) throw new Error('BROWSER_DISPATCH_OWNER_UNAVAILABLE');
        markDispatched();
        dispatchClaimed = true;
      };
      let resolveResponse!: (result: { status: number; completed: boolean }) => void;
      const responsePromise = new Promise<{ status: number; completed: boolean }>(resolve => { resolveResponse = resolve; });
      let responseStatus = 0;
      const unsubscribeResponse = this.browser.client.onEvent(event => {
        const requestId = event.params.requestId;
        if (typeof requestId !== 'string' || requestId !== this.approvedRequest?.networkId) return;
        if (event.method === 'Network.responseReceived') {
          const response = event.params.response as { status?: unknown } | undefined;
          responseStatus = typeof response?.status === 'number' && Number.isFinite(response.status) ? response.status : 0;
          if (responseStatus >= 200 && responseStatus < 300 && this.approvedRequest) {
            this.approvedRequest.allowReadOnlyRequests = true;
          }
        } else if (event.method === 'Network.loadingFinished') {
          resolveResponse({ status: responseStatus, completed: true });
        } else if (event.method === 'Network.loadingFailed') {
          resolveResponse({ status: responseStatus, completed: false });
        }
      });
      try {
        const dispatch = await observer.submitReviewedForm(formObservation.handle, fieldObservation.handle,
          submitterObservation.handle, currentFrame.documentToken,
          { formId: action.formId, submitterId: action.submitButtonId, actionUrl: plan.url,
            fieldName: action.fieldName, fieldValue: action.value }, signal);
        if (dispatch.status === 'stale') throw new Error('BROWSER_FORM_ELEMENTS_STALE');
        if (dispatch.status === 'policy-blocked') throw new Error(`BROWSER_FORM_${dispatch.reason.replaceAll('-', '_').toUpperCase()}`);
        for (let attempt = 0; attempt < 100 && !this.approvedRequest.used; attempt++) {
          signal.throwIfAborted();
          await delay(50, undefined, { signal });
        }
        if (!this.approvedRequest.used) throw new Error('BROWSER_ACTION_DISPATCH_NOT_OBSERVED');
        const response = await new Promise<{ status: number; completed: boolean }>((resolve, reject) => {
          const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve({ status: 0, completed: false }); }, 10_000);
          const abort = () => { clearTimeout(timer); reject(new Error('BROWSER_ACTION_CANCELLED')); };
          signal.addEventListener('abort', abort, { once: true });
          if (signal.aborted) { abort(); return; }
          responsePromise.then(result => {
            clearTimeout(timer);
            signal.removeEventListener('abort', abort);
            resolve(result);
          });
        });
        signal.throwIfAborted();
        if (!response.completed || response.status < 200 || response.status >= 300) {
          throw new BrowserActionOutcomeUnknown();
        }
        this.pendingDispatch = undefined;
        this.approvedRequest = undefined;
        return { submitted: true };
      } finally { unsubscribeResponse(); }
    } catch (error) {
      const outcomeUnknown = dispatchClaimed || this.approvedRequest?.used === true ||
        Boolean(error && typeof error === 'object' && 'outcomeUnknown' in error && error.outcomeUnknown === true);
      this.pendingDispatch = undefined;
      if (!outcomeUnknown) this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.form-submitted', signal.aborted ? 'cancelled' : 'failed');
      // Keep the request fence closed after any rejected or uncertain action until the isolated browser closes.
      if (outcomeUnknown && !(error && typeof error === 'object' && 'outcomeUnknown' in error && error.outcomeUnknown === true)) {
        throw new BrowserActionOutcomeUnknown();
      }
      throw error;
    }
  }

  async uploadFile(review: BrowserUploadReview, bytes: Uint8Array, signal: AbortSignal,
    markDispatched?: () => void): Promise<{ uploaded: true }> {
    if (!this.browser || !this.page) throw new Error('BROWSER_PAGE_NOT_OPEN');
    signal.throwIfAborted();
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(review.formId) ||
        !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(review.inputId) ||
        !/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/u.test(review.fieldName) ||
        !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(review.submitButtonId) ||
        review.fileSize !== bytes.byteLength || !browserUploadMetadataAllowed(review.fileName, review.mediaType, bytes.byteLength)) {
      throw new Error('BROWSER_UPLOAD_NOT_ALLOWED');
    }
    let destination: URL;
    try { destination = parseLocalBrowserUrl(review.destinationUrl); }
    catch { throw new Error('BROWSER_UPLOAD_DESTINATION_NOT_ALLOWED'); }
    if (destination.origin !== this.approvedOrigin || destination.hash) throw new Error('BROWSER_UPLOAD_DESTINATION_NOT_ALLOWED');
    const observer = this.observer;
    if (!observer) throw new Error('BROWSER_OBSERVER_UNAVAILABLE');
    const before = await this.mainFrame(signal);
    if (!hasExpectedOrigin(before.url, this.approvedOrigin)) throw new Error('BROWSER_ORIGIN_BLOCKED');

    let formObservation: Awaited<ReturnType<BrowserElementObserver['observe']>>;
    let inputObservation: Awaited<ReturnType<BrowserElementObserver['observe']>>;
    let submitterObservation: Awaited<ReturnType<BrowserElementObserver['observe']>>;
    try {
      formObservation = await observer.observe(`#${review.formId}`, signal);
      inputObservation = await observer.observe(`#${review.inputId}`, signal);
      submitterObservation = await observer.observe(`#${review.submitButtonId}`, signal);
    } catch (error) {
      if (error instanceof BrowserObservationError) {
        throw new Error(error.code === 'target-ambiguous' ? 'BROWSER_UPLOAD_TARGET_AMBIGUOUS' :
          error.code === 'target-not-found' ? 'BROWSER_UPLOAD_TARGET_NOT_FOUND' : 'BROWSER_UPLOAD_OBSERVATION_FAILED');
      }
      throw error;
    }
    if (formObservation.element.tag !== 'form' || inputObservation.element.tag !== 'input' ||
        submitterObservation.element.tag !== 'button' && submitterObservation.element.tag !== 'input') {
      throw new Error('BROWSER_UPLOAD_CONTROLS_INVALID');
    }
    const reviewed = {
      formId: review.formId, inputId: review.inputId, fieldName: review.fieldName,
      submitterId: review.submitButtonId, actionUrl: destination.href, fileName: review.fileName,
      fileSize: review.fileSize, mediaType: review.mediaType
    };
    let dispatchClaimed = false;
    const markOnce = () => {
      if (dispatchClaimed) return;
      markDispatched?.();
      dispatchClaimed = true;
    };
    const expectedMultipart = { fieldName: review.fieldName, fileName: review.fileName, mediaType: review.mediaType, bytes };
    let responseInfo: { status: number; url: string; frameId: string; loaderId: string; resourceType: string } | undefined;
    let resolveResponse!: (result: { response?: typeof responseInfo; completed: boolean }) => void;
    let responseSettled = false;
    const responsePromise = new Promise<{ response?: typeof responseInfo; completed: boolean }>(resolve => {
      resolveResponse = resolve;
    });
    const resolveOnce = (completed: boolean) => {
      if (responseSettled) return;
      responseSettled = true;
      resolveResponse({ response: responseInfo, completed });
    };
    const unsubscribeResponse = this.browser.client.onEvent(event => {
      const requestId = event.params.requestId;
      if (typeof requestId !== 'string' || requestId !== this.approvedRequest?.networkId) return;
      if (event.method === 'Network.responseReceived') {
        const response = event.params.response as { status?: unknown; url?: unknown } | undefined;
        const frameId = event.params.frameId;
        const loaderId = event.params.loaderId;
        const resourceType = event.params.type;
        responseInfo = {
          status: typeof response?.status === 'number' && Number.isFinite(response.status) ? response.status : 0,
          url: typeof response?.url === 'string' ? response.url : '',
          frameId: typeof frameId === 'string' ? frameId : '',
          loaderId: typeof loaderId === 'string' ? loaderId : '',
          resourceType: typeof resourceType === 'string' ? resourceType : ''
        };
        if (responseInfo.status >= 200 && responseInfo.status < 300 && this.approvedRequest) {
          this.approvedRequest.allowReadOnlyRequests = true;
        }
      } else if (event.method === 'Network.loadingFinished') resolveOnce(true);
      else if (event.method === 'Network.loadingFailed') resolveOnce(false);
    });

    try {
      const result = await withStagedBrowserUpload({ fileName: review.fileName, mediaType: review.mediaType, bytes, signal },
        async stagedPath => {
          try {
            const dispatch = await observer.submitReviewedFileUpload(formObservation.handle, inputObservation.handle,
              submitterObservation.handle, before.documentToken, reviewed, stagedPath, signal, () => {
                this.approvedRequest = { url: destination.href, method: 'POST', frameId: before.id,
                  resourceType: 'Document', contentType: 'multipart/form-data', expectedMultipart,
                  used: false, allowReadOnlyRequests: false };
                this.pendingDispatch = markOnce;
              });
            if (dispatch.status === 'stale') throw new Error(`BROWSER_UPLOAD_ELEMENTS_${dispatch.reason.replaceAll('-', '_').toUpperCase()}`);
            if (dispatch.status === 'policy-blocked') throw new Error(`BROWSER_UPLOAD_${dispatch.reason.replaceAll('-', '_').toUpperCase()}`);
            if (dispatch.status === 'uncertain') throw new BrowserActionOutcomeUnknown();
            for (let attempt = 0; attempt < 100 && !this.approvedRequest?.used; attempt++) {
              signal.throwIfAborted();
              await delay(50, undefined, { signal });
            }
            const approvedRequest = this.approvedRequest;
            if (!approvedRequest?.used || !approvedRequest.networkId) throw new Error('BROWSER_UPLOAD_REQUEST_NOT_APPROVED');
            const response = await new Promise<{ response?: typeof responseInfo; completed: boolean }>((resolve, reject) => {
              const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve({ response: responseInfo, completed: false }); }, 10_000);
              const abort = () => { clearTimeout(timer); reject(new Error('BROWSER_UPLOAD_CANCELLED')); };
              signal.addEventListener('abort', abort, { once: true });
              if (signal.aborted) { abort(); return; }
              responsePromise.then(value => {
                clearTimeout(timer);
                signal.removeEventListener('abort', abort);
                resolve(value);
              });
            });
            signal.throwIfAborted();
            if (!response.completed || !response.response || response.response.status < 200 || response.response.status >= 300 ||
                response.response.url !== destination.href || response.response.frameId !== before.id ||
                response.response.loaderId === '' || response.response.loaderId === before.loaderId ||
                response.response.resourceType !== 'Document') throw new BrowserActionOutcomeUnknown();

            let verifiedFrame: Awaited<ReturnType<LocalBrowserTask['mainFrame']>> | undefined;
            for (let attempt = 0; attempt < 100; attempt++) {
              signal.throwIfAborted();
              verifiedFrame = await this.mainFrame(signal);
              if (verifiedFrame.id !== before.id) throw new BrowserActionOutcomeUnknown();
              if (verifiedFrame.loaderId === response.response.loaderId && verifiedFrame.url === destination.href) {
                const state = await evaluate<{ url: string; readyState: string }>(this.browser!.client, this.page!.sessionId,
                  '({ url: location.href, readyState: document.readyState })', signal);
                if (state.url === destination.href && ['interactive', 'complete'].includes(state.readyState)) break;
              } else if (verifiedFrame.url !== before.url && verifiedFrame.url !== 'about:blank') {
                throw new BrowserActionOutcomeUnknown();
              }
              await delay(50, undefined, { signal });
            }
            if (!verifiedFrame || verifiedFrame.id !== before.id || verifiedFrame.loaderId !== response.response.loaderId ||
                verifiedFrame.url !== destination.href) throw new BrowserActionOutcomeUnknown();
            const verifiedState = await evaluate<{ url: string; readyState: string }>(this.browser!.client, this.page!.sessionId,
              '({ url: location.href, readyState: document.readyState })', signal);
            if (verifiedState.url !== destination.href || !['interactive', 'complete'].includes(verifiedState.readyState)) {
              throw new BrowserActionOutcomeUnknown();
            }
            return { uploaded: true as const };
          } catch (error) {
            // Close the page before staged-file cleanup on any upload attempt, so
            // Chromium cannot retain or continue reading the temporary path.
            await this.close().catch(() => {});
            throw error;
          }
        });
      signal.throwIfAborted();
      this.pendingDispatch = undefined;
      this.approvedRequest = undefined;
      return result;
    } catch (error) {
      this.pendingDispatch = undefined;
      const dispatched = dispatchClaimed || this.approvedRequest?.used === true;
      if (dispatched) {
        await this.close().catch(() => {});
        if (!(error && typeof error === 'object' && 'outcomeUnknown' in error && error.outcomeUnknown === true)) {
          throw new BrowserActionOutcomeUnknown();
        }
      } else {
        this.approvedRequest = undefined;
        this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.file-uploaded', signal.aborted ? 'cancelled' : 'failed');
      }
      throw error;
    } finally {
      unsubscribeResponse();
    }
  }

  async close(): Promise<void> {
    if (this.closingPromise) return this.closingPromise;
    this.browserClosing = true;
    const browser = this.browser;
    const page = this.page;
    const observer = this.observer;
    this.browserClosedUnsubscribe?.();
    this.browserClosedUnsubscribe = undefined;
    if (browser && this.browserProcessExitHandler) browser.process.removeListener('exit', this.browserProcessExitHandler);
    if (browser && this.browserProcessErrorHandler) browser.process.removeListener('error', this.browserProcessErrorHandler);
    this.browserProcessExitHandler = undefined;
    this.browserProcessErrorHandler = undefined;
    this.frameEventUnsubscribe?.();
    this.frameEventUnsubscribe = undefined;
    this.invalidateChildFrames(undefined, true);
    this.browser = undefined;
    this.page = undefined;
    this.observer = undefined;
    this.observerFrameId = undefined;
    this.observerDocumentToken = undefined;
    this.pendingDispatch = undefined;
    this.approvedRequest = undefined;
    page?.close();
    this.closingPromise = (async () => {
      try { if (observer) await observer.close(); }
      finally { if (browser) await browser.close(); }
    })();
    return this.closingPromise;
  }

  private handleBrowserUnavailable(): void {
    if (this.browserUnavailable || this.browserClosing) return;
    this.browserUnavailable = true;
    this.invalidateChildFrames(undefined, true);
    try { this.store.recordBrowserActivity(this.projectId, this.taskId, 'browser.session-lost', 'failed'); }
    catch { /* The fixed lifecycle outcome remains safe if the task was concurrently removed. */ }
    try { this.interruptTask?.(new Error('BROWSER_CONNECTION_LOST')); }
    catch { /* The owning task may already be winding down. */ }
    void this.close().catch(() => {});
  }

  private invalidateChildFrames(frameId?: string, clearWorlds = false): void {
    this.frameTreeGeneration++;
    this.childFrameIdentities.clear();
    if (clearWorlds || frameId === undefined) {
      this.childFrameWorlds.clear();
      return;
    }
    for (const [key, world] of this.childFrameWorlds) if (world.frameId === frameId) this.childFrameWorlds.delete(key);
  }

  private assertChildFrameGeneration(generation: number): void {
    if (generation !== this.frameTreeGeneration) throw new Error('BROWSER_CHILD_FRAME_STALE');
  }

  private childFrameWorldKey(frameId: string, loaderId: string): string {
    return `${frameId}\u0000${loaderId}`;
  }

  private async readChildFrameTree(signal: AbortSignal): Promise<ParsedChildFrameTree> {
    if (!this.browser || !this.page) throw new Error('BROWSER_PAGE_NOT_OPEN');
    const response = await this.browser.client.send('Page.getFrameTree', {}, this.page.sessionId, { signal });
    return parseChildFrameTree(response, this.approvedOrigin);
  }

  /** A partial tree cannot validate an issued handle. The caller must list again. */
  private async readCurrentChildFrameTree(signal: AbortSignal): Promise<ParsedChildFrameTree> {
    try { return await this.readChildFrameTree(signal); }
    catch (error) {
      if (error instanceof Error && error.message === 'BROWSER_CHILD_FRAME_TREE_INVALID') {
        throw new Error('BROWSER_CHILD_FRAME_STALE');
      }
      throw error;
    }
  }

  /** Retry read-only snapshots while Chromium attaches or navigates frames. Never issue handles for an invalid tree. */
  private async readStableChildFrameTree(signal: AbortSignal): Promise<{ tree: ParsedChildFrameTree; generation: number }> {
    const maxAttempts = 6;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      signal.throwIfAborted();
      this.invalidateChildFrames();
      const generation = this.frameTreeGeneration;
      try {
        const tree = await this.readChildFrameTree(signal);
        this.assertChildFrameGeneration(generation);
        return { tree, generation };
      } catch (error) {
        const retryable = error instanceof Error &&
          (error.message === 'BROWSER_CHILD_FRAME_STALE' || error.message === 'BROWSER_CHILD_FRAME_TREE_INVALID');
        if (!retryable || attempt === maxAttempts - 1) throw error;
        await delay(25 * (attempt + 1), undefined, { signal });
      }
    }
    throw new Error('BROWSER_CHILD_FRAME_STALE');
  }

  private async assertShadowDocument(signal: AbortSignal): Promise<void> {
    if (!this.observerFrameId || !this.observerDocumentToken) throw new Error('BROWSER_OPEN_SHADOW_UNAVAILABLE');
    const frame = await this.mainFrame(signal);
    if (frame.id !== this.observerFrameId || frame.documentToken !== this.observerDocumentToken ||
        this.topDocumentGeneration !== this.observerTopDocumentGeneration) {
      throw new Error('BROWSER_OPEN_SHADOW_STALE');
    }
  }

  private async mainFrame(signal: AbortSignal): Promise<{ id: string; documentToken: string; loaderId: string; url: string }> {
    if (!this.browser || !this.page) throw new Error('BROWSER_PAGE_NOT_OPEN');
    const result = await this.browser.client.send('Page.getFrameTree', {}, this.page.sessionId, { signal });
    const root = (result.frameTree as { frame?: { id?: unknown; loaderId?: unknown; url?: unknown } } | undefined)?.frame;
    if (!root || typeof root.id !== 'string' || !root.id || typeof root.url !== 'string') throw new Error('BROWSER_FRAME_UNAVAILABLE');
    const loaderId = typeof root.loaderId === 'string' ? root.loaderId : '';
    const documentToken = `${root.id}:${loaderId || 'document'}`;
    return { id: root.id, documentToken, loaderId, url: root.url };
  }
}
