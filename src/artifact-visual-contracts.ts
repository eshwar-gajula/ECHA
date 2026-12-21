import { Type } from 'typebox';

const strict = { additionalProperties: false };
// The renderer also checks Unicode validity and relationships between fields.
const label = Type.String({ minLength: 1, maxLength: 80,
  pattern: '^(?=[^\\x00-\\x1f\\x7f-\\x9f\\u202a-\\u202e\\u2066-\\u2069\\ufffe\\uffff]*\\S)[^\\x00-\\x1f\\x7f-\\x9f\\u202a-\\u202e\\u2066-\\u2069\\ufffe\\uffff]+$' });
const nodeId = Type.String({ pattern: '^[A-Za-z][A-Za-z0-9_-]{0,31}$' });

export const artifactChartSchema = Type.Object({
  type: Type.Union([Type.Literal('bar'), Type.Literal('line')]),
  title: label,
  labels: Type.Array(label, { minItems: 1, maxItems: 24 }),
  series: Type.Array(Type.Object({ name: label, values: Type.Array(Type.Number({ minimum: -1e9, maximum: 1e9 }),
    { minItems: 1, maxItems: 24 }) }, strict), { minItems: 1, maxItems: 4 })
}, strict);

export const artifactDiagramSchema = Type.Object({
  title: label,
  nodes: Type.Array(Type.Object({ id: nodeId, label }, strict), { minItems: 1, maxItems: 20 }),
  edges: Type.Array(Type.Object({ from: nodeId, to: nodeId, label: Type.Optional(label) }, strict), { maxItems: 40 })
}, strict);
