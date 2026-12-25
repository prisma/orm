import { availableParallelism, cpus } from 'node:os';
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
  const line = ([name = '', ...cells]: string[]) =>
    `| ${name.padEnd(26)} | ${cells.map((value) => value.padStart(14)).join(' | ')} |`;
  return [
    title,
    '',
    line(['', ...columns]),
    `|---|${'---:|'.repeat(columns.length)}`,
    ...rows.map((row) => line([row, ...columns.map((column) => cell(row, column))])),
    '',
  ].join('\n');
}

/** What a reader needs to judge a result. `load` is from before the command built anything. */
export function conditions(
  load: number,
  rounds: number,
  versions: readonly { readonly name: string; readonly version: string }[],
): string {
  return [
    `- Rounds: ${rounds}, ${pinning}`,
    `- Versions: ${versions.map(({ name, version }) => `${name} ${version}`).join(', ')}`,
    `- Node: ${process.version}`,
    `- Machine: ${availableParallelism()} cores, ${cpus()[0]?.model.trim()}, load ${load.toFixed(1)} at the start`,
  ].join('\n');
}
