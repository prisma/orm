import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { MigrationGraph } from '@internal/migration-tools/graph';
import type { NamedRef } from '@internal/migration-tools/refs';
import { describe, expect, it } from 'vitest';
import {
  checkRunPolicies,
  declaredChangeOf,
} from '../../src/control-api/operations/database-policies';
import { buildGraph, entry } from '../utils/graph-helpers';

const ORIGIN = 'a'.repeat(64);
const TARGET = 'b'.repeat(64);
const MIGRATE_ONLY: DatabasePolicies = { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] };

const LEADS_TO_TARGET = buildGraph([
  entry(EMPTY_CONTRACT_HASH, ORIGIN, 'm1'),
  entry(ORIGIN, TARGET, 'm2'),
]);

function check(args: {
  readonly command: 'db update' | 'db migrate' | 'db sign';
  readonly inForce: DatabasePolicies;
  readonly declared?: { readonly change: readonly ('migrate' | 'reconcile')[] };
  readonly ref?: NamedRef;
  readonly permitPolicyChange: boolean;
  readonly overrideChangePolicy?: boolean;
  readonly graph?: MigrationGraph;
  readonly signatureHash?: string;
}) {
  const ref =
    args.ref ??
    (args.declared === undefined
      ? undefined
      : { name: 'production', hash: TARGET, invariants: [], policies: args.declared });
  return checkRunPolicies({
    command: args.command,
    app: {
      spaceId: 'app',
      graph: args.graph ?? buildGraph([]),
      refs: ref === undefined ? {} : { [ref.name]: ref },
      emittedHash: TARGET,
    },
    signatures: new Map([['app', { storageHash: args.signatureHash ?? ORIGIN, invariants: [] }]]),
    inForce: args.inForce,
    ref,
    permitPolicyChange: args.permitPolicyChange,
    overrideChangePolicy: args.overrideChangePolicy ?? false,
    targetHash: TARGET,
    invocation: undefined,
  });
}

function recoveryOf(result: ReturnType<typeof check>): string | undefined {
  return result.ok ? undefined : result.failure.toEnvelope().fix;
}

describe('declaredChangeOf', () => {
  const recorded = (change: readonly string[]) => ({
    policies: {
      change,
      dataProtection: {
        dataLoss: 'data-loss-forbidden',
        accessWidening: 'access-widening-with-consent',
      },
    },
  });
  const nothing = { policies: undefined };
  const both = ['migrate', 'reconcile'] as const;

  it.each([
    { case: 'nothing is declared', config: nothing, ref: undefined, declared: undefined },
    {
      case: 'both ways are recorded, which may be the default',
      config: recorded(both),
      ref: undefined,
      declared: undefined,
    },
    {
      case: 'the recorded way comes before the ref',
      config: recorded(['reconcile']),
      ref: ['migrate'] as const,
      declared: ['reconcile'],
    },
    {
      case: 'the ref comes before a record of both ways',
      config: recorded(both),
      ref: ['migrate'] as const,
      declared: ['migrate'],
    },
    { case: 'the ref declares both ways', config: nothing, ref: both, declared: both },
  ])('gives $declared when $case', ({ config, ref, declared }) => {
    expect(
      declaredChangeOf(config, ref === undefined ? undefined : { policies: { change: ref } }),
    ).toEqual(declared);
  });

  it('gives nothing for a ref that declares only a data protection policy', () => {
    const ref = { policies: { dataProtection: { dataLoss: 'data-loss-forbidden' } } } as const;

    expect(declaredChangeOf(recorded(both), ref)).toBeUndefined();
  });
});

describe('checkRunPolicies', () => {
  it.each(['db update', 'db sign'] as const)(
    'advises %s, refused on a database that changes only through migrations, to run db migrate to the target alone when migrations already lead there',
    (command) => {
      const recovery = `Migrations on disk already lead from the database to \`${TARGET}\`, so a migration planned now would be a second path between the same two contracts, and \`db migrate\` applies only one of them. Apply them with \`{bin} db migrate --to ${TARGET}\`, which names the migration.ts to change if one of them fails.`;
      const result = check({
        command,
        inForce: MIGRATE_ONLY,
        permitPolicyChange: false,
        graph: LEADS_TO_TARGET,
      });

      expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
        fix: recovery,
        nextActions: [{ kind: 'user-choice', label: recovery }],
      });
    },
  );

  it.each(['db update', 'db sign'] as const)(
    'tells %s, refused on a database already at the target, that there is nothing to apply, with no command',
    (command) => {
      expect(
        recoveryOf(
          check({
            command,
            inForce: MIGRATE_ONLY,
            permitPolicyChange: false,
            graph: LEADS_TO_TARGET,
            signatureHash: TARGET,
          }),
        ),
      ).toBe(
        `The database is already at \`${TARGET}\` and records every invariant it requires, so there is no migration to apply.`,
      );
    },
  );

  it('advises authoring a migration that provides the invariant for db update --to a ref whose invariant no migration on the path provides', () => {
    expect(
      recoveryOf(
        check({
          command: 'db update',
          inForce: MIGRATE_ONLY,
          permitPolicyChange: false,
          graph: LEADS_TO_TARGET,
          ref: { name: 'production', hash: TARGET, invariants: ['seeded'] },
        }),
      ),
    ).toBe(
      `Author a migration with \`{bin} migration plan --from ${ORIGIN} --to production\`; then add to it a \`dataTransform\` with \`invariantId\` "seeded"; then run the migration.ts that plan writes with \`node <migration directory>/migration.ts\`; then run \`{bin} db migrate --to production\`.`,
    );
  });

  it('prints no migration plan when the database is at the ref contract and lacks an invariant no migration on disk provides', () => {
    const recovery = recoveryOf(
      check({
        command: 'db update',
        inForce: MIGRATE_ONLY,
        permitPolicyChange: true,
        graph: LEADS_TO_TARGET,
        signatureHash: TARGET,
        ref: { name: 'production', hash: TARGET, invariants: ['seeded', 'indexed'] },
      }),
    );

    expect(recovery).not.toContain('{bin} migration plan');
    expect(recovery).toBe(
      `The database is at \`production\`, but its contract signature does not record data changes "indexed" and "seeded", which \`production\` requires. No migration from \`production\` to itself provides them, and \`migration plan\` cannot write one, because a plan from a contract to itself is empty. Write a migration from \`production\` to itself that provides "indexed" and "seeded". Run \`{bin} migration new --from ${TARGET} --name indexed_seeded\`. In the new migration.ts, add one \`dataTransform\` for each of "indexed" and "seeded", with that name as its \`invariantId\`. Run that migration.ts with \`node <migration directory>/migration.ts\`. Then run \`{bin} db migrate --to production --permit-policy-change\`.`,
    );
  });

  it('says to emit the contract the database is at before migration new when the emitted contract is another', () => {
    const recovery = recoveryOf(
      check({
        command: 'db update',
        inForce: MIGRATE_ONLY,
        permitPolicyChange: false,
        graph: LEADS_TO_TARGET,
        signatureHash: ORIGIN,
        ref: { name: 'staging', hash: ORIGIN, invariants: ['seeded'] },
      }),
    );

    expect(recovery).toBe(
      `The database is at \`staging\`, but its contract signature does not record data changes "seeded", which \`staging\` requires. No migration from \`staging\` to itself provides them, and \`migration plan\` cannot write one, because a plan from a contract to itself is empty. Write a migration from \`staging\` to itself that provides "seeded". \`migration new\` writes a migration that ends at the emitted contract, which is not \`staging\`, so make \`staging\` the emitted contract first. Change your contract source so it describes \`staging\`. Run \`{bin} contract emit\`. Run \`{bin} migration new --from ${ORIGIN} --name seeded\`. Change your contract source back. Run \`{bin} contract emit\` again, because \`db update\` and \`migration plan\` use the emitted contract. In the new migration.ts, add a \`dataTransform\` with \`invariantId\` "seeded". Run that migration.ts with \`node <migration directory>/migration.ts\`. Then run \`{bin} db migrate --to staging\`.`,
    );
  });

  it('says in words what migration is needed, and why no command writes it, when no migration starts or ends at the contract the database is at', () => {
    const recovery = recoveryOf(
      check({
        command: 'db update',
        inForce: MIGRATE_ONLY,
        permitPolicyChange: false,
        graph: buildGraph([]),
        signatureHash: ORIGIN,
        ref: { name: 'staging', hash: ORIGIN, invariants: ['seeded'] },
      }),
    );

    expect(recovery).toContain(
      'Write a migration from `staging` to itself that provides "seeded". `migration new` cannot start at `staging`, because no migration starts or ends there, so write this one by hand. In its migration.ts, add a `dataTransform` with `invariantId` "seeded".',
    );
    expect(recovery).not.toContain('{bin} migration new');
  });

  it('advises db migrate when the database is at the ref contract but lacks an invariant a migration on disk provides', () => {
    const seeds = { ...entry(TARGET, TARGET, 'm3'), invariants: ['seeded'] };
    expect(
      recoveryOf(
        check({
          command: 'db update',
          inForce: MIGRATE_ONLY,
          permitPolicyChange: false,
          graph: buildGraph([...LEADS_TO_TARGET.migrationByHash.values(), seeds]),
          signatureHash: TARGET,
          ref: { name: 'production', hash: TARGET, invariants: ['seeded'] },
        }),
      ),
    ).toBe(
      'Migrations on disk already lead from the database to `production`, so a migration planned now would be a second path between the same two contracts, and `db migrate` applies only one of them. Apply them with `{bin} db migrate --to production`, which names the migration.ts to change if one of them fails.',
    );
  });

  it('refuses db update when the database changes only through migrations, naming the signature', () => {
    const result = check({
      command: 'db update',
      inForce: MIGRATE_ONLY,
      permitPolicyChange: false,
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
      why: 'The database records change: migrate, so db update may not move it.',
      meta: { spaceId: 'app', command: 'db update', change: ['migrate'] },
    });
  });

  it('refuses, with consent, a ref whose declared change policy forbids the command, naming the ref', () => {
    const result = check({
      command: 'db update',
      inForce: DEFAULT_DATABASE_POLICIES,
      declared: { change: ['migrate'] },
      permitPolicyChange: true,
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
      why: 'production declares change: migrate, so db update may not move it.',
      meta: { spaceId: 'app', command: 'db update', change: ['migrate'] },
    });
  });

  it('permits a run the change policy forbids when told to override it, and writes nothing', () => {
    const result = check({
      command: 'db sign',
      inForce: MIGRATE_ONLY,
      permitPolicyChange: false,
      overrideChangePolicy: true,
    });

    expect(result.ok ? result.value : result.failure).toEqual({
      inForce: MIGRATE_ONLY,
      toWrite: undefined,
    });
  });

  it('still refuses a ref whose policies differ from those in force when told to override the change policy', () => {
    const result = check({
      command: 'db migrate',
      inForce: MIGRATE_ONLY,
      declared: { change: ['reconcile', 'migrate'] },
      permitPolicyChange: false,
      overrideChangePolicy: true,
    });

    expect(result.ok ? undefined : result.failure.toEnvelope().code).toBe(
      'MIGRATION.POLICY_MISMATCH',
    );
  });

  it('writes nothing when the ref declares only settings already in force', () => {
    const result = check({
      command: 'db migrate',
      inForce: DEFAULT_DATABASE_POLICIES,
      declared: { change: ['reconcile', 'migrate'] },
      permitPolicyChange: false,
    });

    expect(result.ok ? result.value : result.failure).toEqual({
      inForce: DEFAULT_DATABASE_POLICIES,
      toWrite: undefined,
    });
  });

  it("advises db update to the ref the user named when the signature's policy refuses db migrate", () => {
    const result = check({
      command: 'db migrate',
      inForce: { ...DEFAULT_DATABASE_POLICIES, change: ['reconcile'] },
      ref: {
        name: 'production',
        hash: TARGET,
        invariants: [],
        policies: { dataProtection: { dataLoss: 'data-loss-forbidden' } },
      },
      permitPolicyChange: true,
    });
    const reconcile = '{bin} db update --to production --permit-policy-change';

    expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
      summary: "This database's change policy permits only db update",
      why: 'The database records change: reconcile, so db migrate may not move it.',
      nextActions: [
        {
          kind: 'run-command',
          label:
            "Reconcile the database. db update drops what the target contract does not have, which may be another branch's work",
          command: reconcile,
        },
      ],
    });
  });
});
