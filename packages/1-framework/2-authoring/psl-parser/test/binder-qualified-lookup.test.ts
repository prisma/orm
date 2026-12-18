import { describe, expect, it } from 'vitest';
import { bindProject, varchar } from './binder-contributed-types.helpers';

describe('a qualified type reference', () => {
  it('skips a block of the same name that has no such member and finds the contributed type', () => {
    const { resolve, diagnostics } = bindProject(
      'enum db {\n  A\n}\nmodel Post {\n  slug db.VarChar(10)\n}',
    );

    expect(diagnostics).toEqual([]);
    expect(resolve('slug')).toEqual({
      kind: 'contributedType',
      symbol: {
        kind: 'contributedType',
        name: 'VarChar',
        path: ['db', 'VarChar'],
        descriptor: varchar,
      },
    });
  });

  it('prefers the nearest namespace that has the member over a contributed one', () => {
    const { resolve } = bindProject(
      'namespace db {\n  model VarChar {\n    id Int @id\n  }\n}\nmodel Post {\n  slug db.VarChar\n}',
    );

    expect(resolve('slug')).toMatchObject({ kind: 'model', symbol: { name: 'VarChar' } });
  });

  it('still reports a qualifier that is not a namespace when no namespace has the member', () => {
    const { resolve, diagnostics } = bindProject(
      'enum db {\n  A\n}\nmodel Post {\n  slug db.Nope\n}',
    );

    expect(resolve('slug')).toEqual({ kind: 'unresolved', name: 'db' });
    expect(diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      '"db" is an enum, not a namespace',
    ]);
  });

  it('still reports a qualifier that matches nothing', () => {
    const { resolve, diagnostics } = bindProject('model Post {\n  slug nope.VarChar\n}');

    expect(resolve('slug')).toEqual({ kind: 'unresolved', name: 'nope.VarChar' });
    expect(diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      'Cannot find type "nope.VarChar"',
    ]);
  });
});
