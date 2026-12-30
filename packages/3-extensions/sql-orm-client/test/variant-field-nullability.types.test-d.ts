import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import type { Expression } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import { orm } from '../src/orm';
import type { CodecField, RuntimeQueryable } from '../src/types';
import type { Contract } from './fixtures/polymorphism/generated/contract';

declare const runtime: RuntimeQueryable;
declare const context: ExecutionContext<Contract>;
declare const nullableText: Expression<{ codecId: 'pg/text@1'; nullable: true }>;
declare const text: Expression<{ codecId: 'pg/text@1'; nullable: false }>;

const db = orm({ runtime, context }).public;

type Condition<N extends boolean> = CodecField<Contract, 'pg/bool@1', N>;

describe('a field of a variant in a callback has the nullability the variant declares', () => {
  test('a required field of a variant that shares the base table', () => {
    db.Bug.where((b) => {
      expectTypeOf(b.severity.returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(b.severity.eq('high')).toEqualTypeOf<Condition<false>>();
      expectTypeOf(b.severity.like('%h%')).toEqualTypeOf<Condition<false>>();
      expectTypeOf(b.severity.isNull()).toEqualTypeOf<Condition<false>>();
      return b.severity.eq('high');
    });
    db.Task.variant('bug').where((b) => {
      expectTypeOf(b.severity.returnType.nullable).toEqualTypeOf<false>();
      return b.severity.eq('high');
    });
    db.Person.where((p) =>
      p.bugs.some((b) => {
        expectTypeOf(b.severity.returnType.nullable).toEqualTypeOf<false>();
        return b.severity.eq('high');
      }),
    );
    db.Person.include('bugs', (bugs) =>
      bugs.where((b) => {
        expectTypeOf(b.severity.returnType.nullable).toEqualTypeOf<false>();
        return b.severity.eq('high');
      }),
    );
  });

  test('an update of it refuses a nullable expression', () => {
    const bugs = db.Bug.where({ severity: 'high' });
    bugs.updateAll((b) => ({ severity: b.title }));
    bugs.updateAll((b) => ({ title: b.severity }));
    bugs.updateAll({ severity: text });
    // @ts-expect-error severity is required on Bug
    bugs.updateAll({ severity: nullableText });
  });

  test('an optional field stays nullable, and so do the fields of the base and of an own table', () => {
    db.Regular.where((r) => {
      expectTypeOf(r.plan.returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(r.name.returnType.nullable).toEqualTypeOf<false>();
      return r.plan.eq('free');
    });
    db.Regular.where({ id: 1 }).updateAll({ plan: nullableText });
    db.Bug.where((b) => {
      expectTypeOf(b.title.returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(b.projectId.returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(b.assigneeId.returnType.nullable).toEqualTypeOf<true>();
      return b.title.eq('Crash');
    });
    db.Feature.where((f) => {
      expectTypeOf(f.priority.returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(f.assigneeId.returnType.nullable).toEqualTypeOf<true>();
      return f.priority.eq(1);
    });
  });
});
