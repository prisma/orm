import type { PrismaConfig } from '@internal/config/config-types';
import { errorUnknownInvariantToAdd } from '@internal/migration-tools/errors';
import { canonicalInvariants, HEAD_REF_NAME } from '@internal/migration-tools/ref-files';
import { readRef, writeRef } from '@internal/migration-tools/refs';
import { notOk, ok, type Result } from '@internal/utils/result';
import { join } from 'pathe';
import { ActionableCliError, type CliStructuredError } from '../../utils/cli-errors';
import { collectDeclaredInvariants, resolveMigrationPaths } from '../../utils/command-helpers';
import { chooseAction } from '../../utils/next-actions';
import { shellQuoted } from '../statements/statement-flag';
import { errorFromCaught } from './caught-errors';
import { buildReadAggregate } from './contract-space-aggregate-loader';
import { errorHeadRefNotEditable } from './head-ref-refusal';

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

function refuseArguments(name: string, ids: readonly string[]): ActionableCliError | undefined {
  if (name === HEAD_REF_NAME) return errorHeadRefNotEditable('invariants');
  if (ids.length > 0) return undefined;
  const fix = 'Name at least one invariant id after the ref name.';
  return new ActionableCliError('CLI.INVALID_ARGUMENTS', 'No invariant named', {
    why: 'No invariant id was given after the ref name.',
    fix,
    nextActions: [chooseAction(fix)],
    meta: { ref: { name } },
  });
}

async function providedInvariants(
  options: RefInvariantsOperationOptions,
  migrationsDir: string,
): Promise<Result<readonly string[], CliStructuredError>> {
  const loaded = await buildReadAggregate(options.config, { migrationsDir });
  if (!loaded.ok) return loaded;
  return ok(canonicalInvariants(collectDeclaredInvariants(loaded.value.aggregate.app.graph())));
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
    const named = canonicalInvariants(ids);
    const added = named.filter((id) => !required.has(id));
    const refFile = join(refsDir, `${name}.json`);
    if (added.length > 0) {
      const provided = await providedInvariants(options, migrationsDir);
      if (!provided.ok) return provided;
      const unknown = added.filter((id) => !provided.value.includes(id));
      if (unknown.length > 0) {
        return notOk(
          errorUnknownInvariantToAdd({
            refName: name,
            unknown,
            declared: provided.value,
            addCommand: `{bin} migration ref invariant add ${[name, ...unknown].map(shellQuoted).join(' ')}`,
          }),
        );
      }
      await writeRef(refsDir, name, { ...entry, invariants: [...entry.invariants, ...added] });
    }
    return ok({
      ref: name,
      invariants: canonicalInvariants([...entry.invariants, ...added]),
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
    const named = canonicalInvariants(ids);
    const deleted = named.filter((id) => required.has(id));
    const kept = entry.invariants.filter((id) => !deleted.includes(id));
    if (deleted.length > 0) {
      await writeRef(refsDir, name, { ...entry, invariants: kept });
    }
    return ok({
      ref: name,
      invariants: canonicalInvariants(kept),
      changed: deleted,
      unchanged: named.filter((id) => !required.has(id)),
      refFile: join(refsDir, `${name}.json`),
    });
  } catch (error) {
    return notOk(errorFromCaught(error, (message) => message));
  }
}
