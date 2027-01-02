import type { ControlPolicy } from '@internal/contract/types';
import type {
  DiffSubjectGranularity,
  NodeMismatchExplanation,
  SchemaDiffIssue,
  VerifierOutcome,
} from '@internal/framework-components/control';
import { canonicalize, indexLookupKey } from '@internal/mongo-contract';
import {
  deepEqual,
  type MongoSchemaCollection,
  type MongoSchemaIndex,
  type MongoSchemaIR,
} from '@internal/mongo-schema-ir';
import { ifDefined } from '@internal/utils/defined';
import { verifierDisposition } from './schema-verify/verifier-disposition';

/**
 * The Mongo schema diff, issue-only: `failures` carry the verdict (a verify
 * passes exactly when it is empty), `warnings` the surviving warn-graded
 * findings (live-only extras in non-strict mode, `observed` subjects).
 *
 * Each issue's `path` carries the coordinate — `[collectionName]` for a
 * whole-collection finding, `[collectionName, 'index:…' | 'validator' |
 * 'validator:…' | 'options']` for an auxiliary, where `validator:…` names one
 * condition a validator has beside its `$jsonSchema` — and `expected`/`actual` carry the real
 * Mongo schema-IR node the finding concerns.
 */
export interface MongoSchemaDiff {
  readonly failures: readonly SchemaDiffIssue[];
  readonly warnings: readonly SchemaDiffIssue[];
}

/**
 * Reconciles a control-policy disposition with the Mongo family's strict-mode
 * contract for live-only extras — the single point where `strict` and the
 * control policy meet.
 *
 * The control policy decides first; only a `fail` is reconciled against the
 * caller's base outcome. Call sites grade a live-only extra with
 * `strict ? 'fail' : 'warn'` and a declared missing/mismatch with `fail`, so
 * this one step encodes the whole matrix:
 *
 * | live-vs-declared                    | strict   | non-strict |
 * |-------------------------------------|----------|------------|
 * | declared missing / mismatch         | fail     | fail       |
 * | live-only extra (managed/tolerated) | fail     | warn       |
 * | live-only extra (external)          | suppress (extras ignored, both modes) |
 * | anything (observed)                 | warn (both modes)     |
 *
 * `tolerated` does not diverge from `managed` on a non-strict extra index:
 * both soften to `warn`, because the softening comes from the base outcome the
 * caller already computed from `strict`, not from per-policy special-casing.
 */
function emitMongoIssueUnderControlPolicy(
  controlPolicy: ControlPolicy,
  issue: SchemaDiffIssue,
  baseOutcome: 'fail' | 'warn',
  failures: SchemaDiffIssue[],
  warnings: SchemaDiffIssue[],
): VerifierOutcome {
  const disposition = verifierDisposition(controlPolicy, issue);
  const outcome = disposition === 'fail' ? baseOutcome : disposition;
  if (outcome === 'suppress') {
    return 'suppress';
  }
  if (outcome === 'warn') {
    warnings.push(issue);
  } else {
    failures.push(issue);
  }
  return outcome;
}

function isCollectionIssue(issue: SchemaDiffIssue): boolean {
  return issue.path.length === 1;
}

export function classifyDiffSubjectGranularity(issue: SchemaDiffIssue): DiffSubjectGranularity {
  return isCollectionIssue(issue) ? 'entity' : 'auxiliary';
}

/** The kind a contract's storage lists the issue's subject under, which `db verify` compares with the collections the contract spaces declare. */
export function classifyDiffEntityKind(issue: SchemaDiffIssue): string | undefined {
  return isCollectionIssue(issue) ? 'collection' : undefined;
}

export function diffMongoSchemas(
  live: MongoSchemaIR,
  expected: MongoSchemaIR,
  strict: boolean,
  collectionControlPolicy: (collectionName: string) => ControlPolicy,
): MongoSchemaDiff {
  const failures: SchemaDiffIssue[] = [];
  const warnings: SchemaDiffIssue[] = [];

  const allNames = new Set([...live.collectionNames, ...expected.collectionNames]);

  for (const name of [...allNames].sort()) {
    const liveColl = live.collection(name);
    const expectedColl = expected.collection(name);

    if (!liveColl && expectedColl) {
      emitMongoIssueUnderControlPolicy(
        collectionControlPolicy(name),
        {
          path: [name],
          expected: expectedColl,
        },
        'fail',
        failures,
        warnings,
      );
      continue;
    }

    if (liveColl && !expectedColl) {
      emitMongoIssueUnderControlPolicy(
        collectionControlPolicy(name),
        {
          path: [name],
          actual: liveColl,
        },
        strict ? 'fail' : 'warn',
        failures,
        warnings,
      );
      continue;
    }

    const lc = liveColl as MongoSchemaCollection;
    const ec = expectedColl as MongoSchemaCollection;
    const controlPolicy = collectionControlPolicy(name);
    diffIndexes(name, lc, ec, strict, controlPolicy, failures, warnings);
    diffValidator(name, lc, ec, strict, controlPolicy, failures, warnings);
    diffOptions(name, lc, ec, strict, controlPolicy, failures, warnings);
  }

  return { failures, warnings };
}

const UNFINISHED_INDEX_EXPLANATION: NodeMismatchExplanation = {
  text: 'MongoDB is still creating this index, and removes it again if a document violates it, for example by repeating a value of a unique index. Prisma treats it as missing until MongoDB has finished it.',
  cause: 'in-progress',
};

/** What `db verify` says of a condition or a validator that only the database has; `origin` says where it comes from. The command line advises `db update` for every difference, and that deletes it in a managed collection of the application. An extension's collections are changed only by the extension's migrations, and the comparison isn't told whose collection this is. */
function onlyInDatabase(
  what: string,
  origin: string,
  controlPolicy: ControlPolicy,
  withoutSchema = false,
): NodeMismatchExplanation {
  const keep = withoutSchema
    ? "db verify fails until the $jsonSchema of the contract is there, too. If the collection belongs to the application's contract, run db update, which adds the $jsonSchema, deletes this and prints a line for mongosh that puts it back"
    : "If the collection belongs to the application's contract, db update deletes it, so to keep it, don't run db update. Run db verify without --strict then";
  return {
    cause: 'differs',
    text:
      controlPolicy === 'managed'
        ? `${origin}. The database may hold the only copy, so ask first what it is for. ${keep}`
        : `Prisma leaves ${what} alone, because the control policy of the collection is ${controlPolicy}`,
  };
}

function diffIndexes(
  collName: string,
  live: MongoSchemaCollection,
  expected: MongoSchemaCollection,
  strict: boolean,
  collectionControlPolicy: ControlPolicy,
  failures: SchemaDiffIssue[],
  warnings: SchemaDiffIssue[],
): void {
  const liveLookup = new Map<string, MongoSchemaIndex>();
  for (const idx of live.indexes) liveLookup.set(indexLookupKey(idx), idx);

  const expectedLookup = new Map<string, MongoSchemaIndex>();
  for (const idx of expected.indexes) expectedLookup.set(indexLookupKey(idx), idx);

  for (const [key, idx] of expectedLookup) {
    const liveIdx = liveLookup.get(key);
    const unfinished =
      liveIdx?.name === idx.name && liveIdx.building ? UNFINISHED_INDEX_EXPLANATION : undefined;
    if (liveIdx?.name !== idx.name || unfinished !== undefined) {
      emitMongoIssueUnderControlPolicy(
        collectionControlPolicy,
        {
          path: [collName, `index:${idx.name}`],
          expected: idx,
          ...ifDefined('actual', liveIdx),
          ...ifDefined('explanation', unfinished),
        },
        'fail',
        failures,
        warnings,
      );
    }
  }

  for (const [key, idx] of liveLookup) {
    if (!expectedLookup.has(key)) {
      emitMongoIssueUnderControlPolicy(
        collectionControlPolicy,
        {
          path: [collName, `index:${idx.name}`],
          actual: idx,
        },
        strict ? 'fail' : 'warn',
        failures,
        warnings,
      );
    }
  }
}

function diffValidator(
  collName: string,
  live: MongoSchemaCollection,
  expected: MongoSchemaCollection,
  strict: boolean,
  collectionControlPolicy: ControlPolicy,
  failures: SchemaDiffIssue[],
  warnings: SchemaDiffIssue[],
): void {
  if (!live.validator && !expected.validator) return;

  if (expected.validator && !live.validator) {
    emitMongoIssueUnderControlPolicy(
      collectionControlPolicy,
      {
        path: [collName, 'validator'],
        expected: expected.validator,
      },
      'fail',
      failures,
      warnings,
    );
    return;
  }

  if (!expected.validator && live.validator) {
    emitMongoIssueUnderControlPolicy(
      collectionControlPolicy,
      {
        path: [collName, 'validator'],
        actual: live.validator,
        explanation: onlyInDatabase(
          'this validator',
          'The contract has no validator for this collection. This one can come from an earlier contract, from a migration.ts, or from somebody who added it by hand',
          collectionControlPolicy,
        ),
      },
      strict ? 'fail' : 'warn',
      failures,
      warnings,
    );
    return;
  }

  const liveVal = live.validator as NonNullable<typeof live.validator>;
  const expectedVal = expected.validator as NonNullable<typeof expected.validator>;
  const liveSchema = canonicalize(liveVal.jsonSchema);
  const expectedSchema = canonicalize(expectedVal.jsonSchema);

  if (
    liveSchema !== expectedSchema ||
    liveVal.validationLevel !== expectedVal.validationLevel ||
    liveVal.validationAction !== expectedVal.validationAction
  ) {
    emitMongoIssueUnderControlPolicy(
      collectionControlPolicy,
      {
        path: [collName, 'validator'],
        expected: expectedVal,
        actual: liveVal,
      },
      'fail',
      failures,
      warnings,
    );
  }

  for (const condition of Object.keys(liveVal.otherConditions ?? {})) {
    emitMongoIssueUnderControlPolicy(
      collectionControlPolicy,
      {
        path: [collName, `validator:${condition}`],
        actual: liveVal,
        explanation: onlyInDatabase(
          `the condition ${condition}`,
          `Somebody added the condition ${condition} by hand or in a migration.ts, and a contract can't hold it`,
          collectionControlPolicy,
          Object.keys(liveVal.jsonSchema).length === 0,
        ),
      },
      strict ? 'fail' : 'warn',
      failures,
      warnings,
    );
  }
}

function diffOptions(
  collName: string,
  live: MongoSchemaCollection,
  expected: MongoSchemaCollection,
  strict: boolean,
  collectionControlPolicy: ControlPolicy,
  failures: SchemaDiffIssue[],
  warnings: SchemaDiffIssue[],
): void {
  if (!live.options && !expected.options) return;

  if (!expected.options && live.options) {
    emitMongoIssueUnderControlPolicy(
      collectionControlPolicy,
      {
        path: [collName, 'options'],
        actual: live.options,
      },
      strict ? 'fail' : 'warn',
      failures,
      warnings,
    );
    return;
  }

  if (deepEqual(live.options, expected.options)) {
    return;
  }

  emitMongoIssueUnderControlPolicy(
    collectionControlPolicy,
    {
      path: [collName, 'options'],
      ...ifDefined('expected', expected.options),
      ...ifDefined('actual', live.options),
    },
    'fail',
    failures,
    warnings,
  );
}
