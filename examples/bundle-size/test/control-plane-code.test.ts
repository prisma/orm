import type { Metafile } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { controlPlaneCodeIn } from '../scripts/control-plane-code';

function metafileOf(inputs: Record<string, number>): Metafile {
  return {
    inputs: {},
    outputs: {
      'dist/main.bundle.mjs': {
        bytes: 0,
        imports: [],
        exports: [],
        inputs: Object.fromEntries(
          Object.entries(inputs).map(([path, bytesInOutput]) => [path, { bytesInOutput }]),
        ),
      },
    },
  };
}

describe('controlPlaneCodeIn', () => {
  it('finds nothing in a bundle of runtime code', () => {
    expect(
      controlPlaneCodeIn({
        code: 'class PostgresAdapterImpl {}\nconst controlAdapterName = "x";',
        metafile: metafileOf({
          '../../packages/9-public/@prisma/orm-framework/dist/components__control.mjs': 120,
          '../../packages/9-public/@prisma/orm-target-postgres/dist/adapter__runtime.mjs': 300,
        }),
      }),
    ).toEqual({ controlAdapterClasses: [], controlEntries: [] });
  });

  it('finds a control adapter class esbuild kept, under any suffix it renamed it to', () => {
    expect(
      controlPlaneCodeIn({
        code: 'var PostgresControlAdapter2 = class PostgresControlAdapter2 {};\nclass MongoControlAdapter {}',
        metafile: metafileOf({}),
      }),
    ).toEqual({
      controlAdapterClasses: ['MongoControlAdapter', 'PostgresControlAdapter2'],
      controlEntries: [],
    });
  });

  it('finds a control adapter the bundler emitted as a class expression', () => {
    expect(
      controlPlaneCodeIn({
        code: 'var PostgresControlAdapter = class {\n};\nlet SqliteControlAdapter3 = class extends Base {};',
        metafile: metafileOf({}),
      }),
    ).toEqual({
      controlAdapterClasses: ['PostgresControlAdapter', 'SqliteControlAdapter3'],
      controlEntries: [],
    });
  });

  it('ignores a control adapter named only in a comment or a call', () => {
    expect(
      controlPlaneCodeIn({
        code: '// mirrors `PostgresControlAdapter.lower`\nconst adapter = new PostgresControlAdapter();',
        metafile: metafileOf({}),
      }),
    ).toEqual({ controlAdapterClasses: [], controlEntries: [] });
  });

  it('finds the control entries of any shell that contribute bytes, and ignores tree-shaken ones', () => {
    expect(
      controlPlaneCodeIn({
        code: '',
        metafile: metafileOf({
          '../../packages/9-public/@prisma/orm-family-sql/dist/family__control.mjs': 4096,
          '../../packages/9-public/@prisma/orm-family-sql/dist/family__control-adapter.mjs': 0,
          '../../packages/9-public/@prisma/orm-target-postgres/dist/adapter__control.mjs': 10,
          '../../packages/9-public/@prisma/orm-target-mongo/dist/target__control.mjs': 10,
        }),
      }),
    ).toEqual({
      controlAdapterClasses: [],
      controlEntries: [
        '../../packages/9-public/@prisma/orm-family-sql/dist/family__control.mjs',
        '../../packages/9-public/@prisma/orm-target-mongo/dist/target__control.mjs',
        '../../packages/9-public/@prisma/orm-target-postgres/dist/adapter__control.mjs',
      ],
    });
  });
});
