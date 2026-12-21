import { open, lstat, opendir, realpath, readdir } from 'node:fs/promises';
import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path';

export type ProjectSkillMetadata = {
  name: string;
  description: string;
  version: string;
  activationKeywords: string[];
};

export type ProjectSkillResourceKind = 'reference' | 'template' | 'example';

export type ProjectSkillResourceDescriptor = {
  /** Relative POSIX-style path. Contents remain unloaded until explicitly requested. */
  path: string;
  kind: ProjectSkillResourceKind;
  bytes: number;
};

export type LoadedSkillResource = ProjectSkillResourceDescriptor & { content: string };

/** A selected instruction pack. Scripts are never executed by this registry. */
export type LoadedProjectSkill = ProjectSkillMetadata & {
  instructions: string;
  scriptExecutionAvailable: false;
  additionalResourceLoadingAvailable: true;
  resourceManifest: ProjectSkillResourceDescriptor[];
  resourceManifestTruncated: boolean;
};

export type SkillLimits = {
  maxSkills: number;
  maxMetadataBytes: number;
  maxSkillFileBytes: number;
  maxInstructionBytes: number;
  maxObjectiveChars: number;
  maxActivationKeywords: number;
  maxResourceFiles: number;
  maxResourceEntries: number;
  maxResourceDepth: number;
  maxResourceFileBytes: number;
  maxResourceAggregateBytes: number;
  maxResourceLoadFiles: number;
};

const DEFAULT_LIMITS: SkillLimits = {
  maxSkills: 64,
  maxMetadataBytes: 8_192,
  maxSkillFileBytes: 131_072,
  maxInstructionBytes: 24_576,
  maxObjectiveChars: 16_000,
  maxActivationKeywords: 32,
  maxResourceFiles: 24,
  maxResourceEntries: 384,
  maxResourceDepth: 4,
  maxResourceFileBytes: 32_768,
  maxResourceAggregateBytes: 49_152,
  maxResourceLoadFiles: 8
};

const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const STOP_WORDS = new Set(['a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'is', 'it', 'of', 'on', 'or', 'the', 'to', 'use', 'when', 'with', 'you']);

type Candidate = ProjectSkillMetadata & { directory: string };
type ParsedMetadata = ProjectSkillMetadata & { frontMatterEnd: number };
type MetadataList = 'activation-keywords' | 'allowed-tools';
type FileIdentity = { dev: string; ino: string; size: number; nlink: number; mtimeMs: number; ctimeMs: number };
type IndexedResource = ProjectSkillResourceDescriptor & { filePath: string; identity: FileIdentity };
type SelectedSkillState = { directory: string; resources: Map<string, IndexedResource> };
type ResourceLoadState = { reservedBytes: number; pending: Set<string>; loaded: Set<string> };

const RESOURCE_DIRECTORY_KIND: Record<string, ProjectSkillResourceKind> = {
  references: 'reference',
  templates: 'template',
  examples: 'example'
};
const RESOURCE_TEXT_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.xml', '.csv', '.tsv', '.html', '.htm']);

function within(parent: string, target: string): boolean {
  const rel = relative(parent, target);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function decodeUtf8(bytes: Buffer): string | undefined {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return undefined; }
}

function metadataPrefix(bytes: Buffer): Buffer {
  const endings = ['\n---\r\n', '\r\n---\r\n', '\n---\n', '\r\n---\n'].map(value => Buffer.from(value, 'ascii'));
  let end = -1;
  let endingLength = 0;
  for (const ending of endings) {
    const index = bytes.indexOf(ending);
    if (index >= 0 && (end < 0 || index < end)) { end = index; endingLength = ending.length; }
  }
  return end < 0 ? bytes : bytes.subarray(0, end + endingLength);
}

function scalar(raw: string): string | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  if (value.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === 'string' ? parsed : undefined;
    } catch { return undefined; }
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) return undefined;
    return value.slice(1, -1).replace(/''/g, "'");
  }
  if (/[\r\n\0]/.test(value)) return undefined;
  return value;
}

function parseKeywordList(raw: string, blockValues: string[], maximum: number): string[] | undefined {
  const values = raw.trim() ? (() => {
    const content = raw.trim();
    if (!content.startsWith('[') || !content.endsWith(']')) return undefined;
    const inner = content.slice(1, -1).trim();
    if (!inner) return [];
    const parts: string[] = [];
    let current = '';
    let quote: '"' | "'" | undefined;
    for (let index = 0; index < inner.length; index++) {
      const character = inner[index]!;
      if (quote === '"' && character === '\\') {
        current += character;
        if (index + 1 < inner.length) current += inner[++index]!;
        continue;
      }
      if ((character === '"' || character === "'") && (!quote || quote === character)) {
        quote = quote ? undefined : character;
        current += character;
        continue;
      }
      if (character === ',' && !quote) { parts.push(current.trim()); current = ''; }
      else current += character;
    }
    if (quote) return undefined;
    parts.push(current.trim());
    const parsed = parts.map(scalar);
    return parsed.every((item): item is string => typeof item === 'string') ? parsed : undefined;
  })() : blockValues;
  if (!values || values.length > maximum) return undefined;
  const normalized = values.map(value => value.trim()).filter(Boolean);
  if (normalized.some(value => value.length > 100 || /[\0\r\n]/.test(value))) return undefined;
  return [...new Set(normalized.map(value => value.normalize('NFKC').toLocaleLowerCase('en-US')))];
}

function validInertMetadata(raw: string): boolean {
  const value = raw.trim();
  if (!value || value.length > 512) return false;
  if (!value.startsWith('{')) return scalar(value) !== undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const entries = Object.entries(parsed as Record<string, unknown>);
    return entries.length <= 32 && entries.every(([key, item]) => /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(key) &&
      typeof item === 'string' && item.length <= 256 && !/[\0\r\n]/.test(item));
  } catch { return false; }
}

function parseMetadata(fileText: string, maxMetadataBytes: number, maxActivationKeywords: number): ParsedMetadata | undefined {
  const opening = /^---\r?\n/.exec(fileText);
  if (!opening) return undefined;
  const start = opening[0].length;
  const closing = /\r?\n---(?:\r?\n|$)/g;
  closing.lastIndex = start;
  const match = closing.exec(fileText);
  if (!match || Buffer.byteLength(fileText.slice(0, match.index + match[0].length), 'utf8') > maxMetadataBytes) return undefined;
  const content = fileText.slice(start, match.index);
  const lines = content.split(/\r?\n/);
  const fields = new Map<string, string>();
  const activationBlock: string[] = [];
  const descriptionBlock: string[] = [];
  let collectingList: MetadataList | undefined;
  let collectingMetadataMap = false;
  let descriptionBlockStyle: '>' | '|' | undefined;
  let metadataEntries = 0;
  for (const line of lines) {
    if (descriptionBlockStyle) {
      if (!line.trim()) { descriptionBlock.push(''); continue; }
      if (/^\s{2,}/.test(line)) { descriptionBlock.push(line.replace(/^\s{2}/, '')); continue; }
      descriptionBlockStyle = undefined;
    }
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const listItem = /^\s+-\s+(.+?)\s*$/.exec(line);
    if (collectingList && listItem) {
      const value = scalar(listItem[1]!);
      if (!value || value.length > 256) return undefined;
      if (collectingList === 'activation-keywords') activationBlock.push(value);
      continue;
    }
    collectingList = undefined;
    if (collectingMetadataMap && /^\s{2,}\S/.test(line)) {
      const item = /^\s{2,}([a-zA-Z][a-zA-Z0-9_-]{0,63}):\s*(.+?)\s*$/.exec(line);
      const itemValue = item ? scalar(item[2]!) : undefined;
      if (!item || !itemValue || itemValue.length > 256 || ++metadataEntries > 32) return undefined;
      continue;
    }
    collectingMetadataMap = false;
    const field = /^([a-z][a-z0-9-]*):(?:\s*(.*))?$/.exec(line);
    if (!field) return undefined;
    const key = field[1]!;
    const value = field[2] ?? '';
    if (fields.has(key)) return undefined;
    if (!['name', 'description', 'version', 'activation', 'activation-keywords', 'license', 'compatibility', 'metadata', 'allowed-tools'].includes(key)) return undefined;
    if (key === 'description' && /^(?:>|\|)[+-]?$/.test(value.trim())) {
      fields.set(key, value.trim());
      descriptionBlockStyle = value.trim()[0] as '>' | '|';
      continue;
    }
    if (key === 'metadata') {
      if (value.trim()) {
        if (!validInertMetadata(value)) return undefined;
        fields.set(key, value);
      } else {
        collectingMetadataMap = true;
        fields.set(key, '');
      }
      continue;
    }
    if (key === 'license' || key === 'compatibility') {
      const inertValue = scalar(value);
      if (!inertValue || inertValue.length > 512) return undefined;
      fields.set(key, value);
      continue;
    }
    if (key === 'allowed-tools' && value.trim()) {
      const allowedTools = scalar(value);
      if (!allowedTools || allowedTools.length > 512) return undefined;
      fields.set(key, value);
      continue;
    }
    if ((key === 'activation-keywords' || key === 'allowed-tools') && !value.trim()) {
      collectingList = key;
      fields.set(key, '');
      continue;
    }
    fields.set(key, value);
  }
  const name = scalar(fields.get('name') ?? '');
  const rawDescription = fields.get('description') ?? '';
  const descriptionMarker = /^(>|\|)[+-]?$/.exec(rawDescription.trim())?.[1];
  const description = descriptionMarker
    ? (descriptionMarker === '|' ? descriptionBlock.join('\n') : descriptionBlock.reduce((text, line, index) =>
      text + line + (index === descriptionBlock.length - 1 ? '' : line === '' || descriptionBlock[index + 1] === '' ? '\n' : ' '), '')).trim()
    : scalar(rawDescription);
  const version = scalar(fields.get('version') ?? '0.0.0');
  const activation = scalar(fields.get('activation') ?? '');
  if (!name || !SKILL_NAME.test(name) || !description || description.length > 512 || !version || version.length > 128 || !parseVersion(version)) return undefined;
  const keywordRaw = fields.get('activation-keywords');
  const activationKeywords = keywordRaw === undefined ? [] : parseKeywordList(keywordRaw, activationBlock, maxActivationKeywords);
  if (!activationKeywords) return undefined;
  return {
    name,
    description,
    version,
    activationKeywords: activationKeywords.length ? activationKeywords : (activation && activation.length <= 512 ? [activation] : []),
    frontMatterEnd: match.index + match[0].length
  };
}

/** Validate an authored SKILL.md with the same parser and limits used during discovery. */
export function validateAuthoredSkill(name: string, content: string): boolean {
  if (!SKILL_NAME.test(name) || typeof content !== 'string' || content.includes('\0') ||
      Buffer.byteLength(content, 'utf8') > DEFAULT_LIMITS.maxSkillFileBytes) return false;
  const metadata = parseMetadata(content, DEFAULT_LIMITS.maxMetadataBytes, DEFAULT_LIMITS.maxActivationKeywords);
  if (!metadata || metadata.name !== name) return false;
  const instructions = content.slice(metadata.frontMatterEnd).trim();
  return !!instructions && Buffer.byteLength(instructions, 'utf8') <= DEFAULT_LIMITS.maxInstructionBytes;
}

function parseVersion(value: string): RegExpExecArray & { prerelease?: string } | undefined {
  const match = SEMVER.exec(value);
  if (!match) return undefined;
  const prerelease = match[4];
  if (prerelease?.split('.').some(part => /^\d+$/.test(part) && part.length > 1 && part.startsWith('0'))) return undefined;
  const result = match as RegExpExecArray & { prerelease?: string };
  result.prerelease = prerelease;
  return result;
}

export function compareSkillVersions(left: string, right: string): number {
  const leftMatch = parseVersion(left)!;
  const rightMatch = parseVersion(right)!;
  for (const index of [1, 2, 3]) {
    const leftNumber = BigInt(leftMatch[index]!);
    const rightNumber = BigInt(rightMatch[index]!);
    if (leftNumber !== rightNumber) return leftNumber < rightNumber ? -1 : 1;
  }
  const leftPrerelease = leftMatch.prerelease;
  const rightPrerelease = rightMatch.prerelease;
  if (leftPrerelease === rightPrerelease) return 0;
  if (!leftPrerelease) return 1;
  if (!rightPrerelease) return -1;
  const leftParts = leftPrerelease.split('.');
  const rightParts = rightPrerelease.split('.');
  for (let index = 0; index < Math.min(leftParts.length, rightParts.length); index++) {
    const leftPart = leftParts[index]!;
    const rightPart = rightParts[index]!;
    if (leftPart === rightPart) continue;
    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric) return BigInt(leftPart) < BigInt(rightPart) ? -1 : 1;
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    return leftPart < rightPart ? -1 : 1;
  }
  return Math.sign(leftParts.length - rightParts.length);
}

function tokens(value: string): Set<string> {
  return new Set(value.normalize('NFKC').toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]{2,}/gu)?.filter(token => !STOP_WORDS.has(token)) ?? []);
}

export function scoreSkillObjective(candidate: ProjectSkillMetadata, objective: string): number {
  const objectiveTokens = tokens(objective);
  if (candidate.activationKeywords.length) {
    let score = 0;
    for (const keyword of candidate.activationKeywords) {
      const keywordTokens = tokens(keyword);
      if (keywordTokens.size && [...keywordTokens].every(token => objectiveTokens.has(token))) score += keywordTokens.size + 2;
    }
    return score;
  }
  const descriptionTokens = tokens(`${candidate.name.replaceAll('-', ' ')} ${candidate.description}`);
  let matches = 0;
  for (const token of descriptionTokens) if (objectiveTokens.has(token)) matches++;
  return matches >= 2 ? matches : 0;
}

function sameFile(left: FileIdentity, right: FileIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size && left.nlink === right.nlink &&
    left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

function fileIdentity(stats: Awaited<ReturnType<typeof lstat>>): FileIdentity {
  return { dev: String(stats.dev), ino: String(stats.ino), size: Number(stats.size), nlink: Number(stats.nlink),
    mtimeMs: Number(stats.mtimeMs), ctimeMs: Number(stats.ctimeMs) };
}

/**
 * Discovers bounded project-local metadata, then loads at most one matching instruction body.
 * Reference, template and example contents are loaded only by an explicit call to loadResources.
 * Script files are never exposed as loadable resources or executed by this registry.
 */
export class ProjectSkillRegistry {
  private readonly limits: SkillLimits;
  private readonly discovered = new WeakMap<ProjectSkillMetadata, { candidate: Candidate; root: string }>();
  private readonly selectedSkills = new WeakMap<LoadedProjectSkill, SelectedSkillState>();
  private readonly resourceLoadStates = new WeakMap<LoadedProjectSkill, ResourceLoadState>();

  constructor(private readonly workspaceRoot: string, limits: Partial<SkillLimits> = {}) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
  }

  async selectForObjective(objective: string, signal?: AbortSignal): Promise<LoadedProjectSkill | undefined> {
    signal?.throwIfAborted();
    if (typeof objective !== 'string' || !objective.trim() || objective.length > this.limits.maxObjectiveChars) return undefined;
    const candidates = await this.discoverMetadata(signal);
    const resolvedCandidates = this.resolveNameConflicts(candidates.map(item => this.discovered.get(item)!.candidate));
    const ranked = resolvedCandidates.map(candidate => ({ candidate, score: scoreSkillObjective(candidate, objective) }))
      .filter(item => item.score > 0)
      .sort((left, right) => right.score - left.score || (left.candidate.name < right.candidate.name ? -1 : left.candidate.name > right.candidate.name ? 1 : 0));
    const selected = candidates.find(item => this.discovered.get(item)?.candidate === ranked[0]?.candidate);
    return selected ? this.loadDiscovered(selected, signal) : undefined;
  }

  /** Read bounded frontmatter only. Returned handles are valid only with this registry. */
  async isEditableNamedSkill(name: string, signal?: AbortSignal): Promise<boolean> {
    if (!SKILL_NAME.test(name)) return false;
    const matches = (await this.discoverMetadata(signal)).filter(metadata => metadata.name === name);
    if (matches.length !== 1) return false;
    const candidate = this.discovered.get(matches[0]!)?.candidate;
    return !!candidate && basename(candidate.directory) === name;
  }

  async discoverMetadata(signal?: AbortSignal): Promise<ProjectSkillMetadata[]> {
    signal?.throwIfAborted();
    const workspace = await realpath(this.workspaceRoot).catch(() => undefined);
    if (!workspace) return [];
    const echaDirectory = resolve(workspace, '.echa');
    const skillRootPath = resolve(echaDirectory, 'skills');
    const echaStats = await lstat(echaDirectory).catch(() => undefined);
    if (!echaStats?.isDirectory() || echaStats.isSymbolicLink()) return [];
    const skillRootStats = await lstat(skillRootPath).catch(() => undefined);
    if (!skillRootStats?.isDirectory() || skillRootStats.isSymbolicLink()) return [];
    const skillRoot = await realpath(skillRootPath).catch(() => undefined);
    if (!skillRoot || !within(workspace, skillRoot)) return [];
    signal?.throwIfAborted();

    const entries = await readdir(skillRoot, { withFileTypes: true }).catch(() => []);
    if (entries.length > this.limits.maxSkills * 4) return [];
    const folders = entries.filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && SKILL_NAME.test(entry.name))
      .map(entry => entry.name).sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
    if (folders.length > this.limits.maxSkills) return [];
    const candidates: Candidate[] = [];
    for (const folder of folders) {
      signal?.throwIfAborted();
      const directoryPath = resolve(skillRoot, folder);
      const directoryStats = await lstat(directoryPath).catch(() => undefined);
      if (!directoryStats?.isDirectory() || directoryStats.isSymbolicLink()) continue;
      const directory = await realpath(directoryPath).catch(() => undefined);
      if (!directory || !within(skillRoot, directory)) continue;
      const filePath = resolve(directory, 'SKILL.md');
      const header = await this.readBounded(filePath, skillRoot, this.limits.maxSkillFileBytes, this.limits.maxMetadataBytes, signal, true);
      if (!header) continue;
      const metadata = parseMetadata(header, this.limits.maxMetadataBytes, this.limits.maxActivationKeywords);
      if (!metadata) continue;
      candidates.push({
        name: metadata.name,
        description: metadata.description,
        version: metadata.version,
        activationKeywords: metadata.activationKeywords,
        directory
      });
    }

    return candidates.map(candidate => {
      const metadata: ProjectSkillMetadata = { name: candidate.name, description: candidate.description, version: candidate.version,
        activationKeywords: [...candidate.activationKeywords] };
      this.discovered.set(metadata, { candidate, root: skillRoot });
      return metadata;
    });
  }

  /** Load one previously discovered skill, rechecking its metadata and file boundaries. */
  async loadDiscovered(metadata: ProjectSkillMetadata, signal?: AbortSignal): Promise<LoadedProjectSkill | undefined> {
    signal?.throwIfAborted();
    const discovered = this.discovered.get(metadata);
    if (!discovered) return undefined;
    const { candidate: selected, root: skillRoot } = discovered;
    signal?.throwIfAborted();
    const full = await this.readBounded(resolve(selected.directory, 'SKILL.md'), skillRoot, this.limits.maxSkillFileBytes,
      this.limits.maxSkillFileBytes, signal);
    if (!full) return undefined;
    const current = parseMetadata(full, this.limits.maxMetadataBytes, this.limits.maxActivationKeywords);
    if (!current || current.name !== selected.name || current.version !== selected.version ||
        current.description !== selected.description || current.activationKeywords.join('\0') !== selected.activationKeywords.join('\0')) return undefined;
    const instructions = full.slice(current.frontMatterEnd).trim();
    if (!instructions || Buffer.byteLength(instructions, 'utf8') > this.limits.maxInstructionBytes || instructions.includes('\0')) return undefined;
    const selectedSkill: LoadedProjectSkill = {
      name: selected.name,
      description: selected.description,
      version: selected.version,
      activationKeywords: selected.activationKeywords,
      instructions,
      scriptExecutionAvailable: false,
      additionalResourceLoadingAvailable: true,
      resourceManifest: [],
      resourceManifestTruncated: false
    };
    const indexed = await this.indexResources(selected.directory, signal);
    selectedSkill.resourceManifest = indexed.resources.map(({ path, kind, bytes }) => ({ path, kind, bytes }));
    selectedSkill.resourceManifestTruncated = indexed.truncated;
    this.selectedSkills.set(selectedSkill, { directory: selected.directory, resources: indexed.byPath });
    this.resourceLoadStates.set(selectedSkill, { reservedBytes: 0, pending: new Set(), loaded: new Set() });
    return selectedSkill;
  }

  /**
   * Load only explicitly selected text resources from the already selected skill.
   * Unknown paths, scripts, duplicate/pending reads and over-budget batches fail closed.
   */
  async loadResources(skill: LoadedProjectSkill, paths: string[], signal?: AbortSignal): Promise<LoadedSkillResource[] | undefined> {
    signal?.throwIfAborted();
    const selected = this.selectedSkills.get(skill);
    const state = this.resourceLoadStates.get(skill);
    if (!selected || !state || !Array.isArray(paths) || paths.length < 1 || paths.length > this.limits.maxResourceLoadFiles ||
        paths.some(path => typeof path !== 'string') || new Set(paths).size !== paths.length) return undefined;
    const resources = paths.map(path => selected.resources.get(path));
    if (resources.some((resource): resource is undefined => resource === undefined)) return undefined;
    const concrete = resources as IndexedResource[];
    if (concrete.some(resource => state.loaded.has(resource.path) || state.pending.has(resource.path))) return undefined;
    const batchBytes = concrete.reduce((sum, resource) => sum + resource.bytes, 0);
    if (!Number.isSafeInteger(batchBytes) || state.reservedBytes + batchBytes > this.limits.maxResourceAggregateBytes) return undefined;

    state.reservedBytes += batchBytes;
    for (const resource of concrete) state.pending.add(resource.path);
    let completed = false;
    try {
      const loaded: LoadedSkillResource[] = [];
      for (const resource of concrete) {
        signal?.throwIfAborted();
        const content = await this.readBounded(resource.filePath, selected.directory, this.limits.maxResourceFileBytes,
          this.limits.maxResourceFileBytes, signal, false, resource.identity);
        if (content === undefined || content.includes('\0') || Buffer.byteLength(content, 'utf8') !== resource.bytes) return undefined;
        loaded.push({ path: resource.path, kind: resource.kind, bytes: resource.bytes, content });
      }
      signal?.throwIfAborted();
      completed = true;
      return loaded;
    } finally {
      for (const resource of concrete) {
        state.pending.delete(resource.path);
        if (completed) state.loaded.add(resource.path);
      }
      if (!completed) state.reservedBytes -= batchBytes;
    }
  }

  async loadResource(skill: LoadedProjectSkill, path: string, signal?: AbortSignal): Promise<LoadedSkillResource | undefined> {
    const resources = await this.loadResources(skill, [path], signal);
    return resources?.[0];
  }

  private async indexResources(skillDirectory: string, signal?: AbortSignal): Promise<{ resources: IndexedResource[]; byPath: Map<string, IndexedResource>; truncated: boolean }> {
    const resources: IndexedResource[] = [];
    const byPath = new Map<string, IndexedResource>();
    let inspectedEntries = 0;
    let truncated = false;
    const visit = async (directoryPath: string, categoryName: string, depth: number): Promise<void> => {
      signal?.throwIfAborted();
      if (depth > this.limits.maxResourceDepth || resources.length >= this.limits.maxResourceFiles) {
        truncated = true;
        return;
      }
      const directory = await this.safeDirectory(directoryPath, skillDirectory);
      if (!directory) return;
      let handle: Awaited<ReturnType<typeof opendir>> | undefined;
      try {
        handle = await opendir(directory);
        for await (const entry of handle) {
          signal?.throwIfAborted();
          if (++inspectedEntries > this.limits.maxResourceEntries) { truncated = true; return; }
          if (entry.isSymbolicLink()) continue;
          const childPath = resolve(directory, entry.name);
          if (!within(skillDirectory, childPath)) continue;
          if (entry.isDirectory()) {
            if (depth >= this.limits.maxResourceDepth) { truncated = true; continue; }
            await visit(childPath, categoryName, depth + 1);
            if (resources.length >= this.limits.maxResourceFiles) { truncated = true; return; }
            continue;
          }
          if (!entry.isFile() || !RESOURCE_TEXT_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
          const relativeFile = relative(skillDirectory, childPath).split(sep).join('/');
          if (relativeFile.length > 512 || !relativeFile.startsWith(`${categoryName}/`)) continue;
          const identity = await this.inspectFile(childPath, skillDirectory);
          if (!identity || identity.size > this.limits.maxResourceFileBytes) continue;
          const resource: IndexedResource = {
            path: relativeFile,
            kind: RESOURCE_DIRECTORY_KIND[categoryName]!,
            bytes: identity.size,
            filePath: childPath,
            identity
          };
          resources.push(resource);
          byPath.set(resource.path, resource);
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        truncated = true;
      } finally { await handle?.close().catch(() => {}); }
    };

    for (const categoryName of Object.keys(RESOURCE_DIRECTORY_KIND)) {
      if (resources.length >= this.limits.maxResourceFiles || inspectedEntries > this.limits.maxResourceEntries) {
        truncated = true;
        break;
      }
      const categoryDirectory = resolve(skillDirectory, categoryName);
      const directory = await this.safeDirectory(categoryDirectory, skillDirectory);
      if (directory) await visit(directory, categoryName, 0);
    }
    resources.sort((left, right) => left.path.localeCompare(right.path));
    return { resources, byPath, truncated };
  }

  private async safeDirectory(directoryPath: string, allowedRoot: string): Promise<string | undefined> {
    const before = await lstat(directoryPath).catch(() => undefined);
    if (!before?.isDirectory() || before.isSymbolicLink()) return undefined;
    const canonical = await realpath(directoryPath).catch(() => undefined);
    if (!canonical || !within(allowedRoot, canonical)) return undefined;
    const after = await lstat(canonical).catch(() => undefined);
    if (!after?.isDirectory() || after.isSymbolicLink() || !sameFile(fileIdentity(before), fileIdentity(after))) return undefined;
    return canonical;
  }

  private async inspectFile(filePath: string, allowedRoot: string): Promise<FileIdentity | undefined> {
    const before = await lstat(filePath).catch(() => undefined);
    if (!before?.isFile() || before.isSymbolicLink() || before.nlink > 1 || before.size > this.limits.maxResourceFileBytes) return undefined;
    const canonical = await realpath(filePath).catch(() => undefined);
    if (!canonical || !within(allowedRoot, canonical)) return undefined;
    const after = await lstat(canonical).catch(() => undefined);
    if (!after?.isFile() || after.isSymbolicLink() || after.nlink > 1 || !sameFile(fileIdentity(before), fileIdentity(after))) return undefined;
    return fileIdentity(after);
  }

  private resolveNameConflicts(candidates: Candidate[]): Candidate[] {
    const grouped = new Map<string, Candidate[]>();
    for (const candidate of candidates) grouped.set(candidate.name, [...(grouped.get(candidate.name) ?? []), candidate]);
    const resolved: Candidate[] = [];
    for (const versions of grouped.values()) {
      const highest = versions.reduce((best, candidate) => compareSkillVersions(candidate.version, best.version) > 0 ? candidate : best);
      const newest = versions.filter(candidate => compareSkillVersions(candidate.version, highest.version) === 0);
      if (newest.length === 1) resolved.push(newest[0]!);
    }
    return resolved;
  }

  private async readBounded(filePath: string, allowedRoot: string, maxFileBytes: number, maxReadBytes: number,
    signal?: AbortSignal, frontmatterOnly = false, expectedIdentity?: FileIdentity): Promise<string | undefined> {
    signal?.throwIfAborted();
    const before = await lstat(filePath).catch(() => undefined);
    if (!before?.isFile() || before.isSymbolicLink() || before.nlink > 1 || before.size > maxFileBytes) return undefined;
    const canonicalBefore = await realpath(filePath).catch(() => undefined);
    if (!canonicalBefore || !within(allowedRoot, canonicalBefore)) return undefined;
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(filePath, 'r');
      signal?.throwIfAborted();
      const opened = await handle.stat();
      const canonicalAfter = await realpath(filePath).catch(() => undefined);
      const pathStats = canonicalAfter ? await lstat(canonicalAfter).catch(() => undefined) : undefined;
      if (!pathStats || !within(allowedRoot, canonicalAfter!) || !sameFile(fileIdentity(before), fileIdentity(opened)) ||
          !sameFile(fileIdentity(opened), fileIdentity(pathStats)) || (expectedIdentity && !sameFile(expectedIdentity, fileIdentity(opened))) ||
          !opened.isFile() || opened.nlink > 1 || opened.size > maxFileBytes) return undefined;
      const bytesToRead = Math.min(opened.size, maxReadBytes);
      const buffer = Buffer.alloc(bytesToRead);
      let offset = 0;
      while (offset < bytesToRead) {
        signal?.throwIfAborted();
        const result = await handle.read(buffer, offset, bytesToRead - offset, offset);
        if (!result.bytesRead) break;
        offset += result.bytesRead;
      }
      const openedAfterRead = await handle.stat();
      signal?.throwIfAborted();
      if (offset !== bytesToRead || !sameFile(fileIdentity(opened), fileIdentity(openedAfterRead))) return undefined;
      const bytes = buffer.subarray(0, offset);
      return decodeUtf8(frontmatterOnly ? metadataPrefix(bytes) : bytes);
    } catch (error) {
      if (signal?.aborted) throw error;
      return undefined;
    } finally { await handle?.close().catch(() => {}); }
  }
}
