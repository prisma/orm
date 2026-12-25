import { availableParallelism, cpus, loadavg } from 'node:os';
import { pinning } from './tools.ts';

/** The median over all rounds of `values[round] / base[round]`. */
export function medianRatio(values: number[], base: number[]): number {
  const ratios = values.map((value, round) => value / (base[round] ?? Number.NaN));
  ratios.sort((a, b) => a - b);
  const middle = Math.floor(ratios.length / 2);
  const upper = ratios[middle] ?? Number.NaN;
  return ratios.length % 2 === 1 ? upper : ((ratios[middle - 1] ?? Number.NaN) + upper) / 2;
}

export const percent = (ratio: number): string => `${(100 * ratio).toFixed(0)}%`;

/** A markdown table that is also readable as plain text. */
export function table(
  title: string,
  rows: string[],
  columns: string[],
  cell: (row: string, column: string) => string,
): string {
  const lines = [
    ['', ...columns],
    ...rows.map((row) => [row, ...columns.map((c) => cell(row, c))]),
  ];
  const widths = columns.map((_, i) => Math.max(...lines.map((line) => line[i + 1]?.length ?? 0)));
  const first = Math.max(...rows.map((row) => row.length));
  const text = lines.map(([name = '', ...cells]) => {
    const padded = cells.map((value, i) => value.padStart(widths[i] ?? 0));
    return `| ${name.padEnd(first)} | ${padded.join(' | ')} |`;
  });
  const rule = `|${'-'.repeat(first + 2)}|${widths.map((width) => `${'-'.repeat(width + 1)}:|`).join('')}`;
  return [title, '', text[0], rule, ...text.slice(1), ''].join('\n');
}

/** What a reader needs to judge a result. Call it just before measuring, for the load at the start. */
export function conditions(
  rounds: number,
  versions: readonly { readonly name: string; readonly version: string }[],
): string {
  return [
    `- Rounds: ${rounds}, ${pinning}`,
    `- Versions: ${versions.map(({ name, version }) => `${name} ${version}`).join(', ')}`,
    `- Node: ${process.version}`,
    `- Machine: ${availableParallelism()} cores, ${cpus()[0]?.model.trim()}, load ${loadavg()[0]?.toFixed(1)} at the start`,
  ].join('\n');
}
