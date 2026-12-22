import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { describe, expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import { orm } from '../src/orm';
import type { ResolvedCreateInput, RuntimeQueryable } from '../src/types';
import type { Contract } from './fixtures/create-keys/generated/contract';
import type { Contract as NamespacesContract } from './fixtures/create-keys-namespaces/generated/contract';

declare const projects: Collection<Contract, 'Project'>;
declare const people: Collection<Contract, 'Person'>;
declare const profiles: Collection<Contract, 'Profile'>;
declare const tasks: Collection<Contract, 'Task'>;
declare const taskComments: Collection<Contract, 'TaskComment'>;
declare const assignments: Collection<Contract, 'Assignment'>;
declare const badges: Collection<Contract, 'Badge'>;
declare const documents: Collection<Contract, 'Document'>;
declare const shares: Collection<Contract, 'Share'>;
declare const tenKeys: Collection<Contract, 'TenKeys'>;
declare const elevenKeys: Collection<Contract, 'ElevenKeys'>;

declare const runtime: RuntimeQueryable;
declare const context: ExecutionContext<Contract>;
declare const namespacesContext: ExecutionContext<NamespacesContract>;

const db = orm({ runtime, context }).public;
const namespaces = orm({ runtime, context: namespacesContext });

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
  // @ts-expect-error tenantId and folderNumber are required
  documents.create({ title: 'Plan', sheets: (sheets) => sheets.create([{}]) });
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

describe('a required key of a variant', () => {
  test('is given by its field or by the callback of the variant’s own relation', () => {
    const base = { title: 'Launch', projectId: 1 };
    tasks.variant('milestone').create({ ...base, ownerId: 1 });
    tasks.variant('milestone').create({ ...base, owner: (owner) => owner.connect({ id: 1 }) });
    db.Milestone.create({ ...base, ownerId: 1 });
    db.Milestone.create({ ...base, owner: (owner) => owner.connect({ id: 1 }) });
    tasks.variant('incident').create({ ...base, city: 1 });
    tasks
      .variant('incident')
      .create({ ...base, depot: (depot) => depot.connect({ city: 1, code: 2 }) });
    db.Incident.create({ ...base, depot: (depot) => depot.connect({ city: 1, code: 2 }) });
  });

  test('and one of the base are each given by their own callback', () => {
    db.Milestone.create({
      title: 'Launch',
      project: (project) => project.connect({ id: 1 }),
      owner: (owner) => owner.connect({ id: 1 }),
    });
    tasks.variant('incident').create({
      title: 'Outage',
      project: (project) => project.connect({ id: 1 }),
      depot: (depot) => depot.connect({ city: 1, code: 2 }),
    });
  });

  test('is not given by a callback of the base, nor the base’s key by one of the variant', () => {
    tasks
      .variant('milestone')
      // @ts-expect-error ownerId is required
      .create({ title: 'Launch', project: (project) => project.connect({ id: 1 }) });
    tasks
      .variant('milestone')
      // @ts-expect-error projectId is required
      .create({ title: 'Launch', owner: (owner) => owner.connect({ id: 1 }) });
    // @ts-expect-error ownerId is required
    db.Milestone.create({ title: 'Launch', project: (project) => project.connect({ id: 1 }) });
    // @ts-expect-error projectId is required
    db.Milestone.create({ title: 'Launch', owner: (owner) => owner.connect({ id: 1 }) });
    tasks
      .variant('incident')
      // @ts-expect-error city is required
      .create({ title: 'Outage', project: (project) => project.connect({ id: 1 }) });
    // @ts-expect-error projectId is required
    db.Incident.create({
      title: 'Outage',
      depot: (depot) => depot.connect({ city: 1, code: 2 }),
    });
  });

  test('is given by its own callback when the base has no required key', () => {
    db.Article.create({ title: 'News', editorId: 1 });
    db.Article.create({ title: 'News', editor: (editor) => editor.connect({ id: 1 }) });
    // @ts-expect-error editorId is required
    db.Article.create({ title: 'News' });
  });
});

test('a discriminator that is also a foreign key is set by the variant', () => {
  const deploys = db.Event.variant('deploy');
  deploys.create({ target: 'eu', projectId: 1 });
  deploys.create({ target: 'eu', project: (project) => project.connect({ id: 1 }) });
  db.Deploy.create({ target: 'eu', project: (project) => project.connect({ id: 1 }) });
  // @ts-expect-error projectId is required
  deploys.create({ target: 'eu', eventType: (type) => type.connect({ name: 'deploy' }) });
  deploys.create({
    target: 'eu',
    // @ts-expect-error the variant sets the discriminator
    type: 'deploy',
    project: (project) => project.connect({ id: 1 }),
  });
});

test('an optional key and one with a default may be left out, and do not stand in for a required one', () => {
  db.Ticket.create({ subject: 'Help', projectId: 1 });
  db.Ticket.create({ subject: 'Help', project: (project) => project.connect({ id: 1 }) });
  // @ts-expect-error projectId is required
  db.Ticket.create({ subject: 'Help', assignee: (person) => person.connect({ id: 1 }) });
  // @ts-expect-error projectId is required
  db.Ticket.create({ subject: 'Help', watcher: (person) => person.connect({ id: 1 }) });
});

test('the key of a required self-relation is given by the side that holds it', () => {
  db.Category.create({ id: 1, name: 'Books', parentId: 1 });
  db.Category.create({ id: 1, name: 'Books', parent: (parent) => parent.connect({ id: 1 }) });
  // @ts-expect-error parentId is required
  db.Category.create({ id: 1, name: 'Books', children: (rows) => rows.connect([{ id: 2 }]) });
});

test('models of one name in two namespaces each need their own key', () => {
  const { shop, library } = namespaces;
  shop.Item.create({ label: 'Pen', order: (order) => order.connect({ id: 1 }) });
  library.Item.create({ label: 'Dune', shelf: (shelf) => shelf.connect({ id: 1 }) });
  // @ts-expect-error orderId is required
  shop.Item.create({ label: 'Pen', notes: (notes) => notes.create([{}]) });
  // @ts-expect-error order is a relation of shop.Item
  library.Item.create({ label: 'Dune', order: (order) => order.connect({ id: 1 }) });
});

test('a variant in another namespace than its base gives its own key', () => {
  const rentals = namespaces.shop.Agreement.variant('rental');
  rentals.create({ orderId: 1, member: (member) => member.connect({ id: 1 }) });
  namespaces.library.Rental.create({
    order: (order) => order.connect({ id: 1 }),
    member: (member) => member.connect({ id: 1 }),
  });
  // @ts-expect-error memberId is required
  rentals.create({ order: (order) => order.connect({ id: 1 }) });
  // @ts-expect-error memberId is required
  namespaces.library.Rental.create({ order: (order) => order.connect({ id: 1 }) });
});

test('data of a union type is accepted when every member gives the keys', () => {
  type Row = Parameters<typeof assignments.create>[0];
  const byField = { role: 'lead', projectId: 1, personId: 1 };
  const byCallback = {
    role: 'lead',
    projectId: 1,
    person: (person) => person.connect({ id: 1 }),
  } satisfies Row;
  const noPerson = { role: 'lead', projectId: 1 };
  assignments.create(Math.random() > 0.5 ? byField : byCallback);
  // @ts-expect-error personId is required in the second member
  assignments.create(Math.random() > 0.5 ? byField : noPerson);
});

test('a row with many keys, of a model or of a base and its variant, needs each of them', () => {
  const nine = { key2: 1, key3: 1, key4: 1, key5: 1, key6: 1, key7: 1, key8: 1, key9: 1, key10: 1 };
  elevenKeys.create({
    ...nine,
    label: 'x',
    key11: 1,
    project1: (project) => project.connect({ id: 1 }),
  });
  // @ts-expect-error key11 is required
  elevenKeys.create({ ...nine, label: 'x', project1: (project) => project.connect({ id: 1 }) });
  db.Invoice.create({ ...nine, key11: 1, project1: (project) => project.connect({ id: 1 }) });
  // @ts-expect-error key11 is required
  db.Invoice.create({ ...nine, project1: (project) => project.connect({ id: 1 }) });
});

test('a key ten relations share is given by any of them', () => {
  const nine = { key2: 1, key3: 1, key4: 1, key5: 1, key6: 1, key7: 1, key8: 1, key9: 1, key10: 1 };
  db.Posting.create({
    ...nine,
    label: 'x',
    slot1: (slot) => slot.connect({ accountId: 1, number: 1 }),
  });
  // @ts-expect-error key1 is required
  db.Posting.create({ ...nine, label: 'x', accountId: 1 });
});

test('a property whose value may be undefined does not give a key', () => {
  const maybe: { role: string; projectId: number; personId?: number } = { role: 'x', projectId: 1 };
  // @ts-expect-error personId may be undefined
  assignments.create(maybe);
  // @ts-expect-error projectId may be undefined
  bugs.create({
    title: 'Crash',
    severity: 'high',
    ...{ projectId: undefined as number | undefined },
    comments: (comments) => comments.create([{ body: 'Seen' }]),
  });
});

test('a property the row does not have is refused beside a callback', () => {
  assignments.create({
    role: 'lead',
    projectId: 1,
    person: (person) => person.connect({ id: 1 }),
    // @ts-expect-error Assignment has no field named colour
    colour: 'red',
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

describe('Parameters of create for a row with many keys', () => {
  const keys = { key2: 1, key3: 1, key4: 1, key5: 1, key6: 1, key7: 1, key8: 1, key9: 1 };

  test('up to 1,024 combinations needs each key', () => {
    type Row = Parameters<typeof tenKeys.create>[0];
    const row: Row = {
      ...keys,
      label: 'x',
      key10: 1,
      project1: (project) => project.connect({ id: 1 }),
    };
    tenKeys.create(row);
    expectTypeOf<Omit<{ label: string } & typeof keys, 'key9'>>().not.toExtend<Row>();
  });

  test('above that needs all keys or one callback of a relation that holds one', () => {
    type Row = Parameters<typeof elevenKeys.create>[0];
    const row: Row = { label: 'x', project1: (project) => project.connect({ id: 1 }) };
    // @ts-expect-error a wrapper typed this way does not give every key
    elevenKeys.create(row);
    expectTypeOf<{ label: string } & typeof keys>().not.toExtend<Row>();
    expectTypeOf<
      { label: string; key1: number; key10: number; key11: number } & typeof keys
    >().toExtend<Row>();
  });

  test('takes a callback when ten relations share a key', () => {
    type Row = Parameters<typeof db.Posting.create>[0];
    const row: Row = {
      label: 'x',
      slot1: (slot) => slot.connect({ accountId: 1, number: 1 }),
    };
    expectTypeOf(row).toExtend<{ label: string }>();
  });
});

test('a function typed with Parameters of create forwards its row', () => {
  function forward(row: Parameters<typeof assignments.create>[0]) {
    return assignments.create(row);
  }
  function report(row: Parameters<typeof bugs.create>[0]) {
    return bugs.create(row);
  }
  function forwardGeneric<Row extends Parameters<typeof assignments.create>[0]>(row: Row) {
    // @ts-expect-error the keys of a row whose type is a parameter are not known
    return assignments.create(row);
  }
  forward({ role: 'lead', projectId: 1, person: (person) => person.connect({ id: 1 }) });
  report({ title: 'Crash', severity: 'high', project: (project) => project.connect({ id: 1 }) });
  forwardGeneric({ role: 'lead', projectId: 1, personId: 1 });
});
