/** The keys as a Markdown list, one code-formatted key per line. */
export function capabilityKeyList(keys: readonly string[]): string {
  return keys.map((key) => `- \`${key}\``).join('\n');
}
