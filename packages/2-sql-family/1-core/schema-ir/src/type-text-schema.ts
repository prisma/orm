const SCHEMA_AND_TYPE = /^(?:"((?:[^"]|"")+)"|([A-Za-z0-9_]+))\.(.+)$/s;

/** The schema a type's text names, unquoted, and the text after it: `pdb` and `vector(8)` for `pdb.vector(8)`. Undefined for a text that names no schema. */
export function splitTypeTextSchema(
  text: string,
): { readonly schema: string; readonly typeText: string } | undefined {
  const [, quoted, plain, typeText] = SCHEMA_AND_TYPE.exec(text) ?? [];
  const schema = quoted?.replaceAll('""', '"') ?? plain;
  return schema === undefined || typeText === undefined ? undefined : { schema, typeText };
}
