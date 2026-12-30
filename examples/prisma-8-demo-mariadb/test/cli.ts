import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const exampleDir = fileURLToPath(new URL('..', import.meta.url));
const prismaBin = join(exampleDir, 'node_modules', '.bin', 'prisma');

function cliEnv(databaseUrl: string | undefined): NodeJS.ProcessEnv {
  const { MARIADB_URL: _, ...env } = process.env;
  return databaseUrl === undefined ? env : { ...env, MARIADB_URL: databaseUrl };
}

export interface CliRun {
  readonly exitCode: number;
  readonly result: Record<string, unknown>;
}

/** Runs the `prisma` CLI in `projectDir` against `databaseUrl`, or with no database for a command that needs none, and returns its JSON result. */
export async function prisma(
  projectDir: string,
  databaseUrl: string | undefined,
  args: string[],
): Promise<CliRun> {
  const { stdout, stderr, exitCode } = await execFileAsync(prismaBin, [...args, '--json'], {
    cwd: projectDir,
    env: cliEnv(databaseUrl),
  }).then(
    ({ stdout, stderr }) => ({ stdout, stderr, exitCode: 0 }),
    (error: { stdout: string; stderr: string; code: number }) => ({
      stdout: error.stdout,
      stderr: error.stderr,
      exitCode: error.code,
    }),
  );
  let envelope: Record<string, unknown> & { readonly result?: Record<string, unknown> };
  try {
    envelope = JSON.parse(stdout);
  } catch {
    throw new Error(
      `prisma ${args.join(' ')} --json exited ${exitCode} without one JSON envelope on stdout.\nstdout:\n${stdout}\nstderr:\n${stderr}`,
    );
  }
  return { exitCode, result: envelope.result ?? envelope };
}

export interface ProjectCopy {
  readonly dir: string;
  remove(): Promise<void>;
}

/** Copies the example's contract, config and migrations to a folder of its own, so commands that write files leave the example as it is. */
export async function copyProject(): Promise<ProjectCopy> {
  const dir = join(exampleDir, '.tmp-output', randomBytes(6).toString('hex'));
  await mkdir(dir, { recursive: true });
  for (const entry of ['prisma.config.ts', 'prisma', 'src', 'migrations']) {
    await cp(join(exampleDir, entry), join(dir, entry), { recursive: true });
  }
  return { dir, remove: () => rm(dir, { recursive: true, force: true }) };
}
