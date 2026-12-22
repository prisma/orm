import postgresAdapter from '@internal/adapter-postgres/runtime';
import { Collection, orm } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget, { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import type { Contract } from './fixtures/create-keys/generated/contract';
import contractJson from './fixtures/create-keys/generated/contract.json' with { type: 'json' };
import { timeouts, withPushedContractRuntime } from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

const contract = new PostgresContractSerializer().deserializeContract<Contract>(contractJson);
const context = createExecutionContext({
  contract,
  stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),
});
const options = { namespaceId: 'public' };

function collections(runtime: PgIntegrationRuntime) {
  const ctx = { runtime, context };
  return {
    projects: new Collection(ctx, 'Project', options),
    people: new Collection(ctx, 'Person', options),
    tasks: new Collection(ctx, 'Task', options),
    assignments: new Collection(ctx, 'Assignment', options),
    badges: new Collection(ctx, 'Badge', options),
    folders: new Collection(ctx, 'Folder', options),
    accounts: new Collection(ctx, 'Account', options),
    documents: new Collection(ctx, 'Document', options),
    shares: new Collection(ctx, 'Share', options),
  };
}

/** The message of the database's refusal of a row with no value in a required column. */
async function databaseRefusalOf(call: () => PromiseLike<unknown>): Promise<string> {
  try {
    await call();
  } catch (error) {
    if (error instanceof Error) {
      return error.message;
    }
    throw error;
  }
  throw new Error('expected the database to refuse the row');
}

function missing(column: string): unknown {
  return expect.stringContaining(`null value in column "${column}"`);
}

describe('integration/create-keys', () => {
  it(
    'the callback of the relation that holds a required key gives it',
    async () => {
      await withPushedContractRuntime(contract, async (runtime) => {
        const db = collections(runtime);
        await db.projects.create({ id: 7, name: 'Launch' });
        await db.people.create({
          id: 3,
          name: 'Ada',
          profile: (profile) => profile.create({ bio: 'Hi' }),
        });
        await db.folders.create({ tenantId: 1, number: 2, name: 'Plans' });
        await db.accounts.create({ tenantId: 1, number: 5, name: 'Acme' });

        expect({
          bug: await db.tasks.variant('bug').create({
            title: 'Crash',
            severity: 'high',
            project: (project) => project.connect({ id: 7 }),
          }),
          feature: await db.tasks.variant('feature').create({
            title: 'Export',
            priority: 1,
            project: (project) => project.connect({ id: 7 }),
          }),
          twoKeys: await db.assignments.create({
            role: 'lead',
            project: (project) => project.connect({ id: 7 }),
            person: (person) => person.connect({ id: 3 }),
          }),
          oneOfTwoKeys: await db.assignments.create({
            role: 'lead',
            projectId: 7,
            person: (person) => person.connect({ id: 3 }),
          }),
          sharedKey: await db.badges.create({
            label: 'New',
            profile: (profile) => profile.connect({ personId: 3 }),
          }),
          compoundKey: await db.documents.create({
            title: 'Plan',
            folder: (folder) => folder.connect({ tenantId: 1, number: 2 }),
          }),
          sharedField: await db.shares.create({
            accountNumber: 5,
            folder: (folder) => folder.connect({ tenantId: 1, number: 2 }),
          }),
        }).toEqual({
          bug: { id: 1, title: 'Crash', type: 'bug', projectId: 7, severity: 'high' },
          feature: { id: 2, title: 'Export', type: 'feature', projectId: 7, priority: 1 },
          twoKeys: { id: 1, role: 'lead', projectId: 7, personId: 3 },
          oneOfTwoKeys: { id: 2, role: 'lead', projectId: 7, personId: 3 },
          sharedKey: { id: 1, label: 'New', personId: 3 },
          compoundKey: { id: 1, title: 'Plan', tenantId: 1, folderNumber: 2 },
          sharedField: { id: 1, tenantId: 1, folderNumber: 2, accountNumber: 5 },
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'the callback of another relation gives no value, and the database refuses the row',
    async () => {
      await withPushedContractRuntime(contract, async (runtime) => {
        const db = collections(runtime);
        await db.projects.create({ id: 7, name: 'Launch' });
        await db.folders.create({ tenantId: 1, number: 2, name: 'Plans' });

        expect({
          bug: await databaseRefusalOf(() =>
            // @ts-expect-error projectId is required
            db.tasks.variant('bug').create({
              title: 'Crash',
              severity: 'high',
              comments: (comments) => comments.create([{ body: 'Seen' }]),
            }),
          ),
          feature: await databaseRefusalOf(() =>
            // @ts-expect-error projectId is required
            db.tasks.variant('feature').create({
              title: 'Export',
              priority: 1,
              comments: (comments) => comments.create([{ body: 'Seen' }]),
            }),
          ),
          otherKey: await databaseRefusalOf(() =>
            db.assignments
              // @ts-expect-error personId is required
              .create({ role: 'lead', project: (project) => project.connect({ id: 7 }) }),
          ),
          sharedField: await databaseRefusalOf(() =>
            db.shares
              // @ts-expect-error accountNumber is required
              .create({ folder: (folder) => folder.connect({ tenantId: 1, number: 2 }) }),
          ),
          referencedId: await databaseRefusalOf(() =>
            db.people
              // @ts-expect-error id is required
              .create({ name: 'Ada', profile: (profile) => profile.create({ bio: 'Hi' }) }),
          ),
        }).toEqual({
          bug: missing('project_id'),
          feature: missing('project_id'),
          otherKey: missing('person_id'),
          sharedField: missing('account_number'),
          referencedId: missing('id'),
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a variant’s own relation gives the variant’s key, and a base relation the base’s',
    async () => {
      await withPushedContractRuntime(contract, async (runtime) => {
        const db = orm({ runtime, context }).public;
        await db.Project.create({ id: 7, name: 'Launch' });
        await db.Person.create({ id: 3, name: 'Ada' });
        await db.Depot.create({ city: 1, code: 2 });

        expect({
          ownTable: await db.Milestone.create({
            title: 'Beta',
            project: (project) => project.connect({ id: 7 }),
            owner: (owner) => owner.connect({ id: 3 }),
          }),
          throughVariant: await db.Task.variant('milestone').create({
            title: 'Release',
            projectId: 7,
            owner: (owner) => owner.connect({ id: 3 }),
          }),
          baseTable: await db.Incident.create({
            title: 'Outage',
            project: (project) => project.connect({ id: 7 }),
            depot: (depot) => depot.connect({ city: 1, code: 2 }),
          }),
          baseWithoutKeys: await db.Article.create({
            title: 'News',
            editor: (editor) => editor.connect({ id: 3 }),
          }),
        }).toEqual({
          ownTable: { id: 1, title: 'Beta', type: 'milestone', projectId: 7, ownerId: 3 },
          throughVariant: { id: 2, title: 'Release', type: 'milestone', projectId: 7, ownerId: 3 },
          baseTable: {
            id: 3,
            title: 'Outage',
            type: 'incident',
            projectId: 7,
            city: 1,
            depotCode: 2,
          },
          baseWithoutKeys: { id: 1, title: 'News', kind: 'article', editorId: 3 },
        });
        await expect(
          db.Milestone
            // @ts-expect-error ownerId is required
            .create({ title: 'GA', project: (project) => project.connect({ id: 7 }) }),
        ).rejects.toMatchObject({
          code: 'ORM.FIELD_REQUIRED',
          meta: { method: 'create', model: 'Task', field: 'ownerId', variant: 'milestone' },
        });
        expect(
          await databaseRefusalOf(() =>
            db.Milestone
              // @ts-expect-error projectId is required
              .create({ title: 'GA', owner: (owner) => owner.connect({ id: 3 }) }),
          ),
        ).toEqual(missing('project_id'));
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'variant() gives a discriminator that is also a foreign key',
    async () => {
      await withPushedContractRuntime(contract, async (runtime) => {
        const db = orm({ runtime, context }).public;
        await db.Project.create({ id: 7, name: 'Launch' });
        await db.EventType.create({ name: 'deploy' });

        expect(
          await db.Deploy.create({
            target: 'eu',
            project: (project) => project.connect({ id: 7 }),
          }),
        ).toEqual({ id: 1, type: 'deploy', projectId: 7, target: 'eu' });
      });
    },
    timeouts.spinUpPpgDev,
  );
});
