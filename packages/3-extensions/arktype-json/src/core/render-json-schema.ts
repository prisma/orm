import { runtimeError } from '@internal/framework-components/runtime';
import type { ark } from 'arktype';

type Schema = ReturnType<ReturnType<typeof ark.schema>['toJsonSchema']>;
type Branch = Schema | boolean;

function isSchemaList(value: Branch | readonly Branch[] | undefined): value is readonly Branch[] {
  return Array.isArray(value);
}

const identifierStart = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$';
const identifierPart = `${identifierStart}0123456789`;

function renderKey(key: string): string {
  return key.length > 0 &&
    identifierStart.includes(key.charAt(0)) &&
    [...key].every((character) => identifierPart.includes(character))
    ? key
    : JSON.stringify(key);
}

function unsupported(keyword: string): never {
  throw runtimeError('CONTRACT.ARGUMENT_INVALID', `Unsupported JSON Schema keyword ${keyword}`, {
    helperPath: 'arktypeJsonColumn',
    keyword,
  });
}

function renderLiteral(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return unsupported('const or enum value');
}

function renderArray(schema: Schema): string {
  const prefix = 'prefixItems' in schema ? schema.prefixItems : undefined;
  const items = 'items' in schema ? schema.items : undefined;
  if (isSchemaList(items) || 'additionalItems' in schema) return unsupported('tuple dialect');
  const itemType = items === undefined ? 'unknown' : renderJsonSchema(items);
  if (!prefix) return items === false ? '[]' : `${itemType}[]`;

  const minItems = 'minItems' in schema ? (schema.minItems ?? 0) : 0;
  const elements = prefix.map((item, index) => {
    const rendered = renderJsonSchema(item);
    return index < minItems ? rendered : `${rendered}?`;
  });
  if (items !== false) elements.push(`...${itemType}[]`);
  return `[${elements.join(', ')}]`;
}

function renderObject(schema: Schema): string {
  if ('patternProperties' in schema) return unsupported('patternProperties');
  if ('propertyNames' in schema) return unsupported('propertyNames');
  const properties = 'properties' in schema ? (schema.properties ?? {}) : {};
  const required = new Set('required' in schema ? schema.required : []);
  const entries = Object.entries(properties).map(
    ([name, value]) =>
      `${renderKey(name)}${required.has(name) ? '' : '?'}: ${renderJsonSchema(value)}`,
  );
  const additional = 'additionalProperties' in schema ? schema.additionalProperties : undefined;
  if (isSchemaList(additional)) return unsupported('additionalProperties');
  const named = `{ ${entries.join('; ')} }`;
  if (additional !== undefined && additional !== false) {
    const index = `{ [key: string]: ${renderJsonSchema(additional)} }`;
    return entries.length > 0 ? `(${named} & ${index})` : index;
  }
  if (entries.length > 0) return named;
  return additional === false ? '{ [key: string]: never }' : 'object';
}

export function renderJsonSchema(schema: Branch): string {
  if (typeof schema === 'boolean') return schema ? 'unknown' : 'never';
  if ('$ref' in schema) return unsupported('$ref');
  if ('not' in schema) return unsupported('not');
  if ('const' in schema) return renderLiteral(schema.const);
  if ('enum' in schema)
    return schema.enum.length ? `(${schema.enum.map(renderLiteral).join(' | ')})` : 'never';
  if ('anyOf' in schema) return `(${schema.anyOf.map(renderJsonSchema).join(' | ')})`;
  if ('oneOf' in schema) return unsupported('oneOf');
  if ('allOf' in schema) return `(${schema.allOf.map(renderJsonSchema).join(' & ')})`;
  if (Array.isArray(schema.type)) return unsupported('type array');
  switch (schema.type) {
    case 'integer':
      return 'number';
    case 'string':
    case 'number':
    case 'boolean':
    case 'null':
      return schema.type;
    case 'array':
      return renderArray(schema);
    case 'object':
      return renderObject(schema);
    case undefined:
      return 'unknown';
    default:
      return unsupported('type');
  }
}
