import type { PrismaConfig } from '@internal/config/config-types';
import { errorUnknownInvariant } from '@internal/migration-tools/errors';
import { HEAD_REF_NAME } from '@internal/migration-tools/ref-files';
import { readRef, writeRef } from '@internal/migration-tools/refs';
import { notOk, ok, type Result } from '@internal/utils/result';
import { join } from 'pathe';
import { ActionableCliError, type CliStructuredError } from '../../utils/cli-errors';
import { collectDeclaredInvariants, resolveMigrationPaths } from '../../utils/command-helpers';
import { chooseAction } from '../../utils/next-actions';
import { errorFromCaught } from './caught-errors';
import { buildReadAggregate } from './contract-space-aggregate-loader';

export interface RefInvariantsEdit {
  readonly ref: string;
  /** The invariants the ref requires after the command, sorted. */
  readonly invariants: readonly string[];
  /** The ids the command added or deleted, sorted. */
  readonly changed: readonly string[];
  /** The ids named that needed no change: already required by `add`, not required for `delete`. */
  readonly unchanged: readonly string[];
  readonly refFile: string;
}

export interface RefInvariantsOperationOptions {
  readonly config: PrismaConfig;
  readonly cwd: string;
}

function invalidArguments(
  name: string,
  summary: string,
  why: string,
  fix: string,
): ActionableCliError {
  return new ActionableCliError('CLI.INVALID_ARGUMENTS', summary, {
    why,
    fix,
    nextActions: [chooseAction(fix)],
    meta: { ref: { name } },
  });
}

function refuseArguments(name: string, ids: readonly string[]): ActionableCliError | undefined {
  if (name === HEAD_REF_NAME) {
    return invalidArguments(
      name,
      'The head ref cannot require invariants',
      'head is the ref the CLI keeps at the newest contract; a team does not declare invariants for it.',
      'Name a ref your team keeps for a database, such as staging or production.',
    );
  }
  if (ids.length === 0) {
    return invalidArguments(
      name,
      'No invariant named',
      'No invariant id was given after the ref name.',
      'Name at least one invariant id after the ref name.',
    );
  }
  return undefined;
}

function sorted(ids: Iterable<string>): readonly string[] {
  return [...new Set(ids)].sort();
}

async function providedInvariants(
  options: RefInvariantsOperationOptions,
  migrationsDir: string,
): Promise<Result<readonly string[], CliStructuredError>> {
  const loaded = await buildReadAggregate(options.config, { migrationsDir });
  if (!loaded.ok) return loaded;
  return ok(sorted(collectDeclaredInvariants(loaded.value.aggregate.app.graph())));
}

export async function executeRefInvariantAdd(
  name: string,
  ids: readonly string[],
  options: RefInvariantsOperationOptions,
): Promise<Result<RefInvariantsEdit, CliStructuredError>> {
  const refused = refuseArguments(name, ids);
  if (refused !== undefined) return notOk(refused);
  try {
    const { migrationsDir, refsDir } = resolveMigrationPaths(options.config, options.cwd);
    const entry = await readRef(refsDir, name);
    const required = new Set(entry.invariants);
    const named = sorted(ids);
    const added = named.filter((id) => !required.has(id));
    const refFile = join(refsDir, `${name}.json`);
    if (added.length > 0) {
      const provided = await providedInvariants(options, migrationsDir);
      if (!provided.ok) return provided;
      const unknown = added.filter((id) => !provided.value.includes(id));
      if (unknown.length > 0) {
        return notOk(
          errorUnknownInvariant({
            refName: name,
            unknown,
            declared: provided.value,
            given: 'to-add',
          }),
        );
      }
      await writeRef(refsDir, name, { ...entry, invariants: [...entry.invariants, ...added] });
    }
    return ok({
      ref: name,
      invariants: sorted([...entry.invariants, ...added]),
      changed: added,
      unchanged: named.filter((id) => required.has(id)),
      refFile,
    });
  } catch (error) {
    return notOk(errorFromCaught(error, (message) => message));
  }
}

export async function executeRefInvariantDelete(
  name: string,
  ids: readonly string[],
  options: RefInvariantsOperationOptions,
): Promise<Result<RefInvariantsEdit, CliStructuredError>> {
  const refused = refuseArguments(name, ids);
  if (refused !== undefined) return notOk(refused);
  try {
    const { refsDir } = resolveMigrationPaths(options.config, options.cwd);
    const entry = await readRef(refsDir, name);
    const required = new Set(entry.invariants);
    const named = sorted(ids);
    const deleted = named.filter((id) => required.has(id));
    const kept = entry.invariants.filter((id) => !deleted.includes(id));
    if (deleted.length > 0) {
      await writeRef(refsDir, name, { ...entry, invariants: kept });
    }
    return ok({
      ref: name,
      invariants: sorted(kept),
      changed: deleted,
      unchanged: named.filter((id) => !required.has(id)),
      refFile: join(refsDir, `${name}.json`),
    });
  } catch (error) {
    return notOk(errorFromCaught(error, (message) => message));
  }
}
