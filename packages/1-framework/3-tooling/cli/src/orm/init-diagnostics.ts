import { docsUrlFor } from '@internal/utils/structured-error';
import { CliStructuredError, type NextAction } from '@prisma/cli-engine/protocol';
import { chooseAction, runCommandAction } from '../utils/next-actions';

/** The invocation that finishes what a failed `init` phase started. */
export const EMIT_COMMAND = 'prisma contract emit';

export const DB_SIGN_COMMAND = 'prisma db sign';

/**
 * A phase of `init` that failed, so the run failed. The files it already wrote stay on disk, and the error's
 * `meta.filesWritten` lists them.
 */
function initFailure(
  code: `${string}.${string}`,
  summary: string,
  parts: {
    readonly why: string;
    readonly nextActions: readonly NextAction[];
    readonly meta: Record<string, unknown>;
  },
): CliStructuredError {
  return new CliStructuredError(code, summary, {
    why: parts.why,
    nextActions: parts.nextActions,
    meta: parts.meta,
    docsUrl: docsUrlFor(code),
  });
}

/**
 * The dependency install failed. The engine composed and announced the command
 * line, so its own next action — which carries the redacted spelling — is the
 * one that tells the user what to run; `init` adds the emit that was waiting
 * on it.
 */
/** What a run of `init` changed in the project before it failed. */
export interface InitFilesChanged {
  readonly filesWritten: readonly string[];
  readonly filesDeleted: readonly string[];
  readonly filesRenamed: readonly { readonly from: string; readonly to: string }[];
}

export const NO_FILES_CHANGED: InitFilesChanged = {
  filesWritten: [],
  filesDeleted: [],
  filesRenamed: [],
};

function filesChangedMeta(changed: InitFilesChanged) {
  return {
    filesWritten: [...changed.filesWritten],
    filesDeleted: [...changed.filesDeleted],
    filesRenamed: changed.filesRenamed.map(({ from, to }) => ({ from, to })),
  };
}

export function installFailedError(
  failure: CliStructuredError,
  changed: InitFilesChanged,
  linesWritten?: ReadonlyMap<string, string>,
  cliSpecifier?: string,
): CliStructuredError {
  const { filesWritten } = changed;
  const failed = failure.why ?? failure.message;
  const cause =
    cliSpecifier === undefined
      ? failed
      : `${failed} init installs ${cliSpecifier}, the version of prisma that is running. If that build is not published, as for a local or preview build, run init from a published prisma.`;
  return initFailure('CLI.INIT_INSTALL_FAILED', 'Failed to install dependencies', {
    why:
      linesWritten === undefined
        ? cause
        : `${cause}. package.json already holds the lines init wrote (${[...linesWritten].map(([name, line]) => `"${name}": "${line}"`).join(', ')}), so running the install command below finishes the job.`,
    nextActions: [
      ...failure.nextActions,
      filesWritten.length === 0
        ? chooseAction(RERUN_AFTER_INSTALL)
        : runCommandAction('Emit the contract once the dependencies are installed', EMIT_COMMAND),
    ],
    meta: {
      ...filesChangedMeta(changed),
      ...(linesWritten === undefined ? {} : { linesWritten: Object.fromEntries(linesWritten) }),
      install: failure.meta ?? {},
    },
  });
}

/** Init stopped before writing anything, so the install is followed by init itself. */
export const RERUN_AFTER_INSTALL = 'Run `prisma orm init` again once the dependencies install';

/** The first emit failed against the freshly written scaffold. */
export function emitFailedError(
  cause: string,
  changed: InitFilesChanged & {
    readonly packagesInstalled: {
      readonly deps: readonly string[];
      readonly devDeps: readonly string[];
    };
  },
): CliStructuredError {
  return initFailure('CLI.INIT_EMIT_FAILED', 'Failed to emit contract', {
    why: `\`${EMIT_COMMAND}\` failed: ${cause}`,
    nextActions: [
      chooseAction(
        'Fix what the cause names — when the config imports something its package does not export, update that package to a version that does — then emit again',
      ),
      runCommandAction('Emit the contract', EMIT_COMMAND),
    ],
    meta: {
      ...filesChangedMeta(changed),
      packagesInstalled: {
        deps: [...changed.packagesInstalled.deps],
        devDeps: [...changed.packagesInstalled.devDeps],
      },
      cause,
    },
  });
}
