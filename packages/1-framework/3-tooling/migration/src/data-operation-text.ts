/** `"a"`, `"a" and "b"`, or `"a", "b" and "c"`. */
export function andList(names: readonly string[]): string {
  const quoted = names.map((name) => JSON.stringify(name));
  const last = quoted.pop();
  return quoted.length === 0 ? (last ?? '') : `${quoted.join(', ')} and ${last}`;
}

/** How a migration's author writes `invariantId` on a target whose `dataTransform` does not take one, to follow "if". */
export function idOnReturnedOperation(invariantId: string): string {
  return `its \`dataTransform\` takes no \`invariantId\`, add it to the operation it returns: \`{ ...dataTransform({ … }), invariantId: ${JSON.stringify(invariantId)} }\``;
}

/** The operations a migration's author writes to provide `invariants`, one for each, on any target. */
export function dataOperationsText(invariants: readonly string[]): string {
  const operation = 'operation whose class is `data`, usually a `dataTransform`,';
  const provided =
    invariants.length === 1
      ? `an ${operation} with \`invariantId\` ${andList(invariants)}`
      : `one ${operation} for each of ${andList(invariants)}, with that name as its \`invariantId\``;
  return `${provided} (if ${idOnReturnedOperation(invariants[0] ?? '…')})`;
}
