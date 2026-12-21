type Schema = Record<string, unknown>;

const annotationKeys = new Set(['title', 'description', 'default', 'examples', '$comment', '$schema']);
const supportedKeys = new Set([
  'type', 'enum', 'const', 'required', 'properties', 'additionalProperties', 'items',
  'minItems', 'maxItems', 'minLength', 'maxLength', 'minimum', 'maximum', ...annotationKeys
]);
const jsonTypes = new Set(['object', 'array', 'string', 'integer', 'number', 'boolean', 'null']);

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isJsonValue(value: unknown, depth = 0, seen = new Set<object>()): boolean {
  if (depth > 16) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    if (seen.has(value)) return false;
    seen.add(value);
    const valid = value.length <= 256 && value.every(item => isJsonValue(item, depth + 1, seen));
    seen.delete(value);
    return valid;
  }
  if (!isJsonObject(value) || seen.has(value)) return false;
  seen.add(value);
  const valid = Object.keys(value).length <= 128 && Object.values(value).every(item => isJsonValue(item, depth + 1, seen));
  seen.delete(value);
  return valid;
}

function validSchema(schema: unknown, depth: number, seen: Set<object>): schema is Schema {
  if (!isJsonObject(schema) || depth > 16 || seen.has(schema) || Object.keys(schema).some(key => !supportedKeys.has(key))) return false;
  seen.add(schema);

  if ('type' in schema) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (types.length === 0 || types.length > jsonTypes.size || types.some(type => typeof type !== 'string' || !jsonTypes.has(type)) || new Set(types).size !== types.length) return false;
  }
  if ('enum' in schema && (!Array.isArray(schema.enum) || schema.enum.length === 0 || schema.enum.length > 128 || !schema.enum.every(item => isJsonValue(item)))) return false;
  if ('const' in schema && !isJsonValue(schema.const)) return false;
  for (const key of ['title', 'description', '$comment', '$schema'] as const) {
    if (key in schema && (typeof schema[key] !== 'string' || schema[key].length > (key === '$schema' ? 200 : 1000))) return false;
  }
  if ('default' in schema && !isJsonValue(schema.default)) return false;
  if ('examples' in schema && (!Array.isArray(schema.examples) || schema.examples.length > 8 || !schema.examples.every(item => isJsonValue(item)))) return false;

  for (const key of ['minLength', 'maxLength', 'minItems', 'maxItems'] as const) {
    if (key in schema && (!Number.isSafeInteger(schema[key]) || Number(schema[key]) < 0 || Number(schema[key]) > 1_000_000)) return false;
  }
  if (typeof schema.minLength === 'number' && typeof schema.maxLength === 'number' && schema.minLength > schema.maxLength) return false;
  if (typeof schema.minItems === 'number' && typeof schema.maxItems === 'number' && schema.minItems > schema.maxItems) return false;
  for (const key of ['minimum', 'maximum'] as const) if (key in schema && (typeof schema[key] !== 'number' || !Number.isFinite(schema[key]))) return false;
  if (typeof schema.minimum === 'number' && typeof schema.maximum === 'number' && schema.minimum > schema.maximum) return false;

  if ('required' in schema && (!Array.isArray(schema.required) || schema.required.length > 128 ||
      schema.required.some(key => typeof key !== 'string' || !/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(key)) || new Set(schema.required).size !== schema.required.length)) return false;
  if ('properties' in schema) {
    if (!isJsonObject(schema.properties) || Object.keys(schema.properties).length > 128) return false;
    for (const [key, property] of Object.entries(schema.properties)) {
      if (!/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(key) || !validSchema(property, depth + 1, seen)) return false;
    }
  }
  if ('items' in schema && !validSchema(schema.items, depth + 1, seen)) return false;
  if ('additionalProperties' in schema && typeof schema.additionalProperties !== 'boolean' &&
      !validSchema(schema.additionalProperties, depth + 1, seen)) return false;
  seen.delete(schema);
  return true;
}

/** True only for the bounded JSON Schema subset that ECHA validates itself. */
export function isSupportedJsonSchema(schema: unknown): schema is Schema {
  if (!validSchema(schema, 0, new Set())) return false;
  try { return Buffer.byteLength(JSON.stringify(schema), 'utf8') <= 32_768; }
  catch { return false; }
}

/** True only for the bounded strict JSON Schema dialect accepted by structured-output providers. */
export function isSupportedStructuredOutputSchema(schema: unknown): schema is Schema {
  if (!isSupportedJsonSchema(schema) || schema.type !== 'object') return false;
  let propertyCount = 0;
  let enumValueCount = 0;
  const allowedKeys = new Set(['type', 'enum', 'required', 'properties', 'additionalProperties', 'items',
    'minItems', 'maxItems', 'minimum', 'maximum', 'title', 'description']);
  const visit = (candidate: unknown, depth: number): candidate is Schema => {
    if (!isJsonObject(candidate) || depth > 10 || Object.keys(candidate).some(key => !allowedKeys.has(key)) || !('type' in candidate)) return false;
    const types = Array.isArray(candidate.type) ? candidate.type : [candidate.type];
    if (!types.length || types.some(type => typeof type !== 'string' || !jsonTypes.has(type))) return false;
    if ('enum' in candidate) {
      if (!Array.isArray(candidate.enum)) return false;
      enumValueCount += candidate.enum.length;
      if (enumValueCount > 1000) return false;
    }
    const objectType = types.includes('object');
    if (objectType) {
      if (candidate.additionalProperties !== false || !isJsonObject(candidate.properties) || !Array.isArray(candidate.required)) return false;
      const keys = Object.keys(candidate.properties);
      const required = candidate.required as unknown[];
      propertyCount += keys.length;
      if (propertyCount > 5000 || required.length !== keys.length || required.some(key => typeof key !== 'string') ||
          keys.some(key => !required.includes(key))) return false;
      for (const nested of Object.values(candidate.properties)) if (!visit(nested, depth + 1)) return false;
    } else if ('properties' in candidate || 'required' in candidate || 'additionalProperties' in candidate) return false;

    if (types.includes('array')) {
      if (!('items' in candidate) || !visit(candidate.items, depth + 1)) return false;
    } else if ('items' in candidate || 'minItems' in candidate || 'maxItems' in candidate) return false;
    if (('minimum' in candidate || 'maximum' in candidate) && !types.includes('number') && !types.includes('integer')) return false;
    return true;
  };
  return visit(schema, 0);
}

/** MCP tool parameters have an object root in the protocol revisions implemented here. */
export function isSupportedToolInputSchema(schema: unknown): schema is Schema {
  return isSupportedJsonSchema(schema) && schema.type === 'object';
}

/** Remove server-controlled prose before a schema is sent to a model. */
export function modelFacingToolSchema(schema: Schema): Schema {
  const output: Schema = {};
  for (const [key, value] of Object.entries(schema)) {
    if (annotationKeys.has(key)) continue;
    if (key === 'properties' && isJsonObject(value)) {
      output.properties = Object.fromEntries(Object.entries(value).map(([name, nested]) => [name, modelFacingToolSchema(nested as Schema)]));
    } else if (key === 'items' && isJsonObject(value)) output.items = modelFacingToolSchema(value);
    else if (key === 'additionalProperties' && isJsonObject(value)) output.additionalProperties = modelFacingToolSchema(value);
    else output[key] = value;
  }
  return output;
}

function matchesType(value: unknown, type: unknown): boolean {
  if (Array.isArray(type)) return type.some(candidate => matchesType(value, candidate));
  switch (type) {
    case 'object': return isJsonObject(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'integer': return typeof value === 'number' && Number.isSafeInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: return false;
  }
}

function equalJson(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => equalJson(item, right[index]));
  }
  if (!isJsonObject(left) || !isJsonObject(right)) return false;
  const leftKeys = Object.keys(left).sort(); const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index] && equalJson(left[key], right[key]));
}

function matchesSchema(value: unknown, schema: Schema, depth: number): boolean {
  if (depth > 16) return false;
  if ('const' in schema && !equalJson(value, schema.const)) return false;
  if ('enum' in schema && !(schema.enum as unknown[]).some(item => equalJson(item, value))) return false;
  if ('type' in schema && !matchesType(value, schema.type)) return false;

  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) return false;
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) return false;
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) return false;
    if (typeof schema.maximum === 'number' && value > schema.maximum) return false;
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) return false;
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) return false;
    if ('items' in schema && !value.every(item => matchesSchema(item, schema.items as Schema, depth + 1))) return false;
  }
  if (isJsonObject(value)) {
    const properties = (schema.properties ?? {}) as Record<string, Schema>;
    if (Array.isArray(schema.required) && schema.required.some(key => !Object.hasOwn(value, key as string))) return false;
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (Object.hasOwn(value, key) && !matchesSchema(value[key], propertySchema, depth + 1)) return false;
    }
    if (schema.additionalProperties === false && Object.keys(value).some(key => !Object.hasOwn(properties, key))) return false;
    if (isJsonObject(schema.additionalProperties)) {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(properties, key) && !matchesSchema(value[key], schema.additionalProperties, depth + 1)) return false;
      }
    }
  }
  return true;
}

/** Validate values against the bounded schema subset accepted by the MCP gateway. Unsupported schemas fail closed. */
export function validateJsonSchema(value: unknown, schema: unknown): boolean {
  return isSupportedJsonSchema(schema) && isJsonValue(value) && matchesSchema(value, schema, 0);
}
