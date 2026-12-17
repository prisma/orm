const sourcesGivenCapabilitiesKey = Symbol.for('prisma.orm.sql.contractSourcesGivenCapabilities');

/** Kept on `globalThis`, as the record of sources given no list is, so that two copies of this package in one process share it. */
function sourcesGivenCapabilities(): WeakSet<object> {
  const existing: unknown = Reflect.get(globalThis, sourcesGivenCapabilitiesKey);
  if (existing instanceof WeakSet) return existing;
  const created = new WeakSet<object>();
  Object.defineProperty(globalThis, sourcesGivenCapabilitiesKey, { value: created });
  return created;
}

/** Records that `source` was built with a `requiredCapabilities` option, so its list is written in the options of the call that built it, not in a schema's `capabilities` block. */
export function recordSourceGivenCapabilities(source: object): void {
  sourcesGivenCapabilities().add(source);
}

/** Whether `prismaContract` or `prisma7Contract` built `source` with a `requiredCapabilities` option. */
export function sourceGivenCapabilities(source: object): boolean {
  return sourcesGivenCapabilities().has(source);
}
