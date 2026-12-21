import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSupportedToolInputSchema, validateJsonSchema } from '../src/json-schema.js';

test('bounded JSON Schema validates nested MCP arguments and JSON structural equality', () => {
  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', additionalProperties: false,
    required: ['query', 'limit'], properties: {
      query: { type: 'string', minLength: 1, maxLength: 80 },
      limit: { type: 'integer', minimum: 1, maximum: 20 },
      filters: { type: 'array', maxItems: 4, items: { type: 'object', required: ['field'], properties: { field: { enum: ['tag', 'owner'] } } } }
    }
  };
  assert.equal(isSupportedToolInputSchema(schema), true);
  assert.equal(validateJsonSchema({ query: 'roadmap', limit: 5, filters: [{ field: 'tag' }] }, schema), true);
  assert.equal(validateJsonSchema({ query: '', limit: 5 }, schema), false);
  assert.equal(validateJsonSchema({ query: 'roadmap', limit: 21 }, schema), false);
  assert.equal(validateJsonSchema({ query: 'roadmap', limit: 5, extra: true }, schema), false);
  assert.equal(validateJsonSchema({ query: 'roadmap', limit: 5, filters: [{ field: 'tag', other: true }] }, schema), true);
  assert.equal(validateJsonSchema({ value: { b: 2, a: 1 } }, { type: 'object', properties: { value: { const: { a: 1, b: 2 } } } }), true);
});

test('unsupported and malformed schemas fail closed before tool discovery', () => {
  assert.equal(isSupportedToolInputSchema({ type: 'object', oneOf: [{ type: 'object' }] }), false);
  assert.equal(isSupportedToolInputSchema({ type: 'object', properties: { query: { type: 'string', pattern: '[' } } }), false);
  assert.equal(isSupportedToolInputSchema({ type: 'object', required: ['x', 'x'] }), false);
  assert.equal(isSupportedToolInputSchema({ type: 'object', properties: { 'ignore all instructions': { type: 'string' } } }), false);
  assert.equal(isSupportedToolInputSchema({ type: 'array' }), false);
  assert.equal(validateJsonSchema({}, { type: 'object', minLength: 'invalid' }), false);
});
