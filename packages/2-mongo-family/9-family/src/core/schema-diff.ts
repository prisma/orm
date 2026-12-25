import type { ControlPolicy } from '@internal/contract/types';
import type {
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

/** Says what the ways on are, because the command's own advice is `db update`, which deletes the rule, or a change of the contract, which cannot hold it. */
function addedByHand(collection: string, what: string): NodeMismatchExplanation {
  return {
    cause: 'differs',
    text: `Somebody added ${what}, and the database may hold the only copy. A contract cannot hold it, and db update removes it. So ask first what it is for, and look at it in mongosh: db.getCollectionInfos({ name: ${JSON.stringify(collection)} })[0].options.validator. To keep it, go on without --strict, or set controlPolicy: 'external' on the model, which only a contract written in TypeScript can do and which leaves the indexes of the collection to you too`,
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
    if (liveIdx === undefined || liveIdx.name !== idx.name) {
      emitMongoIssueUnderControlPolicy(
        collectionControlPolicy,
        {
          path: [collName, `index:${idx.name}`],
          expected: idx,
          ...ifDefined('actual', liveIdx),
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
        explanation: addedByHand(collName, 'this validator, for which the contract has none'),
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
        explanation: addedByHand(collName, `the condition ${condition} to this validator`),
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
