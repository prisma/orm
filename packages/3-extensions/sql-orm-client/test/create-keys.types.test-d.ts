import { describe, expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import type { ResolvedCreateInput } from '../src/types';
import type { Contract } from './fixtures/create-keys/generated/contract';

declare const projects: Collection<Contract, 'Project'>;
declare const people: Collection<Contract, 'Person'>;
declare const profiles: Collection<Contract, 'Profile'>;
declare const tasks: Collection<Contract, 'Task'>;
declare const taskComments: Collection<Contract, 'TaskComment'>;
declare const assignments: Collection<Contract, 'Assignment'>;
declare const badges: Collection<Contract, 'Badge'>;
declare const documents: Collection<Contract, 'Document'>;
declare const shares: Collection<Contract, 'Share'>;
declare const eightKeys: Collection<Contract, 'EightKeys'>;
declare const nineKeys: Collection<Contract, 'NineKeys'>;

const bugs = tasks.variant('bug');
const features = tasks.variant('feature');

describe('a required foreign key of one relation', () => {
  test('is given by its field or by the callback of its relation', () => {
    bugs.create({ title: 'Crash', severity: 'high', projectId: 1 });
    bugs.create({
      title: 'Crash',
      severity: 'high',
      project: (project) => project.connect({ id: 1 }),
    });
    features.create({
      title: 'Export',
      priority: 1,
      project: (project) => project.connect({ id: 1 }),
    });
    taskComments.create({ body: 'Seen', taskId: 1 });
    taskComments.create({ body: 'Seen', task: (task) => task.connect({ id: 1 }) });
    taskComments.create({
      body: 'Seen',
      task: (task) =>
        task.variant('bug').create({ title: 'Crash', severity: 'high', projectId: 1 }),
    });
  });

  test('is given by its field beside the callback of another relation', () => {
    bugs.create({
      title: 'Crash',
      severity: 'high',
      projectId: 1,
      comments: (comments) => comments.create([{ body: 'Seen' }]),
    });
    bugs.create({
      title: 'Crash',
      severity: 'high',
      project: (project) => project.connect({ id: 1 }),
      comments: (comments) => comments.create([{ body: 'Seen' }]),
    });
  });

  test('is not given by the callback of another relation', () => {
    // @ts-expect-error projectId is required
    bugs.create({ title: 'Crash', severity: 'high' });
    // @ts-expect-error projectId is required
    bugs.create({
      title: 'Crash',
      severity: 'high',
      comments: (comments) => comments.create([{ body: 'Seen' }]),
    });
    // @ts-expect-error projectId is required
    features.create({
      title: 'Export',
      priority: 1,
      comments: (comments) => comments.create([{ body: 'Seen' }]),
    });
    // @ts-expect-error projectId is required
    bugs.create({
      title: 'Crash',
      severity: 'high',
      project: undefined,
      comments: (comments) => comments.create([{ body: 'Seen' }]),
    });
    // @ts-expect-error personId is required
    profiles.create({ bio: 'Hi', badges: (related) => related.create([{ label: 'New' }]) });
    profiles.create({ bio: 'Hi', person: (person) => person.connect({ id: 1 }) });
  });
});

test('each of two required keys needs its field or its own relation', () => {
  assignments.create({ role: 'lead', projectId: 1, personId: 1 });
  assignments.create({
    role: 'lead',
    projectId: 1,
    person: (person) => person.connect({ id: 1 }),
  });
  assignments.create({
    role: 'lead',
    personId: 1,
    project: (project) => project.connect({ id: 1 }),
  });
  assignments.create({
    role: 'lead',
    project: (project) => project.connect({ id: 1 }),
    person: (person) => person.create({ id: 2, name: 'Ada' }),
  });
  // @ts-expect-error projectId and personId are required
  assignments.create({ role: 'lead' });
  // @ts-expect-error personId is required
  assignments.create({ role: 'lead', project: (project) => project.connect({ id: 1 }) });
  // @ts-expect-error projectId is required
  assignments.create({ role: 'lead', person: (person) => person.connect({ id: 1 }) });
  // @ts-expect-error role is required
  assignments.create({ projectId: 1, person: (person) => person.connect({ id: 1 }) });
});

test('a key two relations share is given by its field or by either relation', () => {
  badges.create({ label: 'New', personId: 1 });
  badges.create({ label: 'New', person: (person) => person.connect({ id: 1 }) });
  badges.create({ label: 'New', profile: (profile) => profile.connect({ personId: 1 }) });
  // @ts-expect-error personId is required
  badges.create({ label: 'New' });
});

test('a compound key needs every field, or its relation', () => {
  documents.create({ title: 'Plan', tenantId: 1, folderNumber: 2 });
  documents.create({
    title: 'Plan',
    folder: (folder) => folder.connect({ tenantId: 1, number: 2 }),
  });
  // @ts-expect-error folderNumber is required
  documents.create({ title: 'Plan', tenantId: 1 });
  // @ts-expect-error tenantId is required
  documents.create({ title: 'Plan', folderNumber: 2 });
});

test('a relation gives only its own fields of two compound keys that share one', () => {
  shares.create({ tenantId: 1, folderNumber: 2, accountNumber: 3 });
  shares.create({
    accountNumber: 3,
    folder: (folder) => folder.connect({ tenantId: 1, number: 2 }),
  });
  shares.create({
    folder: (folder) => folder.connect({ tenantId: 1, number: 2 }),
    account: (account) => account.connect({ tenantId: 1, number: 3 }),
  });
  // @ts-expect-error accountNumber is required
  shares.create({ folder: (folder) => folder.connect({ tenantId: 1, number: 2 }) });
  // @ts-expect-error folderNumber is required
  shares.create({
    account: (account) => account.connect({ tenantId: 1, number: 3 }),
    tenantId: 1,
  });
});

test('a field that other models point to is not given by a relation those models hold the key for', () => {
  projects.create({ id: 1, name: 'Launch' });
  projects.create({
    id: 1,
    name: 'Launch',
    assignments: (related) => related.create([{ role: 'lead', personId: 1 }]),
  });
  // @ts-expect-error id is required
  projects.create({ name: 'Launch' });
  // @ts-expect-error id is required
  projects.create({
    name: 'Launch',
    assignments: (related) => related.create([{ role: 'lead', personId: 1 }]),
  });
  // @ts-expect-error id is required
  people.create({ name: 'Ada', profile: (profile) => profile.create({ bio: 'Hi' }) });
});

describe('the number of required keys the types check one by one', () => {
  test('at eight, each key needs its field or its own relation', () => {
    eightKeys.create({
      label: 'x',
      project1: (project) => project.connect({ id: 1 }),
      key2: 1,
      key3: 1,
      key4: 1,
      key5: 1,
      key6: 1,
      key7: 1,
      key8: 1,
    });
    // @ts-expect-error key8 is required
    eightKeys.create({
      label: 'x',
      project1: (project) => project.connect({ id: 1 }),
      key2: 1,
      key3: 1,
      key4: 1,
      key5: 1,
      key6: 1,
      key7: 1,
    });
  });

  test('at nine, a row needs all keys or one callback of a relation that holds one', () => {
    nineKeys.create({
      label: 'x',
      key1: 1,
      key2: 1,
      key3: 1,
      key4: 1,
      key5: 1,
      key6: 1,
      key7: 1,
      key8: 1,
      key9: 1,
    });
    nineKeys.create({
      label: 'x',
      project1: (project) => project.connect({ id: 1 }),
      key2: 1,
      key3: 1,
      key4: 1,
      key5: 1,
      key6: 1,
      key7: 1,
      key8: 1,
      key9: 1,
    });
    nineKeys.create({ label: 'x', project1: (project) => project.connect({ id: 1 }) });
    // @ts-expect-error key9 is required
    nineKeys.create({
      label: 'x',
      key1: 1,
      key2: 1,
      key3: 1,
      key4: 1,
      key5: 1,
      key6: 1,
      key7: 1,
      key8: 1,
    });
  });
});

describe('generic code that creates rows compiles', () => {
  test('in a class and a function whose model is a type parameter', () => {
    type Keyed = 'Assignment' | 'Badge' | 'Project';
    class Repository<Model extends Keyed> extends Collection<Contract, Model> {
      add(row: ResolvedCreateInput<Contract, Model, undefined>) {
        return this.create(row);
      }
    }
    function add<Model extends Keyed>(
      collection: Collection<Contract, Model>,
      row: ResolvedCreateInput<Contract, Model, undefined>,
    ) {
      return collection.create(row);
    }
    add(assignments, { role: 'lead', projectId: 1, personId: 1 });
    expectTypeOf<Repository<'Assignment'>['add']>()
      .parameter(0)
      .toExtend<{ role: string; projectId: number; personId: number }>();
  });

  test('in a method of a custom collection class', () => {
    class AssignmentCollection extends Collection<Contract, 'Assignment'> {
      lead(projectId: number, personId: number) {
        return this.create({ role: 'lead', projectId, person: (p) => p.connect({ id: personId }) });
      }

      forward(row: Parameters<typeof assignments.create>[0]) {
        return this.create(row);
      }
    }
    expectTypeOf<AssignmentCollection>().toHaveProperty('lead');
  });
});

test('Parameters of create is a complete row, or one whose own relations give the keys', () => {
  type AssignmentRow = Parameters<typeof assignments.create>[0];
  expectTypeOf<{ role: string; projectId: number; personId: number }>().toExtend<AssignmentRow>();
  expectTypeOf<{ role: string; projectId: number }>().not.toExtend<AssignmentRow>();
  const linked: AssignmentRow = {
    role: 'lead',
    projectId: 1,
    person: (person) => person.connect({ id: 1 }),
  };

  type BugRow = Parameters<typeof bugs.create>[0];
  expectTypeOf<{ title: string; severity: string; projectId: number }>().toExtend<BugRow>();
  // @ts-expect-error projectId is required
  const unlinked: BugRow = {
    title: 'Crash',
    severity: 'high',
    comments: (comments) => comments.create([{ body: 'Seen' }]),
  };
  expectTypeOf([linked, unlinked]).toExtend<readonly unknown[]>();
});
