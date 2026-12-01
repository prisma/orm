/** The parameter keys a data type's parameter schema lists in its Standard JSON Schema, each required or optional, or undefined when the schema offers no JSON Schema or cannot convert to one. */
export function jsonSchemaParamKeys(
  schema: unknown,
): Readonly<Record<string, 'required' | 'optional'>> | undefined {
  const jsonSchema = jsonSchemaOf(schema);
  if (jsonSchema === undefined) return undefined;
  const properties = Reflect.get(jsonSchema, 'properties');
  const required: unknown = Reflect.get(jsonSchema, 'required') ?? [];
  if (typeof properties !== 'object' || properties === null || !Array.isArray(required)) {
    return undefined;
  }
  return Object.fromEntries(
    Object.keys(properties).map((key) => [key, required.includes(key) ? 'required' : 'optional']),
  );
}

function jsonSchemaOf(schema: unknown): object | undefined {
  if ((typeof schema !== 'object' && typeof schema !== 'function') || schema === null) {
    return undefined;
  }
  const standard: unknown = Reflect.get(schema, '~standard');
  if (typeof standard !== 'object' || standard === null) return undefined;
  const converter: unknown = Reflect.get(standard, 'jsonSchema');
  if (typeof converter !== 'object' || converter === null) return undefined;
  const input: unknown = Reflect.get(converter, 'input');
  if (typeof input !== 'function') return undefined;
  try {
    const converted: unknown = input.call(converter, { target: 'draft-2020-12' });
    return typeof converted === 'object' && converted !== null ? converted : undefined;
  } catch {
    return undefined;
  }
}
