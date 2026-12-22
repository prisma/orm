import { describe, expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import type { ResolvedCreateInput } from '../src/types';
import type { Contract } from './fixtures/create-keys/generated/contract';

// Release 8.0.1 compiled each accepted call here, and each can work at run time, so a later 8.x release has to compile it too. `without-exact-optional-property-types.test.ts` checks the file again without `exactOptionalPropertyTypes`.

declare const projects: Collection<Contract, 'Project'>;
declare const tasks: Collection<Contract, 'Task'>;
declare const assignments: Collection<Contract, 'Assignment'>;
declare const documents: Collection<Contract, 'Document'>;
declare const notices: Collection<Contract, 'Notice'>;
declare const elevenKeys: Collection<Contract, 'ElevenKeys'>;
declare const condition: boolean;

const bugs = tasks.variant('bug');

type DocumentRow = Parameters<typeof documents.create>[0];
type AssignmentRow = Parameters<typeof assignments.create>[0];

declare const folder: NonNullable<DocumentRow['folder']>;
declare const sheets: NonNullable<DocumentRow['sheets']>;
declare const project: NonNullable<AssignmentRow['project']>;
declare const person: NonNullable<AssignmentRow['person']>;

describe('a row that may have its key is accepted beside another callback', () => {
  test('when the key is optional in the type of the row', () => {
    expectTypeOf((input: { title: string; tenantId?: number; folderNumber?: number }) =>
      documents.create({ ...input, sheets }),
    ).toBeFunction();
    expectTypeOf((input: { id?: number; name: string }) =>
      projects.create({ ...input, tasks: (related) => related.connect([{ id: 1 }]) }),
    ).toBeFunction();
    expectTypeOf((input: { title: string; severity: string; projectId?: number }) =>
      bugs.create({ ...input, comments: (related) => related.create([{ body: 'Seen' }]) }),
    ).toBeFunction();
  });

  test('when only a relation of another model points to the key', () => {
    expectTypeOf((input: { id?: number; title: string }) =>
      notices.create({ ...input, project }),
    ).toBeFunction();
    expectTypeOf((input: { id?: number; title: string }) =>
      notices.create({ ...input, project: (related) => related.connect({ id: 1 }) }),
    ).toBeFunction();
    notices.create(condition ? { id: 1, title: 'Closed', project } : { title: 'Closed', project });
    // @ts-expect-error id is required
    notices.create({ title: 'Closed', project });
  });

  test('when the callback of its own relation is optional', () => {
    expectTypeOf((row: { title: string; folder?: typeof folder; sheets: typeof sheets }) =>
      documents.create(row),
    ).toBeFunction();
  });

  test('when a condition decides what is spread into the row', () => {
    documents.create({
      title: 'Plan',
      sheets,
      ...(condition && { tenantId: 1, folderNumber: 2 }),
    });
    documents.create({
      title: 'Plan',
      sheets,
      ...(condition ? { tenantId: 1, folderNumber: 2 } : { folder }),
    });
  });

  test('when the rest of the row is partial', () => {
    expectTypeOf((row: Partial<DocumentRow>) =>
      documents.create({ title: 'Plan', sheets, ...row }),
    ).toBeFunction();
  });

  test('when one form of a union of rows has it', () => {
    documents.create(condition ? { title: 'Plan', sheets } : { title: 'Plan', folder });
  });
});

test('a key, a callback or a row typed any is accepted', () => {
  const untyped = JSON.parse('null');
  expectTypeOf(untyped).toBeAny();
  documents.create({ title: 'Plan', folder: untyped });
  documents.create({ title: 'Plan', tenantId: untyped, folderNumber: untyped, sheets });
  documents.create({ ...untyped, sheets });
  documents.create(untyped);
});

test('a row with an index signature is accepted', () => {
  expectTypeOf((row: Record<string, unknown> & { title: string; folder: typeof folder }) =>
    documents.create(row),
  ).toBeFunction();
});

test('a class instance with methods is accepted', () => {
  class NewDocument {
    title = 'Plan';
    folder = folder;
    describe() {
      return this.title;
    }
  }
  documents.create(new NewDocument());
});

test('a row variable with another property that is undefined is accepted', () => {
  const row = { title: 'Plan', folder, note: undefined };
  documents.create(row);
});

describe('a generic function compiles', () => {
  test('when its type parameter is the row', () => {
    function assign<Row extends AssignmentRow>(row: Row) {
      return assignments.create(row);
    }
    function file<Row extends DocumentRow>(row: Row) {
      return documents.create(row);
    }
    assign({ role: 'lead', projectId: 1, personId: 1 });
    file({ title: 'Plan', folder });
  });

  test('when its type parameter is a part of the row, or a callback', () => {
    function withExtra<Extra extends object>(extra: Extra) {
      return documents.create({ title: 'Plan', folder, ...extra });
    }
    function withCallback<Callback extends typeof folder>(callback: Callback) {
      return documents.create({ title: 'Plan', folder: callback });
    }
    withExtra({});
    withCallback(folder);
  });

  test('when its type parameter is the model', () => {
    function add<Model extends 'Assignment' | 'Document'>(
      collection: Collection<Contract, Model>,
      row: Parameters<Collection<Contract, Model>['create']>[0],
    ) {
      return collection.create(row);
    }
    expectTypeOf(add).toBeFunction();
  });

  test('when its type parameter may bring the key', () => {
    function withRest<Rest extends object>(rest: Rest) {
      return [
        assignments.create({ role: 'lead', project, ...rest }),
        assignments.create({
          role: 'lead',
          project: (related) => related.connect({ id: 1 }),
          ...rest,
        }),
      ];
    }
    function withPerson<Part extends { personId: number } | { person: typeof person }>(part: Part) {
      return [
        assignments.create({ role: 'lead', project, ...part }),
        assignments.create({
          role: 'lead',
          project: (related) => related.connect({ id: 1 }),
          ...part,
        }),
      ];
    }
    function withKey<Key extends 'personId' | 'person'>(part: Pick<Required<AssignmentRow>, Key>) {
      return assignments.create({ role: 'lead', project, ...part });
    }
    function assign<Row extends { role: string; project: typeof project }>(row: Row) {
      return assignments.create(row);
    }
    withRest({ personId: 1 });
    withPerson({ person });
    withKey({ personId: 1 });
    assign({ role: 'lead', project, personId: 1 });
  });
});

test('one explicit type argument is accepted, also when a callback gives the key', () => {
  documents.create<typeof documents>({ title: 'Plan', tenantId: 1, folderNumber: 2 });
  documents.create<typeof documents>({
    title: 'Plan',
    folder: (related) => related.connect({ tenantId: 1, number: 2 }),
  });
});

describe('Parameters of create', () => {
  test('is accepted by create, however many keys the model has', () => {
    expectTypeOf((row: DocumentRow) => documents.create(row)).toBeFunction();
    expectTypeOf((row: DocumentRow) => documents.create({ ...row, title: 'Plan' })).toBeFunction();
    expectTypeOf((row: Parameters<typeof elevenKeys.create>[0]) =>
      elevenKeys.create(row),
    ).toBeFunction();
    expectTypeOf((row: DocumentRow | ResolvedCreateInput<Contract, 'Document', undefined>) =>
      documents.create(row),
    ).toBeFunction();
  });

  test('also takes a row with a callback that lacks a key, which a trigger may fill', () => {
    const document: DocumentRow = { title: 'Plan', sheets };
    documents.create(document);
    const project: Parameters<typeof projects.create>[0] = {
      name: 'Launch',
      tasks: (related) => related.connect([{ id: 1 }]),
    };
    projects.create(project);
    const bug: Parameters<typeof bugs.create>[0] = {
      title: 'Crash',
      severity: 'high',
      comments: (related) => related.create([{ body: 'Seen' }]),
    };
    bugs.create(bug);
    const assignment: AssignmentRow = {
      role: 'lead',
      project: (related) => related.connect({ id: 1 }),
    };
    assignments.create(assignment);
  });
});

describe('create used as a value, or overridden, compiles', () => {
  test('when assigned to a function type', () => {
    const create: (row: DocumentRow) => Promise<{ id: number }> = documents.create.bind(documents);
    const creates: { create(row: DocumentRow): Promise<unknown> } = documents;
    expectTypeOf([create, creates]).toExtend<readonly unknown[]>();
  });

  test('when picked from the collection', () => {
    expectTypeOf((picked: Pick<typeof documents, 'create'>) =>
      picked.create({
        title: 'Plan',
        folder: (related) => related.connect({ tenantId: 1, number: 2 }),
      }),
    ).toBeFunction();
  });

  test('when a subclass overrides it', () => {
    class Documents extends Collection<Contract, 'Document'> {
      override async create(row: DocumentRow): Promise<never> {
        return (await super.create(row)) as never;
      }
    }
    expectTypeOf<Documents>().toHaveProperty('create');
  });
});
