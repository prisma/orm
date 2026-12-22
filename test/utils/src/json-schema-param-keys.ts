type ParamKeys = Readonly<Record<string, 'required' | 'optional'>>;

/** The parameter keys a data type's parameter schema lists in its Standard JSON Schema, each required or optional, or undefined when the schema offers no JSON Schema or cannot convert to one. A union lists every key any member lists, required only when every member requires it. */
export function jsonSchemaParamKeys(schema: unknown): ParamKeys | undefined {
  const jsonSchema = jsonSchemaOf(schema);
  return jsonSchema === undefined ? undefined : paramKeysOf(jsonSchema);
}

function paramKeysOf(jsonSchema: object): ParamKeys | undefined {
  const members: unknown = Reflect.get(jsonSchema, 'anyOf') ?? Reflect.get(jsonSchema, 'oneOf');
  if (Array.isArray(members)) return unionParamKeys(members);
  const properties = Reflect.get(jsonSchema, 'properties');
  const required: unknown = Reflect.get(jsonSchema, 'required') ?? [];
  if (typeof properties !== 'object' || properties === null || !Array.isArray(required)) {
    return undefined;
  }
  return Object.fromEntries(
    Object.keys(properties).map((key) => [key, required.includes(key) ? 'required' : 'optional']),
  );
}

function unionParamKeys(members: readonly unknown[]): ParamKeys | undefined {
  const memberKeys: ParamKeys[] = [];
  for (const member of members) {
    const keys = typeof member === 'object' && member !== null ? paramKeysOf(member) : undefined;
    if (keys === undefined) return undefined;
    memberKeys.push(keys);
  }
  const allKeys = new Set(memberKeys.flatMap((keys) => Object.keys(keys)));
  return Object.fromEntries(
    [...allKeys].map((key) => [
      key,
      memberKeys.every((keys) => keys[key] === 'required') ? 'required' : 'optional',
    ]),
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
