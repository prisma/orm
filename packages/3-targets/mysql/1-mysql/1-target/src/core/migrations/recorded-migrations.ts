import type { PlannedMigration } from '@internal/family-sql/control';

/** How far a space's apply got; it stays set however the apply ends, a thrown error included. */
export interface SpaceProgress {
  /** Whether the apply has changed the database, its signature and ledger included. */
  changedDatabase: boolean;
  migrations: readonly PlannedMigration[];
  /** How many of `migrations`, from the first, are recorded. No later run repeats them. */
  recorded: number;
  /** The write of a record that has begun and not ended: how many of `migrations` are recorded once it has, and whether its commit has been sent. Before that, an error leaves none of it. */
  recording: { readonly end: number; readonly committing: boolean } | undefined;
}

export function newSpaceProgress(): SpaceProgress {
  return { changedDatabase: false, migrations: [], recorded: 0, recording: undefined };
}

/** Which of `migrations`, as the subject of a sentence, and whether it is only one. A migration without a directory, as under `db update`, has no name. */
function namedMigrations(
  migrations: readonly PlannedMigration[],
): { readonly names: string; readonly one: boolean } | undefined {
  const names = migrations.flatMap(({ edge }) => (edge === undefined ? [] : [edge.dirName]));
  const last = names.at(-1);
  if (last === undefined || names.includes('')) return undefined;
  const quoted = names.map((name) => JSON.stringify(name));
  return names.length === 1
    ? { names: `migration ${JSON.stringify(last)}`, one: true }
    : { names: `migrations ${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`, one: false };
}

function capitalized(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** What an apply that stopped says of the migrations it recorded, and of those whose record failed. Where the next run starts is left out while it isn't known: when another command moved the signature, or the commit of a record failed. */
export function recordedText(
  { migrations, recorded, recording }: Readonly<SpaceProgress>,
  signatureMoved: boolean,
): string | undefined {
  const done = namedMigrations(migrations.slice(0, recorded));
  const failed = namedMigrations(migrations.slice(recorded, recording?.end ?? recorded));
  const next = migrations[recorded]?.edge?.dirName;
  const nextStart = `so the next run starts at migration ${JSON.stringify(next)}`;
  const sentences: string[] = [];
  if (done !== undefined) {
    const finished = `${capitalized(done.names)} finished and ${done.one ? 'is' : 'are'} recorded`;
    sentences.push(
      failed !== undefined || signatureMoved || next === undefined
        ? `${finished}.`
        : `${finished}, ${nextStart}.`,
    );
  }
  if (failed !== undefined && !signatureMoved) {
    const { names, one } = failed;
    sentences.push(
      recording?.committing === true
        ? `The write that records ${names} failed, so ${one ? 'it' : 'they'} may be recorded or not. migration status shows whether ${one ? 'it is' : 'they are'} still pending.`
        : `${capitalized(names)} could not be recorded, ${nextStart} again.`,
    );
  }
  return sentences.length === 0 ? undefined : sentences.join(' ');
}
