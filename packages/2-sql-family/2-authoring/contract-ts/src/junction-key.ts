/** The key of its target that a many-to-many relation joins on when it names no fields: the primary key, or else the first unique key. */
export function junctionKeyOf(
  primaryKey: readonly string[] | undefined,
  uniqueKeys: readonly (readonly string[])[],
): readonly string[] | undefined {
  return [primaryKey ?? [], ...uniqueKeys].find((key) => key.length > 0);
}
