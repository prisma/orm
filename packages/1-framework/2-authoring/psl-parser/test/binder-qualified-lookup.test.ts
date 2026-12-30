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

  it('reports a member missing from the namespace, not the same-named block, when no namespace has it', () => {
    const { resolve, diagnostics } = bindProject(
      'enum db {\n  A\n}\nmodel Post {\n  slug db.Nope\n}',
    );

    expect(resolve('slug')).toEqual({ kind: 'unresolved', name: 'db.Nope' });
    expect(diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      'Cannot find type "Nope" in namespace "db". It has: VarChar, secondTagged, tagged.',
    ]);
  });

  it('still reports a qualifier that is not a namespace when no namespace has that name', () => {
    const { resolve, diagnostics } = bindProject(
      'enum flags {\n  A\n}\nmodel Post {\n  slug flags.Nope\n}',
    );

    expect(resolve('slug')).toEqual({ kind: 'unresolved', name: 'flags' });
    expect(diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      '"flags" is an enum, not a namespace',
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
