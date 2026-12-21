import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { WindowsUiaAdmission } from './windows-uia-admission.js';
import { terminateOwnedChild } from './owned-child-cleanup.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, inflateSync } from 'node:zlib';
import type { Readable, Writable } from 'node:stream';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';

const MAX_NATIVE_REQUEST_BYTES = 8_192;
const MAX_NATIVE_RESPONSE_BYTES = 65_536;
const MAX_CAPTURE_RESPONSE_BYTES = 4_500_000;
const MAX_CAPTURE_PNG_BYTES = 3_200_000;
const MAX_WINDOWS = 100;
const MAX_TREE_NODES = 250;
const TARGET_LIFETIME_MS = 60_000;
const MAX_TARGETS = 128;
const ACTION_APPROVAL_LIFETIME_MS = 20_000;
const MAX_ACTION_APPROVALS = 128;
const SIDECAR_FILE = 'echa-windows-uia.exe';

const identitySchema = Type.Object({
  hwnd: Type.String({ minLength: 1, maxLength: 20, pattern: '^[0-9]{1,20}$' }),
  process_id: Type.Integer({ minimum: 1, maximum: 0xffff_ffff }),
  creation_time: Type.String({ minLength: 1, maxLength: 20, pattern: '^[0-9]{1,20}$' }),
  session_id: Type.Integer({ minimum: 1, maximum: 0xffff_ffff }),
}, { additionalProperties: false });

const nativeWindowSchema = Type.Object({
  identity: identitySchema,
  process_name: Type.String({ minLength: 1, maxLength: 96 }),
  title: Type.String({ maxLength: 160 }),
  foreground: Type.Boolean(),
}, { additionalProperties: false });

const enumerateResultSchema = Type.Object({
  windows: Type.Array(nativeWindowSchema, { maxItems: MAX_WINDOWS }),
  truncated: Type.Boolean(),
}, { additionalProperties: false });

const treeNodeSchema = Type.Object({
  depth: Type.Integer({ minimum: 0, maximum: 8 }),
  processId: Type.Integer({ minimum: 1, maximum: 0xffff_ffff }),
  controlType: Type.Integer({ minimum: 0, maximum: 0xffff_ffff }),
  automationId: Type.String({ maxLength: 128 }),
  name: Type.String({ maxLength: 128 }),
  password: Type.Boolean(),
  focused: Type.Boolean(),
  toggleState: Type.Optional(Type.Union([Type.Literal(0), Type.Literal(1), Type.Literal(2)])),
  selected: Type.Optional(Type.Boolean()),
  bounds: Type.Object({
    left: Type.Integer(), top: Type.Integer(), right: Type.Integer(), bottom: Type.Integer(),
  }, { additionalProperties: false }),
}, { additionalProperties: false });

const inspectResultSchema = Type.Object({
  nodes: Type.Array(treeNodeSchema, { maxItems: MAX_TREE_NODES }),
  visited: Type.Integer({ minimum: 0, maximum: MAX_TREE_NODES }),
  truncated: Type.Boolean(),
}, { additionalProperties: false });
const actionBoundsSchema = Type.Object({
  left: Type.Integer(), top: Type.Integer(), right: Type.Integer(), bottom: Type.Integer(),
}, { additionalProperties: false });

export const windowsUiaActionSchema = Type.Union([
  Type.Object({
    kind: Type.Literal('set-value'), controlType: Type.Literal(50004),
    automationId: Type.String({ minLength: 1, maxLength: 128 }), expectedName: Type.String({ maxLength: 128 }),
    expectedBounds: actionBoundsSchema,
    value: Type.String({ minLength: 1, maxLength: 4096 }),
  }, { additionalProperties: false }),
  Type.Object({
    kind: Type.Literal('set-value'), controlType: Type.Literal(50030),
    automationId: Type.String({ maxLength: 128 }), expectedName: Type.String({ maxLength: 128 }),
    expectedBounds: actionBoundsSchema,
    value: Type.String({ minLength: 1, maxLength: 4096 }),
  }, { additionalProperties: false }),
  Type.Object({
    kind: Type.Literal('invoke'), controlType: Type.Union([Type.Literal(50000), Type.Literal(50011)]),
    automationId: Type.String({ maxLength: 128 }), expectedName: Type.String({ minLength: 1, maxLength: 128 }),
    expectedBounds: actionBoundsSchema,
  }, { additionalProperties: false }),
  Type.Object({
    kind: Type.Literal('toggle'), controlType: Type.Literal(50002), expectedState: Type.Union([Type.Literal(0), Type.Literal(1)]),
    automationId: Type.String({ maxLength: 128 }), expectedName: Type.String({ minLength: 1, maxLength: 128 }), expectedBounds: actionBoundsSchema,
  }, { additionalProperties: false }),
  Type.Object({
    kind: Type.Literal('select'), controlType: Type.Literal(50013), expectedSelected: Type.Literal(false),
    automationId: Type.String({ maxLength: 128 }), expectedName: Type.String({ minLength: 1, maxLength: 128 }), expectedBounds: actionBoundsSchema,
  }, { additionalProperties: false }),
]);

type NativeWindow = Static<typeof nativeWindowSchema>;
type NativeTree = Static<typeof inspectResultSchema>;
type NativeTarget = Static<typeof identitySchema>;
export type WindowsUiaAction = Static<typeof windowsUiaActionSchema>;
export type WindowsUiaTarget = { id: string; processName: string; title: string; foreground: boolean };
export type WindowsUiaTree = Omit<NativeTree, 'nodes'> & { nodes: Array<Omit<NativeTree['nodes'][number], 'processId'>> };
type NativeActionResult = { kind: WindowsUiaAction['kind']; performed: true };
export type WindowsUiaCapture = { format: 'png'; width: number; height: number; dpi: number; data: string };
const captureSchema = Type.Object({ format: Type.Literal('png'), width: Type.Integer({ minimum: 1, maximum: 1024 }),
  height: Type.Integer({ minimum: 1, maximum: 768 }), dpi: Type.Integer({ minimum: 48, maximum: 768 }),
  data: Type.String({ minLength: 32, maxLength: 4_266_668, pattern: '^[A-Za-z0-9+/]+={0,2}$' }) }, { additionalProperties: false });

/** Validate the bounded RGB PNG emitted by the native worker before returning it to the UI. */
function validCapturePng(capture: WindowsUiaCapture): boolean {
  try {
    const bytes = Buffer.from(capture.data, 'base64');
    if (bytes.length > MAX_CAPTURE_PNG_BYTES || bytes.toString('base64') !== capture.data ||
        !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
    let offset = 8, header = false, end = false;
    const compressed: Buffer[] = [];
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      if (length > bytes.length - offset - 12) return false;
      const type = bytes.toString('ascii', offset + 4, offset + 8);
      const data = bytes.subarray(offset + 8, offset + 8 + length);
      if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length)) return false;
      if (!header && type !== 'IHDR') return false;
      if (type === 'IHDR') {
        if (header || length !== 13 || data.readUInt32BE(0) !== capture.width || data.readUInt32BE(4) !== capture.height ||
            data[8] !== 8 || data[9] !== 2 || data[10] !== 0 || data[11] !== 0 || data[12] !== 0) return false;
        header = true;
      } else if (type === 'IDAT') compressed.push(data);
      else if (type === 'IEND') {
        if (length !== 0 || offset + 12 !== bytes.length) return false;
        end = true;
      } else return false;
      offset += length + 12;
      if (end) break;
    }
    if (!header || !end || !compressed.length) return false;
    const stride = 1 + capture.width * 3, expected = stride * capture.height;
    const pixels = inflateSync(Buffer.concat(compressed), { maxOutputLength: expected });
    if (pixels.length !== expected) return false;
    for (let row = 0; row < capture.height; row++) if (pixels[row * stride]! > 4) return false;
    return true;
  } catch { return false; }
}

export class WindowsUiaError extends Error {
  constructor(public readonly status: number, public readonly code: string) {
    super(code);
    this.name = 'WindowsUiaError';
  }
}

export interface WindowsUiaTransport {
  available?(): boolean;
  enumerate(signal?: AbortSignal): Promise<unknown>;
  inspect(target: NativeTarget, signal?: AbortSignal): Promise<unknown>;
  act(target: NativeTarget, action: WindowsUiaAction, signal?: AbortSignal): Promise<unknown>;
  capture?(target: NativeTarget, signal?: AbortSignal): Promise<unknown>;
}

type TargetRecord = { projectId: string; target: NativeTarget; processName: string; expiresAt: number };
type ActionApproval = { projectId: string; targetId: string; target: NativeTarget; action: WindowsUiaAction; expiresAt: number };
type CaptureApproval = Omit<ActionApproval, 'action'>;
type ActiveOperation = { projectId: string; kind: 'list' | 'inspect' | 'action' | 'capture'; controller: AbortController };
export type WindowsUiaEmergencyStopResult = { stopped: true; revokedApprovals: number; cancelledRequests: number; actionOutcomeUnknown: boolean };

/** Project-scoped, in-memory target grants. Raw HWND/PID and process identity never reach the web UI. */
export class WindowsUiaService {
  private readonly targets = new Map<string, TargetRecord>();
  private readonly approvals = new Map<string, ActionApproval>();
  private readonly captureApprovals = new Map<string, CaptureApproval>();
  private readonly active = new Set<ActiveOperation>();
  private readonly generations = new Map<string, number>();
  private readonly discoveries = new Map<string, symbol>();
  private readonly admission: WindowsUiaAdmission;

  constructor(
    private readonly transport: WindowsUiaTransport = new WindowsUiaSidecarTransport(),
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly now: () => number = Date.now,
    private readonly audit?: (event: { projectId: string; action: WindowsUiaAction['kind'] | 'capture'; outcome: 'approved' | 'revoked' | 'succeeded' | 'failed' | 'outcome-unknown' | 'cancelled' }) => void,
  ) { this.admission = new WindowsUiaAdmission(now); }

  private auditBestEffort(event: Parameters<NonNullable<WindowsUiaService['audit']>>[0]): void {
    try { this.audit?.(event); } catch { /* Cleanup and outcome reporting must remain effective. */ }
  }

  private auditRequired(event: Parameters<NonNullable<WindowsUiaService['audit']>>[0]): void {
    try { this.audit?.(event); } catch { throw new WindowsUiaError(503, 'WINDOWS_UIA_AUDIT_UNAVAILABLE'); }
  }

  /** Stop this project's workers and invalidate every outstanding grant and target. */
  emergencyStop(projectId: string): WindowsUiaEmergencyStopResult {
    this.generations.set(projectId, (this.generations.get(projectId) ?? 0) + 1);
    let revokedApprovals = 0, cancelledRequests = 0, actionOutcomeUnknown = false;
    for (const operation of this.active) if (operation.projectId === projectId && !operation.controller.signal.aborted) {
      cancelledRequests++;
      if (operation.kind === 'action') actionOutcomeUnknown = true;
      operation.controller.abort();
    }
    const auditRevocation = (action: WindowsUiaAction['kind'] | 'capture') => {
      // Audit storage failures must never prevent revocation or cancellation.
      try { this.audit?.({ projectId, action, outcome: 'revoked' }); } catch { /* Stop remains effective. */ }
    };
    for (const [id, approval] of this.approvals) if (approval.projectId === projectId) {
      this.approvals.delete(id); revokedApprovals++;
      auditRevocation(approval.action.kind);
    }
    for (const [id, approval] of this.captureApprovals) if (approval.projectId === projectId) {
      this.captureApprovals.delete(id); revokedApprovals++;
      auditRevocation('capture');
    }
    for (const [id, target] of this.targets) if (target.projectId === projectId) this.targets.delete(id);
    return { stopped: true, revokedApprovals, cancelledRequests, actionOutcomeUnknown };
  }

  private async runOperation<T>(projectId: string, kind: ActiveOperation['kind'], signal: AbortSignal | undefined,
    run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const generation = this.generations.get(projectId) ?? 0;
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const operation = { projectId, kind, controller };
    if (combined.aborted) throw new WindowsUiaError(409, 'WINDOWS_UIA_CANCELLED');
    const release = this.admission.acquire(projectId);
    if (!release) throw new WindowsUiaError(429, 'WINDOWS_UIA_RATE_LIMITED');
    this.active.add(operation);
    try {
      const result = await run(combined);
      if (combined.aborted || generation !== (this.generations.get(projectId) ?? 0)) throw new WindowsUiaError(409, 'WINDOWS_UIA_CANCELLED');
      return result;
    } catch (error) {
      if (controller.signal.aborted) throw new WindowsUiaError(409, 'WINDOWS_UIA_CANCELLED');
      throw error;
    } finally { this.active.delete(operation); release(); }
  }

  async listWindows(projectId: string, signal?: AbortSignal): Promise<{ windows: WindowsUiaTarget[]; truncated: boolean }> {
    this.ensureSupported();
    const generation = this.generations.get(projectId) ?? 0;
    const discovery = Symbol('discovery');
    this.removeExpiredTargets();
    try {
      const value = await this.runOperation(projectId, 'list', signal, activeSignal => {
        this.discoveries.set(projectId, discovery);
        const invalidatedTargets = new Set<string>();
        for (const [id, record] of this.targets) if (record.projectId === projectId) { this.targets.delete(id); invalidatedTargets.add(id); }
        for (const [id, approval] of this.approvals) if (approval.projectId === projectId && invalidatedTargets.has(approval.targetId)) {
          this.approvals.delete(id);
          this.auditBestEffort({ projectId, action: approval.action.kind, outcome: 'revoked' });
        }
        for (const [id, approval] of this.captureApprovals) if (approval.projectId === projectId) this.captureApprovals.delete(id);
        return this.transport.enumerate(activeSignal);
      });
      if (generation !== (this.generations.get(projectId) ?? 0) || this.discoveries.get(projectId) !== discovery) {
        throw new WindowsUiaError(409, 'WINDOWS_UIA_CANCELLED');
      }
      if (!Value.Check(enumerateResultSchema, value)) throw new WindowsUiaError(502, 'WINDOWS_UIA_INVALID_RESPONSE');
      const result = value as Static<typeof enumerateResultSchema>;
      const windows = result.windows.map((window: NativeWindow) => {
        const id = randomUUID();
        this.targets.set(id, { projectId, target: { ...window.identity }, processName: window.process_name, expiresAt: this.now() + TARGET_LIFETIME_MS });
        return { id, processName: window.process_name, title: window.title, foreground: window.foreground };
      });
      this.trimTargets();
      return { windows, truncated: result.truncated };
    } finally { if (this.discoveries.get(projectId) === discovery) this.discoveries.delete(projectId); }
  }

  async inspect(projectId: string, targetId: string, signal?: AbortSignal): Promise<WindowsUiaTree> {
    this.ensureSupported();
    if (!/^[0-9a-f-]{36}$/i.test(targetId)) throw new WindowsUiaError(400, 'WINDOWS_UIA_TARGET_INVALID');
    this.removeExpiredTargets();
    const record = this.targets.get(targetId);
    if (!record || record.projectId !== projectId) throw new WindowsUiaError(404, 'WINDOWS_UIA_TARGET_NOT_FOUND');
    const value = await this.runOperation(projectId, 'inspect', signal, activeSignal => {
      for (const [id, approval] of this.approvals) if (approval.projectId === projectId && approval.targetId !== targetId) {
        this.approvals.delete(id);
        this.auditBestEffort({ projectId, action: approval.action.kind, outcome: 'revoked' });
      }
      return this.transport.inspect(record.target, activeSignal);
    });
    if (this.targets.get(targetId) !== record || record.expiresAt <= this.now()) throw new WindowsUiaError(409, 'WINDOWS_UIA_ACTION_TARGET_CHANGED');
    if (!Value.Check(inspectResultSchema, value)) throw new WindowsUiaError(502, 'WINDOWS_UIA_INVALID_RESPONSE');
    const result = value as NativeTree;
    if (result.nodes.some(node => node.processId !== record.target.process_id)) {
      throw new WindowsUiaError(502, 'WINDOWS_UIA_FOREIGN_PROCESS_DATA');
    }
    return { visited: result.visited, truncated: result.truncated,
      nodes: result.nodes.map(({ processId: _processId, ...node }) => node) };
  }

  approveAction(projectId: string, targetId: string, action: unknown): { approvalId: string; expiresInSeconds: number } {
    this.ensureSupported();
    if (!/^[0-9a-f-]{36}$/i.test(targetId)) throw new WindowsUiaError(400, 'WINDOWS_UIA_TARGET_INVALID');
    if (!Value.Check(windowsUiaActionSchema, action) || !validActionValue(action)) {
      throw new WindowsUiaError(400, 'WINDOWS_UIA_ACTION_INVALID');
    }
    this.removeExpiredTargets();
    this.removeExpiredApprovals();
    const target = this.targets.get(targetId);
    if (!target || target.projectId !== projectId) throw new WindowsUiaError(404, 'WINDOWS_UIA_TARGET_NOT_FOUND');
    for (const [id, approval] of this.approvals) if (approval.projectId === projectId && approval.targetId === targetId) {
      this.approvals.delete(id);
      this.auditBestEffort({ projectId, action: approval.action.kind, outcome: 'revoked' });
    }
    const approvalId = randomUUID();
    const expiresAt = this.now() + ACTION_APPROVAL_LIFETIME_MS;
    this.approvals.set(approvalId, { projectId, targetId, target: { ...target.target }, action: structuredClone(action), expiresAt });
    while (this.approvals.size > MAX_ACTION_APPROVALS) {
      const oldest = this.approvals.keys().next().value as string | undefined;
      if (!oldest) break;
      this.approvals.delete(oldest);
    }
    try { this.auditRequired({ projectId, action: action.kind, outcome: 'approved' }); }
    catch (error) { this.approvals.delete(approvalId); throw error; }
    return { approvalId, expiresInSeconds: ACTION_APPROVAL_LIFETIME_MS / 1000 };
  }

  revokeAction(projectId: string, approvalId: string): boolean {
    if (!/^[0-9a-f-]{36}$/i.test(approvalId)) throw new WindowsUiaError(400, 'WINDOWS_UIA_APPROVAL_INVALID');
    const approval = this.approvals.get(approvalId);
    if (!approval || approval.projectId !== projectId) return false;
    this.approvals.delete(approvalId);
    this.auditBestEffort({ projectId, action: approval.action.kind, outcome: 'revoked' });
    return true;
  }

  /** Explicit, short-lived and one-use authorization for a local screenshot of this exact window. */
  approveCapture(projectId: string, targetId: string): { approvalId: string; expiresInSeconds: number } {
    this.ensureSupported();
    if (!this.transport.capture) throw new WindowsUiaError(501, 'WINDOW_CAPTURE_UNAVAILABLE');
    if (!/^[0-9a-f-]{36}$/i.test(targetId)) throw new WindowsUiaError(400, 'WINDOWS_UIA_TARGET_INVALID');
    this.removeExpiredTargets();
    const target = this.targets.get(targetId);
    if (!target || target.projectId !== projectId) throw new WindowsUiaError(404, 'WINDOWS_UIA_TARGET_NOT_FOUND');
    for (const [id, approval] of this.captureApprovals) if (approval.projectId === projectId || approval.expiresAt <= this.now()) this.captureApprovals.delete(id);
    const approvalId = randomUUID();
    this.captureApprovals.set(approvalId, { projectId, targetId, target: { ...target.target }, expiresAt: this.now() + ACTION_APPROVAL_LIFETIME_MS });
    while (this.captureApprovals.size > MAX_ACTION_APPROVALS) this.captureApprovals.delete(this.captureApprovals.keys().next().value!);
    try { this.auditRequired({ projectId, action: 'capture', outcome: 'approved' }); }
    catch (error) { this.captureApprovals.delete(approvalId); throw error; }
    return { approvalId, expiresInSeconds: ACTION_APPROVAL_LIFETIME_MS / 1000 };
  }

  revokeCapture(projectId: string, approvalId: string): boolean {
    const approval = this.captureApprovals.get(approvalId);
    if (!approval || approval.projectId !== projectId) return false;
    this.captureApprovals.delete(approvalId);
    this.auditBestEffort({ projectId, action: 'capture', outcome: 'revoked' });
    return true;
  }

  async executeCapture(projectId: string, approvalId: string, signal?: AbortSignal): Promise<WindowsUiaCapture> {
    this.ensureSupported();
    const approval = this.captureApprovals.get(approvalId);
    if (!approval || approval.projectId !== projectId || approval.expiresAt <= this.now()) {
      throw new WindowsUiaError(403, 'WINDOWS_UIA_APPROVAL_INVALID');
    }
    this.captureApprovals.delete(approvalId);
    if (signal?.aborted) { this.auditBestEffort({ projectId, action: 'capture', outcome: 'cancelled' }); throw new WindowsUiaError(409, 'WINDOWS_UIA_CANCELLED'); }
    const target = this.targets.get(approval.targetId);
    if (!target || target.expiresAt <= this.now() || target.projectId !== projectId || !sameTarget(target.target, approval.target)) {
      throw new WindowsUiaError(409, 'WINDOWS_UIA_ACTION_TARGET_CHANGED');
    }
    try {
      if (!this.transport.capture) throw new WindowsUiaError(501, 'WINDOW_CAPTURE_UNAVAILABLE');
      const value = await this.runOperation(projectId, 'capture', signal, activeSignal => this.transport.capture!(approval.target, activeSignal));
      if (signal?.aborted) throw new WindowsUiaError(409, 'WINDOWS_UIA_CANCELLED');
      if (!Value.Check(captureSchema, value) || !validCapturePng(value as WindowsUiaCapture)) throw new WindowsUiaError(502, 'WINDOW_CAPTURE_INVALID_RESPONSE');
      this.auditRequired({ projectId, action: 'capture', outcome: 'succeeded' });
      return value as WindowsUiaCapture;
    } catch (error) {
      this.auditBestEffort({ projectId, action: 'capture', outcome: signal?.aborted || error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_CANCELLED' ? 'cancelled' : 'failed' });
      if (error instanceof WindowsUiaError && error.code === 'UIA_ACTION_FOREGROUND_TIMEOUT') {
        throw new WindowsUiaError(409, 'WINDOWS_UIA_ACTION_FOREGROUND_TIMEOUT');
      }
      throw error;
    }
  }

  async executeAction(projectId: string, approvalId: string, signal?: AbortSignal): Promise<NativeActionResult> {
    this.ensureSupported();
    if (!/^[0-9a-f-]{36}$/i.test(approvalId)) throw new WindowsUiaError(403, 'WINDOWS_UIA_APPROVAL_INVALID');
    this.removeExpiredApprovals();
    const approval = this.approvals.get(approvalId);
    if (!approval || approval.projectId !== projectId || approval.expiresAt <= this.now()) {
      throw new WindowsUiaError(403, 'WINDOWS_UIA_APPROVAL_INVALID');
    }
    // Consume before dispatch so cancellation/retry cannot replay a possibly applied side effect.
    this.approvals.delete(approvalId);
    if (signal?.aborted) {
      this.auditBestEffort({ projectId, action: approval.action.kind, outcome: 'cancelled' });
      throw new WindowsUiaError(409, 'WINDOWS_UIA_CANCELLED');
    }
    const target = this.targets.get(approval.targetId);
    if (!target || target.projectId !== projectId || !sameTarget(target.target, approval.target)) {
      throw new WindowsUiaError(409, 'WINDOWS_UIA_ACTION_TARGET_CHANGED');
    }
    try {
      const value = await this.runOperation(projectId, 'action', signal, activeSignal => this.transport.act(approval.target, approval.action, activeSignal));
      const resultSchema = Type.Object({ kind: Type.Union([Type.Literal('set-value'), Type.Literal('invoke'), Type.Literal('toggle'), Type.Literal('select')]), performed: Type.Literal(true) }, { additionalProperties: false });
      if (!Value.Check(resultSchema, value) || value.kind !== approval.action.kind) {
        throw new WindowsUiaError(502, 'WINDOWS_UIA_ACTION_OUTCOME_UNKNOWN');
      }
      try { this.auditRequired({ projectId, action: approval.action.kind, outcome: 'succeeded' }); }
      catch { throw new WindowsUiaError(409, 'WINDOWS_UIA_ACTION_OUTCOME_UNKNOWN'); }
      return value as NativeActionResult;
    } catch (error) {
      if (error instanceof WindowsUiaError && ['WINDOWS_UIA_ACTION_OUTCOME_UNKNOWN', 'UIA_ACTION_OUTCOME_UNKNOWN'].includes(error.code)) {
        this.auditBestEffort({ projectId, action: approval.action.kind, outcome: 'outcome-unknown' });
        throw new WindowsUiaError(409, 'WINDOWS_UIA_ACTION_OUTCOME_UNKNOWN');
      }
      if (error instanceof WindowsUiaError && error.code === 'UIA_ACTION_FOREGROUND_TIMEOUT') {
        this.auditBestEffort({ projectId, action: approval.action.kind, outcome: 'failed' });
        throw new WindowsUiaError(409, 'WINDOWS_UIA_ACTION_FOREGROUND_TIMEOUT');
      }
      const unknown = signal?.aborted || (error instanceof WindowsUiaError && ['WINDOWS_UIA_TIMEOUT', 'WINDOWS_UIA_CANCELLED'].includes(error.code)) ||
        (error instanceof WindowsUiaError && ['WINDOWS_UIA_UNAVAILABLE', 'WINDOWS_UIA_WORKER_FAILED', 'WINDOWS_UIA_INVALID_RESPONSE', 'WINDOWS_UIA_OUTPUT_LIMIT_EXCEEDED'].includes(error.code));
      this.auditBestEffort({ projectId, action: approval.action.kind, outcome: unknown ? 'outcome-unknown' : 'failed' });
      if (unknown) throw new WindowsUiaError(409, 'WINDOWS_UIA_ACTION_OUTCOME_UNKNOWN');
      throw error;
    }
  }

  dispose(): void {
    for (const operation of this.active) operation.controller.abort();
    this.targets.clear(); this.approvals.clear(); this.captureApprovals.clear();
  }

  status(): { available: boolean; reason?: string; actionApprovalRequired: true; interactiveSessionRequired: true } {
    const available = this.platform === 'win32' && (this.transport.available?.() ?? true);
    return available
      ? { available: true, actionApprovalRequired: true, interactiveSessionRequired: true }
      : { available: false, reason: this.platform === 'win32' ? 'WINDOWS_UIA_UNAVAILABLE' : 'WINDOWS_UIA_UNSUPPORTED', actionApprovalRequired: true, interactiveSessionRequired: true };
  }

  private ensureSupported(): void {
    if (this.platform !== 'win32') throw new WindowsUiaError(501, 'WINDOWS_UIA_UNSUPPORTED');
  }

  private removeExpiredTargets(): void {
    const now = this.now();
    for (const [id, record] of this.targets) if (record.expiresAt <= now) this.targets.delete(id);
  }

  private removeExpiredApprovals(): void {
    const now = this.now();
    for (const [id, approval] of this.approvals) if (approval.expiresAt <= now) this.approvals.delete(id);
  }

  private trimTargets(): void {
    while (this.targets.size > MAX_TARGETS) {
      const oldest = this.targets.keys().next().value as string | undefined;
      if (!oldest) break;
      this.targets.delete(oldest);
    }
  }
}

type WorkerRequest = {
  protocol: 1;
  capability: string;
  operation: 'enumerate' | 'inspect' | 'act' | 'capture';
  target?: NativeTarget;
  action?: WindowsUiaAction;
};

type WorkerReply = {
  protocol: number;
  capability: string;
  operation: string;
  result?: unknown;
  error?: string;
};

const safeNativeErrors = new Set([
  'INVALID_REQUEST', 'REQUEST_TOO_LARGE', 'WINDOWS_UIA_UNSUPPORTED', 'INVALID_OPERATION', 'INVALID_TARGET',
  'INTERACTIVE_SESSION_UNAVAILABLE', 'INTERACTIVE_SESSION_LOCKED', 'INTERACTIVE_DESKTOP_UNAVAILABLE',
  'INTERACTIVE_DESKTOP_LOCKED', 'WINDOW_ENUMERATION_FAILED', 'WINDOW_NOT_AVAILABLE', 'WINDOW_NOT_ALLOWED',
  'WINDOW_SESSION_UNAVAILABLE', 'WINDOW_SESSION_MISMATCH', 'WINDOW_PROCESS_UNAVAILABLE', 'WINDOW_IDENTITY_UNAVAILABLE',
  'WINDOW_TOKEN_UNAVAILABLE', 'WINDOW_TOKEN_OPEN_FAILED', 'WINDOW_TOKEN_USER_INFO_FAILED', 'WINDOW_TOKEN_ELEVATION_FAILED',
  'WINDOW_TOKEN_INTEGRITY_FAILED', 'WINDOW_TOKEN_UIACCESS_FAILED', 'WINDOW_TOKEN_COMPARE_FAILED', 'WINDOW_TOKEN_INFO_SIZE_INVALID',
  'WINDOW_USER_MISMATCH',
  'WINDOW_IDENTITY_CHANGED', 'WINDOW_PROTECTED', 'WINDOW_PROTECTION_UNKNOWN', 'ELEVATED_WINDOW_BLOCKED',
  'UIA_UNAVAILABLE', 'UIA_COM_UNAVAILABLE', 'UIA_WALKER_UNAVAILABLE', 'UIA_ELEMENT_UNAVAILABLE', 'UIA_TREE_UNAVAILABLE', 'UIA_PROCESS_ID_UNAVAILABLE',
  'UIA_DEADLINE_EXCEEDED', 'UIA_OUTPUT_LIMIT_EXCEEDED',
  'UIA_MEMORY_LIMIT_UNAVAILABLE',
  'AUTH_CHANNEL_UNAVAILABLE', 'AUTHENTICATION_FAILED',
  'FOREGROUND_WINDOW_MISMATCH', 'UIA_ACTION_WINDOW_NOT_ALLOWED', 'UIA_ACTION_ELEMENT_NOT_FOUND', 'UIA_ACTION_SELECTOR_AMBIGUOUS',
  'UIA_ACTION_NOT_SUPPORTED', 'UIA_ACTION_ELEMENT_DISABLED', 'UIA_ACTION_VALUE_READ_ONLY', 'UIA_ACTION_FAILED',
  'UIA_ACTION_OUTCOME_UNKNOWN', 'UIA_ACTION_FOREGROUND_TIMEOUT', 'UIA_PASSWORD_CONTROL_BLOCKED', 'UIA_ACTION_STATE_CHANGED',
  'WINDOW_CAPTURE_PROTECTION_UNKNOWN', 'WINDOW_CAPTURE_DPI_UNAVAILABLE', 'WINDOW_CAPTURE_SIZE_INVALID',
  'WINDOW_CAPTURE_UNAVAILABLE', 'WINDOW_CAPTURE_ENCODING_FAILED',
]);

export class WindowsUiaSidecarTransport implements WindowsUiaTransport {
  private readonly executablePath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'native', 'windows-uia', 'target', 'release', SIDECAR_FILE);

  available(): boolean { return process.platform === 'win32' && existsSync(this.executablePath); }
  enumerate(signal?: AbortSignal): Promise<unknown> { return this.run({ protocol: 1, capability: '', operation: 'enumerate' }, signal); }
  inspect(target: NativeTarget, signal?: AbortSignal): Promise<unknown> { return this.run({ protocol: 1, capability: '', operation: 'inspect', target }, signal); }
  act(target: NativeTarget, action: WindowsUiaAction, signal?: AbortSignal): Promise<unknown> { return this.run({ protocol: 1, capability: '', operation: 'act', target, action }, signal); }
  capture(target: NativeTarget, signal?: AbortSignal): Promise<unknown> { return this.run({ protocol: 1, capability: '', operation: 'capture', target }, signal); }

  private async run(input: WorkerRequest, signal?: AbortSignal): Promise<unknown> {
    if (process.platform !== 'win32') return Promise.reject(new WindowsUiaError(501, 'WINDOWS_UIA_UNSUPPORTED'));
    if (signal?.aborted) return Promise.reject(new WindowsUiaError(409, 'WINDOWS_UIA_CANCELLED'));
    const privateKey = randomBytes(32);
    const authPipe = `\\\\.\\pipe\\echa-windows-uia-${randomBytes(24).toString('hex')}`;
    let authServer: Server;
    try { authServer = await createPrivateAuthPipe(authPipe, privateKey); }
    catch { return Promise.reject(new WindowsUiaError(503, 'WINDOWS_UIA_UNAVAILABLE')); }
    const request: WorkerRequest = { ...input, capability: privateKey.toString('hex') };
    const bytes = Buffer.from(`${JSON.stringify(request)}\n`, 'utf8');
    if (bytes.byteLength > MAX_NATIVE_REQUEST_BYTES) {
      authServer.close();
      return Promise.reject(new WindowsUiaError(400, 'WINDOWS_UIA_REQUEST_TOO_LARGE'));
    }
    return new Promise((resolvePromise, rejectPromise) => {
      let child: ChildProcessByStdio<Writable, Readable, null>;
      try {
        child = spawn(this.executablePath, [], {
          cwd: dirname(this.executablePath),
          windowsHide: true,
          shell: false,
          windowsVerbatimArguments: false,
          env: { ...safeChildEnvironment(), ECHA_UIA_AUTH_PIPE: authPipe },
          stdio: ['pipe', 'pipe', 'ignore'],
        });
      } catch {
        authServer.close();
        rejectPromise(new WindowsUiaError(503, 'WINDOWS_UIA_UNAVAILABLE'));
        return;
      }

      let stdout = Buffer.alloc(0);
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        authServer.close();
      };
      const fail = (error: WindowsUiaError, terminate = false) => {
        if (settled) return;
        settled = true;
        cleanup();
        // Keep the transport promise (and therefore admission) pending until
        // the owned worker closes or the bounded cleanup deadline expires.
        if (terminate) void terminateOwnedChild(child).then(() => rejectPromise(error));
        else rejectPromise(error);
      };
      const onAbort = () => fail(new WindowsUiaError(409, 'WINDOWS_UIA_CANCELLED'), true);
      const timer = setTimeout(() => fail(new WindowsUiaError(504, 'WINDOWS_UIA_TIMEOUT'), true), input.operation === 'act' || input.operation === 'capture' ? 18_000 : 7_000);
      timer.unref();
      // Register error handlers before observing cancellation, including the
      // race where spawn failed while the private pipe was being opened.
      child.on('error', () => fail(new WindowsUiaError(503, 'WINDOWS_UIA_UNAVAILABLE'), true));
      child.stdin.on('error', () => fail(new WindowsUiaError(503, 'WINDOWS_UIA_UNAVAILABLE'), true));
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
      if (settled) return;
      child.stdout.on('data', (chunk: Buffer | string) => {
        if (settled) return;
        const bytesChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (stdout.byteLength + bytesChunk.byteLength > (input.operation === 'capture' ? MAX_CAPTURE_RESPONSE_BYTES : MAX_NATIVE_RESPONSE_BYTES)) {
          fail(new WindowsUiaError(502, 'WINDOWS_UIA_OUTPUT_LIMIT_EXCEEDED'), true);
          return;
        }
        stdout = Buffer.concat([stdout, bytesChunk]);
      });
      child.on('close', code => {
        if (settled) return;
        cleanup();
        settled = true;
        if (signal?.aborted) { rejectPromise(new WindowsUiaError(409, 'WINDOWS_UIA_CANCELLED')); return; }
        if (code !== 0 || stdout.length < 2 || stdout[stdout.length - 1] !== 10) { rejectPromise(new WindowsUiaError(502, 'WINDOWS_UIA_WORKER_FAILED')); return; }
        const line = stdout.subarray(0, -1).toString('utf8');
        if (!line || line.includes('\n') || line.includes('\r')) { rejectPromise(new WindowsUiaError(502, 'WINDOWS_UIA_INVALID_RESPONSE')); return; }
        let response: WorkerReply;
        try { response = JSON.parse(line) as WorkerReply; }
        catch { rejectPromise(new WindowsUiaError(502, 'WINDOWS_UIA_INVALID_RESPONSE')); return; }
        if (response.protocol !== 1 || response.capability !== request.capability || response.operation !== request.operation) {
          rejectPromise(new WindowsUiaError(502, 'WINDOWS_UIA_INVALID_RESPONSE'));
          return;
        }
        if (typeof response.error === 'string') {
          const code = safeNativeErrors.has(response.error) ? response.error : 'WINDOWS_UIA_WORKER_FAILED';
          const status = code === 'ELEVATED_WINDOW_BLOCKED' || code === 'WINDOW_PROTECTED' || code === 'WINDOW_NOT_ALLOWED' ||
            code === 'WINDOW_SESSION_MISMATCH' || code === 'WINDOW_USER_MISMATCH' || code === 'WINDOW_PROCESS_UNAVAILABLE' ||
            code.startsWith('WINDOW_TOKEN_') ? 403
            : code === 'WINDOWS_UIA_UNSUPPORTED' ? 501
              : code === 'UIA_DEADLINE_EXCEEDED' ? 504
                : code === 'UIA_MEMORY_LIMIT_UNAVAILABLE' ? 503 : 409;
          rejectPromise(new WindowsUiaError(status, code));
          return;
        }
        if (!Object.hasOwn(response, 'result')) { rejectPromise(new WindowsUiaError(502, 'WINDOWS_UIA_INVALID_RESPONSE')); return; }
        resolvePromise(response.result);
      });
      child.stdin.end(bytes);
    });
  }
}

function validActionValue(action: WindowsUiaAction): boolean {
  if (!/^[^\0\r\n]{0,128}$/.test(action.automationId) || !/^[^\0\r\n]{0,128}$/.test(action.expectedName)) return false;
  if (![action.expectedBounds.left, action.expectedBounds.top, action.expectedBounds.right, action.expectedBounds.bottom].every(Number.isInteger) ||
      action.expectedBounds.right <= action.expectedBounds.left || action.expectedBounds.bottom <= action.expectedBounds.top) return false;
  return action.kind !== 'set-value' || (action.value.length <= 4096 && !action.value.includes('\0'));
}

async function createPrivateAuthPipe(pipeName: string, key: Buffer): Promise<Server> {
  let delivered = false;
  const server = createServer(socket => {
    if (delivered) { socket.destroy(); return; }
    delivered = true;
    socket.end(key);
  });
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const onError = (error: Error) => { server.removeListener('listening', onListening); rejectPromise(error); };
    const onListening = () => { server.removeListener('error', onError); resolvePromise(); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(pipeName);
  });
  return server;
}

function sameTarget(left: NativeTarget, right: NativeTarget): boolean {
  return left.hwnd === right.hwnd && left.process_id === right.process_id && left.creation_time === right.creation_time && left.session_id === right.session_id;
}

function safeChildEnvironment(): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']) {
    const value = process.env[key];
    if (value && value.length < 4096 && !/[\0\r\n]/.test(value)) result[key] = value;
  }
  return result;
}
