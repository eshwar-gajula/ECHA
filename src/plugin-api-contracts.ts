import { Type } from 'typebox';
import { pluginManifestSchema } from './plugins.js';

const object = { additionalProperties: false };
const text = Type.String();
const manifest = pluginManifestSchema.properties;
const permission = Type.Union([Type.Literal('mcp.read'), Type.Literal('skills.read')]);
const permissions = Type.Array(permission, { maxItems: 8, uniqueItems: true });
const status = Type.Union(['enabled', 'disabled', 'revoked'].map(value => Type.Literal(value)));
const hash = Type.String({ pattern: '^[a-f0-9]{64}$' });
const configuration = Type.Record(Type.String(), Type.Union([Type.String(), Type.Boolean(), Type.Number()]));
const skillSummary = Type.Object({ id: manifest.skills.items.properties.id, description: manifest.skills.items.properties.description }, object);
const catalogEntry = Type.Object({
  id: manifest.id, name: manifest.name, description: manifest.description, publisher: manifest.publisher,
  versions: Type.Array(manifest.version), permissions, configurationSchema: manifest.configurationSchema,
  executableCodeSupported: Type.Literal(false)
}, object);
const installed = {
  id: manifest.id, name: manifest.name, description: manifest.description, publisher: manifest.publisher, version: manifest.version,
  status, permissions, grantedPermissions: permissions, manifestSha256: hash, executionMode: manifest.executionMode,
  mcpTools: manifest.mcpTools, skills: Type.Array(skillSummary, { maxItems: 8 })
};
export const pluginCatalogResponseSchema = Type.Object({ plugins: Type.Array(catalogEntry) }, object);
export const pluginInstallResponseSchema = Type.Object(installed, object);
export const pluginListResponseSchema = Type.Object({ plugins: Type.Array(Type.Object({
  ...installed, installedAt: text, updatedAt: text, revokedAt: Type.Union([text, Type.Null()])
}, object)) }, object);
export const pluginConfigurationResponseSchema = Type.Object({
  pluginId: manifest.id, manifestSha256: hash, configurationSchema: manifest.configurationSchema, configuration
}, object);
export const pluginStatusResponseSchema = Type.Object({
  id: manifest.id, version: manifest.version, status, permissions, grantedPermissions: permissions, manifestSha256: hash
}, object);
export const pluginUninstallResponseSchema = Type.Object({ uninstalled: Type.Boolean() }, object);
export const pluginActionSchema = Type.Union(['enable', 'disable', 'revoke', 'uninstall'].map(value => Type.Literal(value)));
export const pluginSkillResponseSchema = Type.Object({
  pluginId: manifest.id, pluginVersion: manifest.version, id: manifest.skills.items.properties.id,
  description: manifest.skills.items.properties.description, instructions: manifest.skills.items.properties.instructions
}, object);
