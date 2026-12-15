import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'pathe';
import { parseDiagnostics } from './diagnostics';
import type { CompilerName, Measurement } from './rules';
import { writeProgram } from './workspace';

const require = createRequire(import.meta.url);

const compilerPackages: Record<CompilerName, string> = {
  '5.9': 'typescript',
  '7.0': 'typescript-7',
};

const measureArgs: Record<CompilerName, readonly string[]> = {
  '5.9': [],
  '7.0': ['--checkers', '1'],
};

function packageDir(compiler: CompilerName): string {
  return dirname(require.resolve(`${compilerPackages[compiler]}/package.json`));
}

export function tscPath(compiler: CompilerName): string {
  return join(packageDir(compiler), 'bin', 'tsc');
}

export function compilerVersion(compiler: CompilerName): string {
  const manifest: unknown = JSON.parse(
    readFileSync(join(packageDir(compiler), 'package.json'), 'utf8'),
  );
  if (typeof manifest === 'object' && manifest !== null && 'version' in manifest) {
    return String(manifest.version);
  }
  throw new Error(`${compilerPackages[compiler]} has no version in its package.json`);
}

export function runTsc(compiler: CompilerName, args: readonly string[]): Promise<string> {
  return new Promise((resolveOutput, reject) => {
    const child = spawn(process.execPath, [tscPath(compiler), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolveOutput(output);
      else reject(new Error(`tsc ${args.join(' ')} failed on TypeScript ${compiler}:\n${output}`));
    });
  });
}

export interface Program {
  readonly caseName: string;
  readonly models: number;
  readonly compiler: CompilerName;
}

export async function measure(program: Program): Promise<Measurement> {
  const project = writeProgram(program.caseName, program.models);
  const output = await runTsc(program.compiler, [
    '-p',
    project,
    '--extendedDiagnostics',
    ...measureArgs[program.compiler],
  ]);
  return { ...program, ...parseDiagnostics(output) };
}

export async function measureAll(
  programs: readonly Program[],
  onDone: (measurement: Measurement) => void = () => {},
): Promise<Measurement[]> {
  const results: Measurement[] = [];
  const queue = [...programs];
  const workers = Array.from(
    { length: Math.min(availableParallelism(), queue.length) },
    async () => {
      for (let program = queue.shift(); program !== undefined; program = queue.shift()) {
        const result = await measure(program);
        results.push(result);
        onDone(result);
      }
    },
  );
  await Promise.all(workers);
  return results;
}
