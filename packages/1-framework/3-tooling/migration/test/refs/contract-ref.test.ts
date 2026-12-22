import { describe, expect, it } from 'vitest';
import { EMPTY_CONTRACT_HASH } from '../../src/constants';
import { reconstructGraph } from '../../src/migration-graph';
import type { OnDiskMigrationPackage } from '../../src/package';
import type { Refs } from '../../src/refs';
import {
  isLiveSignatureRef,
  isReservedContractRef,
  parseContractRef,
} from '../../src/refs/contract-ref';
import type { RefResolutionContext, RefResolutionError } from '../../src/refs/types';

const HASH_A = `${'a'.repeat(64)}`;
const HASH_B = `${'b'.repeat(64)}`;
const HASH_C = `${'c'.repeat(64)}`;
const MIG_HASH_1 = `${'1'.repeat(64)}`;
const MIG_HASH_2 = `${'2'.repeat(64)}`;

function pkg(
  dirName: string,
  from: string | null,
  to: string,
  migrationHash: string,
): OnDiskMigrationPackage {
  return {
    dirName,
    dirPath: `/tmp/migrations/${dirName}`,
    metadata: {
      from,
      to,
      migrationHash,
      providedInvariants: [],
      createdAt: '2026-01-01T00:00:00Z',
    },
    ops: [],
  };
}

function createContext(overrides?: {
  packages?: OnDiskMigrationPackage[];
  refs?: Refs;
}): RefResolutionContext {
  const packages = overrides?.packages ?? [
    pkg('20260101-add-users', null, HASH_A, MIG_HASH_1),
    pkg('20260102-add-posts', HASH_A, HASH_B, MIG_HASH_2),
  ];
  return {
    graph: reconstructGraph(packages),
    refs: overrides?.refs ?? {
      production: { hash: HASH_B, invariants: [] },
      staging: { hash: HASH_A, invariants: ['split-user-name'] },
    },
  };
}

function expectError(result: { ok: boolean }, kind: RefResolutionError['kind']) {
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect((result as { ok: false; failure: RefResolutionError }).failure.kind).toBe(kind);
  }
}

describe('parseContractRef', () => {
  describe('full hash resolution', () => {
    it('resolves a full storage hash present in the graph', () => {
      const ctx = createContext();
      const result = parseContractRef(HASH_A, ctx);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.hash).toBe(HASH_A);
        expect(result.value.provenance).toEqual({ kind: 'hash', input: HASH_A });
      }
    });

    it('resolves the empty contract hash', () => {
      const ctx = createContext();
      const result = parseContractRef(EMPTY_CONTRACT_HASH, ctx);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.hash).toBe(EMPTY_CONTRACT_HASH);
      }
    });

    it('returns not-found for a full hash not in the graph', () => {
      const ctx = createContext();
      const result = parseContractRef(HASH_C, ctx);
      expectError(result, 'not-found');
    });
  });

  describe('hash prefix resolution', () => {
    it('resolves a unique 6-char hex prefix', () => {
      const ctx = createContext();
      const result = parseContractRef('aaaaaa', ctx);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.hash).toBe(HASH_A);
        expect(result.value.provenance).toEqual({ kind: 'hash', input: 'aaaaaa' });
      }
    });

    it('returns ambiguous when multiple contracts share a prefix', () => {
      const HASH_AMB1 = `aabbcc${'1'.repeat(58)}`;
      const HASH_AMB2 = `aabbcc${'2'.repeat(58)}`;
      const ctx = createContext({
        packages: [
          pkg('m1', null, HASH_AMB1, MIG_HASH_1),
          pkg('m2', HASH_AMB1, HASH_AMB2, MIG_HASH_2),
        ],
      });
      const result = parseContractRef('aabbcc', ctx);
      expectError(result, 'ambiguous');
      if (!result.ok && result.failure.kind === 'ambiguous') {
        expect(result.failure.candidates).toContain(HASH_AMB1);
        expect(result.failure.candidates).toContain(HASH_AMB2);
      }
    });

    it('returns not-found when no contract matches the prefix', () => {
      const ctx = createContext();
      const result = parseContractRef('ffffff', ctx);
      expectError(result, 'not-found');
    });
  });

  describe('ref name resolution', () => {
    it('resolves a known ref name to its target hash', () => {
      const ctx = createContext();
      const result = parseContractRef('production', ctx);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.hash).toBe(HASH_B);
        expect(result.value.provenance).toEqual({ kind: 'ref', refName: 'production' });
      }
    });

    it('returns not-found for an unknown ref name', () => {
      const ctx = createContext();
      const result = parseContractRef('unknown-ref', ctx);
      expectError(result, 'not-found');
    });
  });

  describe('migration directory name resolution (to-contract)', () => {
    it('resolves a migration dir name to its to-contract', () => {
      const ctx = createContext();
      const result = parseContractRef('20260101-add-users', ctx);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.hash).toBe(HASH_A);
        expect(result.value.provenance).toEqual({
          kind: 'migration-to',
          dirName: '20260101-add-users',
        });
      }
    });
  });

  describe('caret form resolution (from-contract)', () => {
    it('resolves <dir>^ to the migration from-contract', () => {
      const ctx = createContext();
      const result = parseContractRef('20260102-add-posts^', ctx);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.hash).toBe(HASH_A);
        expect(result.value.provenance).toEqual({
          kind: 'migration-from',
          dirName: '20260102-add-posts',
        });
      }
    });

    it('resolves <dir>^ to the empty hash for baseline migrations', () => {
      const ctx = createContext();
      const result = parseContractRef('20260101-add-users^', ctx);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.hash).toBe(EMPTY_CONTRACT_HASH);
        expect(result.value.provenance).toEqual({
          kind: 'migration-from',
          dirName: '20260101-add-users',
        });
      }
    });

    it('returns not-found for unknown dir name with ^', () => {
      const ctx = createContext();
      const result = parseContractRef('nonexistent^', ctx);
      expectError(result, 'not-found');
    });

    it('returns invalid-format for bare ^', () => {
      const ctx = createContext();
      const result = parseContractRef('^', ctx);
      expectError(result, 'invalid-format');
    });
  });

  describe('@contract reserved reference', () => {
    it('resolves @contract to the contractHash in context', () => {
      const ctx = createContext();
      const result = parseContractRef('@contract', { ...ctx, contractHash: HASH_B });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.hash).toBe(HASH_B);
        expect(result.value.provenance).toEqual({ kind: 'reserved-contract' });
      }
    });

    it('returns not-found when contractHash is absent from context', () => {
      const ctx = createContext();
      const result = parseContractRef('@contract', ctx);
      expectError(result, 'not-found');
    });
  });

  describe('@db reserved reference', () => {
    it('returns a reserved-db provenance that callers must resolve via readAllSignatures', () => {
      const ctx = createContext();
      const result = parseContractRef('@db', ctx);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.provenance).toEqual({ kind: 'reserved-db' });
        // The hash is a placeholder — callers must NOT use it directly.
        // They must check provenance.kind === 'reserved-db' and call readAllSignatures().
      }
    });
  });

  describe('@empty reserved reference', () => {
    it('resolves @empty to the empty contract hash offline', () => {
      const ctx = createContext();
      const result = parseContractRef('@empty', ctx);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.hash).toBe(EMPTY_CONTRACT_HASH);
        expect(result.value.provenance).toEqual({ kind: 'reserved-empty' });
      }
    });
  });

  describe('migration directory path', () => {
    const migrationDirResolution = {
      cwd: '/project',
      spaceMigrationsDir: '/project/migrations/app',
    };

    it.each([
      'migrations/app/20260101-add-users',
      'migrations/app/20260101-add-users/',
      './migrations/app/20260101-add-users',
      '/project/migrations/app/20260101-add-users',
      'migrations\\app\\20260101-add-users',
    ])('resolves %s to the to-contract of that migration', (input) => {
      const result = parseContractRef(input, { ...createContext(), migrationDirResolution });
      expect(result).toMatchObject({
        ok: true,
        value: {
          hash: HASH_A,
          provenance: { kind: 'migration-to', dirName: '20260101-add-users' },
        },
      });
    });

    it('resolves a path relative to a working directory below the project', () => {
      const result = parseContractRef('../migrations/app/20260102-add-posts', {
        ...createContext(),
        migrationDirResolution: { ...migrationDirResolution, cwd: '/project/src' },
      });
      expect(result).toMatchObject({ ok: true, value: { hash: HASH_B } });
    });

    it('resolves <path>^ to the from-contract of that migration', () => {
      const result = parseContractRef('migrations/app/20260102-add-posts^', {
        ...createContext(),
        migrationDirResolution,
      });
      expect(result).toMatchObject({
        ok: true,
        value: {
          hash: HASH_A,
          provenance: { kind: 'migration-from', dirName: '20260102-add-posts' },
        },
      });
    });

    it.each([
      {
        input: 'other/20260101-add-users',
        resolved: '/project/other/20260101-add-users',
        asRef: 'No ref is named "other/20260101-add-users". ',
      },
      {
        input: 'migrations/ext/20260101-add-users',
        resolved: '/project/migrations/ext/20260101-add-users',
        asRef: 'No ref is named "migrations/ext/20260101-add-users". ',
      },
      {
        input: 'migrations/app/20260101-add-users/migration.json',
        resolved: '/project/migrations/app/20260101-add-users/migration.json',
        asRef: '',
      },
      {
        input: 'migrations/app',
        resolved: '/project/migrations/app',
        asRef: 'No ref is named "migrations/app". ',
      },
    ])(
      'does not resolve $input, and says it is not directly inside the space',
      ({ input, resolved, asRef }) => {
        const result = parseContractRef(input, { ...createContext(), migrationDirResolution });
        expect(result).toMatchObject({
          ok: false,
          failure: {
            kind: 'not-found',
            input,
            reason: `${asRef}"${input}" resolves to ${resolved}, which is not directly inside /project/migrations/app, the directory a path must name a migration directory in.`,
          },
        });
      },
    );

    it('says no migration has the directory name a path inside the space names', () => {
      const result = parseContractRef('migrations/app/nonexistent', {
        ...createContext(),
        migrationDirResolution,
      });
      expect(result).toMatchObject({
        ok: false,
        failure: {
          kind: 'not-found',
          reason:
            'No ref is named "migrations/app/nonexistent". "migrations/app/nonexistent" resolves to /project/migrations/app/nonexistent, and no migration in /project/migrations/app has the directory name "nonexistent".',
        },
      });
    });

    it('does not resolve <path>^ outside the space', () => {
      const result = parseContractRef('other/20260102-add-posts^', {
        ...createContext(),
        migrationDirResolution,
      });
      expect(result).toMatchObject({
        ok: false,
        failure: { kind: 'not-found', reason: expect.stringContaining('not directly inside') },
      });
    });

    it('says a path cannot be resolved when the context does not say where the space lives', () => {
      const result = parseContractRef('migrations/app/20260101-add-users', createContext());
      expect(result).toMatchObject({
        ok: false,
        failure: {
          kind: 'not-found',
          reason:
            'No ref is named "migrations/app/20260101-add-users". "migrations/app/20260101-add-users" looks like a path, and this argument cannot resolve a path to a migration directory.',
        },
      });
    });

    it('says first that no ref has the name when the input is also a valid ref name', () => {
      const result = parseContractRef('staging/uk', {
        ...createContext({
          refs: {
            'staging/eu': { hash: HASH_A, invariants: [] },
            'staging/us': { hash: HASH_B, invariants: [] },
          },
        }),
        migrationDirResolution,
      });
      expect(result).toMatchObject({
        ok: false,
        failure: {
          kind: 'not-found',
          reason:
            'No ref is named "staging/uk". "staging/uk" resolves to /project/staging/uk, which is not directly inside /project/migrations/app, the directory a path must name a migration directory in.',
        },
      });
    });

    it('gives no path reason for an input that does not look like a path', () => {
      const result = parseContractRef('unknown', { ...createContext(), migrationDirResolution });
      expect(result).toMatchObject({ ok: false, failure: { kind: 'not-found', input: 'unknown' } });
      expect(!result.ok && result.failure).not.toHaveProperty('reason');
    });

    it.each([
      { input: '.', cwd: '/project/migrations/app/20260102-add-posts', hash: HASH_B },
      { input: '.^', cwd: '/project/migrations/app/20260102-add-posts', hash: HASH_A },
      { input: '..', cwd: '/project/migrations/app/20260102-add-posts/notes', hash: HASH_B },
      { input: '..^', cwd: '/project/migrations/app/20260102-add-posts/notes', hash: HASH_A },
    ])('resolves $input from $cwd as a path', ({ input, cwd, hash }) => {
      const result = parseContractRef(input, {
        ...createContext(),
        migrationDirResolution: { ...migrationDirResolution, cwd },
      });
      expect(result).toMatchObject({ ok: true, value: { hash } });
    });

    it('refuses . from the project root with the path reason', () => {
      const result = parseContractRef('.', { ...createContext(), migrationDirResolution });
      expect(result).toMatchObject({
        ok: false,
        failure: {
          kind: 'not-found',
          input: '.',
          reason:
            '"." resolves to /project, which is not directly inside /project/migrations/app, the directory a path must name a migration directory in.',
        },
      });
    });

    it('reports ambiguity when a path is also a ref name', () => {
      const ctx = createContext({
        refs: { 'migrations/app/20260101-add-users': { hash: HASH_B, invariants: [] } },
      });
      const result = parseContractRef('migrations/app/20260101-add-users', {
        ...ctx,
        migrationDirResolution,
      });
      expect(result).toMatchObject({
        ok: false,
        failure: {
          kind: 'ambiguous',
          candidates: [
            'ref "migrations/app/20260101-add-users"',
            'migration directory "migrations/app/20260101-add-users"',
          ],
        },
      });
    });
  });

  describe('ambiguity between interpretation forms', () => {
    it('reports ambiguity when input matches both a ref and a dir name', () => {
      const ctx = createContext({
        packages: [pkg('staging', null, HASH_A, MIG_HASH_1)],
        refs: { staging: { hash: HASH_B, invariants: [] } },
      });
      const result = parseContractRef('staging', ctx);
      expectError(result, 'ambiguous');
    });
  });

  describe('invalid format', () => {
    it('returns invalid-format for empty string', () => {
      const ctx = createContext();
      const result = parseContractRef('', ctx);
      expectError(result, 'invalid-format');
    });
  });
});

describe('reserved contract references', () => {
  it.each(['@contract', '@db', '@empty'])('%s is reserved', (input) => {
    expect(isReservedContractRef(input)).toBe(true);
  });

  it.each(['contract', 'db', '@other', HASH_A])('%s is not reserved', (input) => {
    expect(isReservedContractRef(input)).toBe(false);
  });

  it('only @db names the live signature', () => {
    expect([undefined, '@contract', '@db', '@empty'].map(isLiveSignatureRef)).toEqual([
      false,
      false,
      true,
      false,
    ]);
  });
});
