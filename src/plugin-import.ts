import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { hashPluginManifest, isPluginManifest, pluginManifestSchema, type PluginManifest } from './plugins.js';
import { containsLikelySecretContent } from './workspace-policy.js';

/** Imported packages are declarative and have a separate namespace from bundled plugins. */
export const pluginImportPreviewSchema = Type.Object({ manifest: pluginManifestSchema }, { additionalProperties: false });
export const pluginImportInstallSchema = Type.Object({ manifest: pluginManifestSchema,
  sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }), action: Type.Union([Type.Literal('install'), Type.Literal('update')]) }, { additionalProperties: false });
export const pluginImportPreviewResponseSchema = Type.Object({ sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }),
  manifest: pluginManifestSchema }, { additionalProperties: false });

export function validateImportedPlugin(value: unknown): PluginManifest | undefined {
  if (!isPluginManifest(value) || !value.id.startsWith('echa.user.')) return undefined;
  const serialized = JSON.stringify(value);
  if (Buffer.byteLength(serialized, 'utf8') > 65_536 || containsLikelySecretContent(serialized)) return undefined;
  return value;
}

export function previewImportedPlugin(input: unknown): { manifest: PluginManifest; sha256: string } | undefined {
  if (!Value.Check(pluginImportPreviewSchema, input)) return undefined;
  const manifest = validateImportedPlugin(input.manifest);
  return manifest ? { manifest, sha256: hashPluginManifest(manifest) } : undefined;
}

export function validatePluginImportInstall(input: unknown): PluginManifest | undefined {
  if (!Value.Check(pluginImportInstallSchema, input)) return undefined;
  const manifest = validateImportedPlugin(input.manifest);
  return manifest && hashPluginManifest(manifest) === input.sha256 ? manifest : undefined;
}

/** Export only the portable declarative manifest. Project configuration, grants,
 * status and other installation state must never cross this boundary. */
export function exportImportedPlugin(pluginId: string, stored: { pluginId: string; manifest: unknown; manifestSha256: string }):
  { manifest: PluginManifest; sha256: string } | undefined {
  if (!pluginId.startsWith('echa.user.') || stored.pluginId !== pluginId) return undefined;
  const manifest = validateImportedPlugin(stored.manifest);
  if (!manifest || manifest.id !== pluginId || hashPluginManifest(manifest) !== stored.manifestSha256) return undefined;
  return { manifest, sha256: stored.manifestSha256 };
}
