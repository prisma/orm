function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The schema of the one form a property schema gives its values besides `null`, without the `oneOf` or `anyOf` around it. `undefined` if it gives them several, because then no form says what a value holds. */
export function onlyFormOf(schema: unknown): Record<string, unknown> | undefined {
  if (!isRecord(schema)) return undefined;
  const branches = [schema['oneOf'], schema['anyOf']].filter((each) => each !== undefined).flat();
  if (branches.length === 0) return schema;
  const [form, ...others] = branches.filter(
    (branch) => !(isRecord(branch) && branch['bsonType'] === 'null'),
  );
  const describesItself = schema['properties'] !== undefined || schema['items'] !== undefined;
  return others.length > 0 || describesItself ? undefined : onlyFormOf(form);
}
