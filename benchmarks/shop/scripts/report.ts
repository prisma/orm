import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { shop } from './builds.ts';
import { allowedCores, pinning } from './tools.ts';

/** The value below which the share `q` of the values lies, between two values where needed. */
export function quantile(values: number[], q: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  const position = (sorted.length - 1) * q;
  const below = sorted[Math.floor(position)] ?? Number.NaN;
  const above = sorted[Math.ceil(position)] ?? Number.NaN;
  return below + (above - below) * (position % 1);
}

const ratios = (values: number[], base: number[]) =>
  values.map((value, round) => value / (base[round] ?? Number.NaN));
const percent = (ratio: number) => (100 * ratio).toFixed(0);

/** The median over all rounds of `values[round] / base[round]`. */
export const share = (values: number[], base: number[]): string =>
  `${percent(quantile(ratios(values, base), 0.5))}%`;

/** The same, with the middle half of the rounds: `94% (91–99)`. */
export function shareAndSpread(values: number[], base: number[]): string {
  const [low, high] = [0.25, 0.75].map((q) => percent(quantile(ratios(values, base), q)));
  return `${share(values, base)} (${low}–${high})`;
}

/** The mean of a build and its copy in each round, which is a steadier base than either. */
export const meanOf = (build: number[], copy: number[]): number[] =>
  build.map((value, round) => (value + (copy[round] ?? Number.NaN)) / 2);

export const baseTitle = (build: string): string =>
  `CPU as a share of the mean of ${build} and its copy: median of the rounds, and their middle half`;

export const noiseNote = (build: string): string =>
  `"${build} (copy)" is the same build as "${build}", so whatever lies between them is noise.`;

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
  measured: readonly { readonly name: string; readonly version: string }[],
  dependencies: string,
): string {
  return [
    `- Rounds: ${rounds}, ${pinning}`,
    `- Versions: ${measured.map(({ name, version }) => `${name} ${version}`).join(', ')}`,
    `- Other packages that differ between the builds: ${dependencies}`,
    `- Node: ${process.version}`,
    `- Machine: ${allowedCores.length} cores, ${cpus()[0]?.model.trim()}, load ${load.toFixed(1)} at the start`,
  ].join('\n');
}

/** Keeps every round's samples, so that runs can be combined and quoted. */
export function saveSamples(command: string, about: string, rounds: unknown[]): void {
  const folder = join(shop, '.builds/results');
  mkdirSync(folder, { recursive: true });
  const time = new Date().toISOString().replaceAll(':', '-');
  const file = join(folder, `${command}-${time}.json`);
  writeFileSync(file, JSON.stringify({ about, rounds }, null, 2));
  console.log(`Every round's samples are in ${file}`);
}
