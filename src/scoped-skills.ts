import type { ProjectPlugin } from './storage.js';
import { configuredSkillInstructions } from './plugin-skill.js';
import { compareSkillVersions, ProjectSkillRegistry, scoreSkillObjective, type LoadedProjectSkill, type ProjectSkillMetadata } from './skills.js';

export type SkillScope = 'project' | 'user' | 'plugin';
export type ScopedSkillMetadata = ProjectSkillMetadata & { scope: SkillScope; sourceId: string };
export type ScopedSkill = LoadedProjectSkill & { scope: SkillScope; sourceId: string };
type Entry = { metadata: ScopedSkillMetadata; load: (signal?: AbortSignal) => Promise<LoadedProjectSkill | undefined>; registry?: ProjectSkillRegistry };

/** Resolve a project-bound catalog from explicitly authorized roots and currently granted plugins.
 * The caller owns root authorization and supplies a live project-plugin lookup for revocation checks.
 */
export class ScopedSkillRegistry {
  private readonly entries = new WeakMap<ScopedSkillMetadata, Entry>();
  private readonly loaded = new WeakMap<ScopedSkill, { registry: ProjectSkillRegistry; skill: LoadedProjectSkill }>();
  private readonly selectedEntries = new WeakMap<ScopedSkill, Entry>();
  constructor(private readonly options: {
    projectId: string; projectRoot?: string; userRoot?: string;
    listPlugins: () => ProjectPlugin[]; getPlugin: (id: string) => ProjectPlugin | undefined;
  }) {}

  async discover(signal?: AbortSignal): Promise<ScopedSkillMetadata[]> {
    signal?.throwIfAborted();
    const entries: Entry[] = [];
    for (const [scope, root] of [['project', this.options.projectRoot], ['user', this.options.userRoot]] as const) {
      if (!root) continue;
      const registry = new ProjectSkillRegistry(root);
      for (const candidate of await registry.discoverMetadata(signal)) {
        const metadata = { ...candidate, scope, sourceId: scope };
        entries.push({ metadata, registry, load: s => registry.loadDiscovered(candidate, s) });
      }
    }
    for (const plugin of this.options.listPlugins().slice(0, 64)) {
      signal?.throwIfAborted();
      if (!this.allowed(plugin)) continue;
      for (const skill of plugin.manifest.skills) {
        const metadata: ScopedSkillMetadata = { name: skill.id, description: skill.description, version: plugin.version,
          activationKeywords: [], scope: 'plugin', sourceId: plugin.pluginId };
        const fingerprint = plugin.manifestSha256;
        const configuration = JSON.stringify(plugin.configuration);
        entries.push({ metadata, load: async s => {
          s?.throwIfAborted();
          const current = this.options.getPlugin(plugin.pluginId);
          if (!current || !this.allowed(current) || current.manifestSha256 !== fingerprint ||
              JSON.stringify(current.configuration) !== configuration) return undefined;
          const currentSkill = current.manifest.skills.find(item => item.id === skill.id);
          if (!currentSkill) return undefined;
          return { ...metadata, instructions: configuredSkillInstructions(current.pluginId, skill.id, currentSkill.instructions, current.configuration),
            scriptExecutionAvailable: false, additionalResourceLoadingAvailable: true, resourceManifest: [], resourceManifestTruncated: false };
        } });
      }
    }
    // Project definitions override user definitions, which override plugins. Within a scope,
    // select the highest SemVer; equal precedence is ambiguous and is excluded entirely.
    const priority = { project: 3, user: 2, plugin: 1 };
    const groups = new Map<string, Entry[]>();
    for (const entry of entries) groups.set(entry.metadata.name, [...(groups.get(entry.metadata.name) ?? []), entry]);
    const winners: ScopedSkillMetadata[] = [];
    for (const group of groups.values()) {
      const highestScope = Math.max(...group.map(entry => priority[entry.metadata.scope]));
      const scoped = group.filter(entry => priority[entry.metadata.scope] === highestScope);
      const best = scoped.reduce((a, b) => compareSkillVersions(a.metadata.version, b.metadata.version) >= 0 ? a : b);
      const equal = scoped.filter(entry => compareSkillVersions(entry.metadata.version, best.metadata.version) === 0);
      if (equal.length === 1) {
        Object.freeze(best.metadata.activationKeywords);
        Object.freeze(best.metadata);
        this.entries.set(best.metadata, best); winners.push(best.metadata);
      }
    }
    return winners.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  }

  private allowed(plugin: ProjectPlugin): boolean {
    return plugin.projectId === this.options.projectId && plugin.status === 'enabled' && plugin.grantedPermissions.includes('skills.read');
  }

  async load(metadata: ScopedSkillMetadata, signal?: AbortSignal): Promise<ScopedSkill | undefined> {
    signal?.throwIfAborted();
    const entry = this.entries.get(metadata);
    if (!entry) return undefined;
    const skill = await entry.load(signal);
    if (!skill) return undefined;
    const result = { ...skill, scope: metadata.scope, sourceId: metadata.sourceId };
    this.selectedEntries.set(result, entry);
    if (entry.registry) this.loaded.set(result, { registry: entry.registry, skill });
    return result;
  }

  /** Recheck a plugin grant and configuration before using its selected guidance again. */
  async isCurrent(skill: ScopedSkill, signal?: AbortSignal): Promise<boolean> {
    signal?.throwIfAborted();
    const entry = this.selectedEntries.get(skill);
    if (!entry) return false;
    if (entry.metadata.scope !== 'plugin') return true;
    const current = await entry.load(signal);
    return !!current && current.instructions === skill.instructions && current.version === skill.version;
  }

  async selectForObjective(objective: string, signal?: AbortSignal): Promise<ScopedSkill | undefined> {
    if (typeof objective !== 'string' || !objective.trim() || objective.length > 16_000) return undefined;
    const candidates = await this.discover(signal);
    const ranked = candidates.map(metadata => ({ metadata, score: scoreSkillObjective(metadata, objective) }))
      .filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.metadata.name.localeCompare(b.metadata.name, 'en'));
    return ranked[0] ? this.load(ranked[0].metadata, signal) : undefined;
  }

  async loadResources(skill: ScopedSkill, paths: string[], signal?: AbortSignal) {
    signal?.throwIfAborted();
    const entry = this.loaded.get(skill);
    return entry ? entry.registry.loadResources(entry.skill, paths, signal) : undefined;
  }
}
