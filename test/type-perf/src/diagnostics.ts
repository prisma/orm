function countAfter(output: string, label: string): number {
  const match = output.match(new RegExp(`^${label}:\\s+(\\d+)`, 'm'));
  if (match?.[1] === undefined) {
    throw new Error(`tsc printed no "${label}" line:\n${output}`);
  }
  return Number(match[1]);
}

export function parseDiagnostics(output: string): { instantiations: number; types: number } {
  return {
    instantiations: countAfter(output, 'Instantiations'),
    types: countAfter(output, 'Types'),
  };
}
