import { Type } from 'typebox';

// Tool-specific schemas are discovered from the configured MCP server and validated at call time.
export const mcpArgumentsSchema = Type.Record(Type.String(), Type.Unknown());
export const mcpToolNameSchema = Type.String({ minLength: 1, maxLength: 200, pattern: '^[^\\u0000-\\u001f\\u007f]+$' });
export const mcpToolSchema = Type.Object({ name: mcpToolNameSchema, description: Type.Optional(Type.String()),
  inputSchema: Type.Record(Type.String(), Type.Unknown()) }, { additionalProperties: true });
export const mcpToolListSchema = Type.Object({ tools: Type.Array(mcpToolSchema) }, { additionalProperties: false });
export const mcpToolResultSchema = Type.Object({ content: Type.Array(Type.Object({ type: Type.String(),
  text: Type.Optional(Type.String()) }, { additionalProperties: true })), isError: Type.Optional(Type.Boolean()),
  structuredContent: Type.Optional(Type.Unknown()) }, { additionalProperties: true });

const mcpLabel = Type.String({ minLength: 1, maxLength: 200 });
const mcpDescription = Type.Optional(Type.String({ minLength: 1, maxLength: 1000 }));
export const mcpResourceReadSchema = Type.Object({ uri: Type.String({ minLength: 1, maxLength: 1000 }) }, { additionalProperties: false });
export const mcpPromptGetSchema = Type.Object({ name: mcpLabel,
  arguments: Type.Record(Type.String(), Type.String({ maxLength: 4000 })) }, { additionalProperties: false });
export const mcpContentCatalogSchema = Type.Object({
  resources: Type.Array(Type.Object({ uri: Type.String({ maxLength: 1000 }), name: mcpLabel,
    description: mcpDescription, mimeType: Type.Optional(mcpLabel) }, { additionalProperties: false }), { maxItems: 64 }),
  prompts: Type.Array(Type.Object({ name: mcpLabel, description: mcpDescription,
    arguments: Type.Optional(Type.Array(Type.Object({ name: mcpLabel, description: mcpDescription,
      required: Type.Optional(Type.Boolean()) }, { additionalProperties: false }), { maxItems: 32 })) }, { additionalProperties: false }), { maxItems: 64 })
}, { additionalProperties: false });
export const mcpResourceTextSchema = Type.Object({ contents: Type.Array(Type.Object({ uri: Type.String({ maxLength: 1000 }),
  text: Type.String(), mimeType: Type.Optional(mcpLabel) }, { additionalProperties: false }), { maxItems: 64 }) }, { additionalProperties: false });
export const mcpPromptMessagesSchema = Type.Object({ messages: Type.Array(Type.Object({
  role: Type.Union([Type.Literal('user'), Type.Literal('assistant')]),
  content: Type.Object({ type: Type.Literal('text'), text: Type.String() }, { additionalProperties: false })
}, { additionalProperties: false }), { maxItems: 64 }) }, { additionalProperties: false });
