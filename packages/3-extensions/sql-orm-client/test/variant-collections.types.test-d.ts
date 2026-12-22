import { textColumn } from '@internal/adapter-postgres/column-types';
import type { ResultType, Scalars } from '@internal/framework-components/runtime';
import { field } from '@internal/sql-contract-ts/contract-builder';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { describe, expectTypeOf, test } from 'vitest';
import type { CollectionRowOf, Filtered } from '../src/collection-types';
import { all } from '../src/filters';
import type { FragmentMember } from '../src/fragments';
import { orm, type VariantCollection } from '../src/orm';
import type { RuntimeQueryable, ShorthandWhereFilter } from '../src/types';
import type { Contract, Models } from './fixtures/polymorphism/generated/contract';

declare const runtime: RuntimeQueryable;
declare const context: ExecutionContext<Contract>;
declare const client: FragmentMember<Contract>;

const db = orm({ runtime, context }).public;

describe('the collection of a variant model', () => {
  test('has the type variant() gives, and the emitted row', () => {
    const bugs = db.Task.variant('bug');
    const features = db.Task.variant('feature');
    expectTypeOf<CollectionRowOf<typeof db.Bug>>().toEqualTypeOf<CollectionRowOf<typeof bugs>>();
    expectTypeOf<CollectionRowOf<typeof db.Feature>>().toEqualTypeOf<
      CollectionRowOf<typeof features>
    >();
    expectTypeOf<ResultType<typeof db.Bug>>().toEqualTypeOf<Scalars<Models.public_Bug>>();
    expectTypeOf<ResultType<typeof db.Feature>>().toEqualTypeOf<Scalars<Models.public_Feature>>();
    expectTypeOf(bugs).toExtend<typeof db.Bug>();
    expectTypeOf(db.Bug).toExtend<typeof bugs>();
  });

  test('takes base and own fields and relations', async () => {
    db.Bug.where({ title: 'Crash', severity: 'high' }).updateAll({
      title: 'Panic',
      severity: 'low',
    });
    db.Bug.where((b) => b.title.eq('Crash')).orderBy([
      (b) => b.title.asc(),
      (b) => b.severity.asc(),
    ]);
    db.Bug.where((b) => b.project.some({ name: 'Core' }));
    db.Feature.groupBy('title', 'priority');
    db.Feature.whereUnique({ id: 1 });
    expectTypeOf(await db.Bug.select('title', 'severity', 'type').all()).toEqualTypeOf<
      { title: string; severity: string; type: 'bug' }[]
    >();
    const included = await db.Bug.include('comments').include('assignee').firstOrThrow();
    expectTypeOf(included.comments).toEqualTypeOf<
      { id: number; body: string; taskId: number | null }[]
    >();
    expectTypeOf(included.assignee).toEqualTypeOf<{ id: number; name: string } | null>();
  });

  test('creates with the base and own fields, without the discriminator', () => {
    db.Bug.create({ title: 'Crash', severity: 'high' });
    db.Feature.createAll([{ title: 'Dark mode', priority: 1 }]);
    // @ts-expect-error title is required on Task
    db.Bug.create({ severity: 'high' });
    // @ts-expect-error the variant gives the discriminator
    db.Bug.createAll([{ title: 'Crash', severity: 'high', type: 'bug' }]);
  });

  test('refuses variant(), fields of other variants, and a bulk write without where', () => {
    // @ts-expect-error the variant is already selected
    db.Bug.variant('bug');
    // @ts-expect-error priority is a field of Feature
    db.Bug.where({ priority: 1 });
    // @ts-expect-error a variant is not a filter
    db.Bug.deleteAll();
    // @ts-expect-error a variant is not a filter
    db.Feature.updateAll({ priority: 1 });
    db.Bug.where(all()).deleteAll();
  });

  test('makes and takes the fragments of variant()', () => {
    const severe = db.Bug.fragment((bugs) => bugs.where({ severity: 'high', title: 'Crash' }));
    const titled = db.Task.variant('bug').fragment((bugs) => bugs.select('id', 'title'));
    db.Task.variant('bug').with(severe);
    db.Bug.with(titled);
    // @ts-expect-error the fragment is for bugs
    db.Feature.with(severe);
    // @ts-expect-error the fragment is for bugs
    db.Task.with(severe);
  });
});

describe('a fragment for any model on the collection of a variant', () => {
  test('applies when it declares a base field, or a field of the variant as the variant does', () => {
    const titled = client.fragment({ title: field.column(textColumn) }, (rows) =>
      rows.where((r) => r.title.eq('Crash')),
    );
    expectTypeOf(db.Bug.with(titled)).toEqualTypeOf<Filtered<typeof db.Bug>>();
    const severe = client.fragment({ severity: field.column(textColumn) }, (rows) =>
      rows.where((r) => r.severity.eq('high')),
    );
    expectTypeOf(db.Bug.with(severe)).toEqualTypeOf<Filtered<typeof db.Bug>>();
    const optionalSeverity = client.fragment(
      { severity: field.column(textColumn).optional() },
      (rows) => rows.where((r) => r.severity.isNull()),
    );
    // @ts-expect-error Bug.severity is required
    db.Bug.with(optionalSeverity);
  });
});

describe('types named with a variant', () => {
  test('VariantCollection names its collection, and ShorthandWhereFilter takes the variant value', () => {
    expectTypeOf(db.Bug).toEqualTypeOf<VariantCollection<Contract, 'Bug', 'public'>>();
    const filter: ShorthandWhereFilter<Contract, 'public', 'Task', 'bug'> = {
      title: 'Crash',
      severity: 'high',
    };
    db.Bug.where(filter);
  });
});

describe('a relation whose target is a variant', () => {
  test('includes full rows of the variant', async () => {
    const person = await db.Person.include('features').include('bugs').firstOrThrow();
    expectTypeOf(person.features).toEqualTypeOf<Scalars<Models.public_Feature>[]>();
    expectTypeOf(person.bugs).toEqualTypeOf<Scalars<Models.public_Bug>[]>();
  });

  test('refines by inherited and own fields, already narrowed', async () => {
    const person = await db.Person.include('features', (features) =>
      features
        .where({ title: 'Dark mode', priority: 1 })
        .orderBy((f) => f.title.asc())
        .select('title', 'priority'),
    ).firstOrThrow();
    expectTypeOf(person.features).toEqualTypeOf<{ title: string; priority: number }[]>();
    const total = await db.Person.include('features', (f) => f.sum('priority')).firstOrThrow();
    expectTypeOf(total.features).toEqualTypeOf<number | null>();
    // @ts-expect-error the variant is already selected
    db.Person.include('features', (features) => features.variant('feature'));
    // @ts-expect-error severity is a field of Bug
    db.Person.include('features', (features) => features.where({ severity: 'high' }));
  });

  test('filters and orders by inherited and own fields', () => {
    db.Person.where((p) => p.features.some({ title: 'Dark mode', priority: 1 }));
    db.Person.where((p) => p.features.every((f) => f.priority.gt(1)));
    db.Person.where((p) => p.bugs.none((b) => b.project.some({ name: 'Core' })));
    db.Person.orderBy((p) => p.features.count({ priority: 1 }).desc());
    // @ts-expect-error severity is a field of Bug
    db.Person.where((p) => p.features.some({ severity: 'high' }));
  });

  test('writes rows of the variant, with no variant() on the relation', () => {
    const ada = db.Person.where({ id: 1 });
    ada.updateFirst({
      features: (features) => [
        features.create({ title: 'Dark mode', priority: 1 }),
        features.connect({ id: 1 }),
        features.disconnect([{ id: 2 }]),
        features.where({ title: 'Export' }).updateAll({ title: 'Export CSV', priority: 2 }),
        features.deleteAll(),
      ],
    });
    db.Person.create({
      name: 'Ada',
      bugs: (bugs) => bugs.create([{ title: 'Crash', severity: 'high' }]),
    });
    ada.updateFirst({
      // @ts-expect-error title is required on Task
      features: (features) => features.create({ priority: 1 }),
    });
    ada.updateFirst({
      // @ts-expect-error the relation is already narrowed to the variant
      features: (features) => features.variant('feature').deleteAll(),
    });
    ada.updateFirst({
      // @ts-expect-error assigneeId links the related rows to their parent
      features: (features) => features.updateAll({ assigneeId: 2 }),
    });
  });
});
