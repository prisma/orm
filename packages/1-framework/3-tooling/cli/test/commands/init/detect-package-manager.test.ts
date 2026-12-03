import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  detectPackageManager,
  formatAddArgs,
  formatAddCommand,
  formatAddDevArgs,
  formatRemoveCommand,
  formatRunCommand,
  formatRunScriptCommand,
  hasProjectManifest,
  quoteSpec,
} from '../../../src/commands/init/detect-package-manager';

describe('detectPackageManager', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'pm-detect-'));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('detects pnpm from lockfile', async () => {
    writeFileSync(join(tmpDir, 'pnpm-lock.yaml'), '');

    expect(await detectPackageManager(tmpDir)).toBe('pnpm');
  });

  it('detects yarn from lockfile', async () => {
    writeFileSync(join(tmpDir, 'yarn.lock'), '');

    expect(await detectPackageManager(tmpDir)).toBe('yarn');
  });

  it('detects bun from bun.lockb', async () => {
    writeFileSync(join(tmpDir, 'bun.lockb'), '');

    expect(await detectPackageManager(tmpDir)).toBe('bun');
  });

  it('detects npm from package-lock.json', async () => {
    writeFileSync(join(tmpDir, 'package-lock.json'), '{}');

    expect(await detectPackageManager(tmpDir)).toBe('npm');
  });

  it('detects deno from deno.lock', async () => {
    writeFileSync(join(tmpDir, 'deno.lock'), '{}');

    expect(await detectPackageManager(tmpDir)).toBe('deno');
  });

  it('falls back to packageManager field in package.json', async () => {
    writeFileSync(join(tmpDir, 'package.json'), JSON.stringify({ packageManager: 'pnpm@9.0.0' }));

    expect(await detectPackageManager(tmpDir)).toBe('pnpm');
  });

  it('defaults to npm when nothing detected', async () => {
    const previous = process.env['npm_config_user_agent'];
    delete process.env['npm_config_user_agent'];
    try {
      expect(await detectPackageManager(tmpDir)).toBe('npm');
    } finally {
      if (previous !== undefined) process.env['npm_config_user_agent'] = previous;
    }
  });

  it('detects lockfile in ancestor directory', async () => {
    writeFileSync(join(tmpDir, 'pnpm-lock.yaml'), '');
    const child = join(tmpDir, 'packages', 'my-app');
    mkdirSync(child, { recursive: true });

    expect(await detectPackageManager(child)).toBe('pnpm');
  });

  it('falls back to npm_config_user_agent when no project is found (TML-2496)', async () => {
    const previous = process.env['npm_config_user_agent'];
    process.env['npm_config_user_agent'] = 'pnpm/9.7.0 npm/? node/v24.0.0 darwin arm64';
    try {
      expect(await detectPackageManager(tmpDir)).toBe('pnpm');
    } finally {
      if (previous === undefined) delete process.env['npm_config_user_agent'];
      else process.env['npm_config_user_agent'] = previous;
    }
  });

  it('prefers an ancestor lockfile over the user agent', async () => {
    writeFileSync(join(tmpDir, 'pnpm-lock.yaml'), '');
    const child = join(tmpDir, 'packages', 'my-app');
    mkdirSync(child, { recursive: true });

    const previous = process.env['npm_config_user_agent'];
    process.env['npm_config_user_agent'] = 'yarn/4.0.0 npm/? node/v24.0.0 darwin arm64';
    try {
      expect(await detectPackageManager(child)).toBe('pnpm');
    } finally {
      if (previous === undefined) delete process.env['npm_config_user_agent'];
      else process.env['npm_config_user_agent'] = previous;
    }
  });
});

describe('hasProjectManifest', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'pm-manifest-'));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns true for package.json', () => {
    writeFileSync(join(tmpDir, 'package.json'), '{}');

    expect(hasProjectManifest(tmpDir)).toBe(true);
  });

  it('returns true for deno.json', () => {
    writeFileSync(join(tmpDir, 'deno.json'), '{}');

    expect(hasProjectManifest(tmpDir)).toBe(true);
  });

  it('returns true for deno.jsonc', () => {
    writeFileSync(join(tmpDir, 'deno.jsonc'), '{}');

    expect(hasProjectManifest(tmpDir)).toBe(true);
  });

  it('returns false for empty directory', () => {
    expect(hasProjectManifest(tmpDir)).toBe(false);
  });
});

describe('formatRunCommand', () => {
  it('uses npx for npm', () => {
    expect(formatRunCommand('npm', 'prisma', 'contract emit')).toBe('npx prisma contract emit');
  });

  it('uses deno run npm: for deno', () => {
    expect(formatRunCommand('deno', 'prisma', 'contract emit')).toBe(
      'deno run npm:prisma contract emit',
    );
  });

  it('uses pm directly for pnpm/yarn/bun', () => {
    expect(formatRunCommand('pnpm', 'prisma', 'contract emit')).toBe('pnpm prisma contract emit');
    expect(formatRunCommand('bun', 'prisma', 'contract emit')).toBe('bun prisma contract emit');
  });
});

describe('formatAddArgs', () => {
  it('prefixes packages with npm: for deno', () => {
    expect(formatAddArgs('deno', ['@internal/postgres', 'dotenv'])).toEqual([
      'add',
      'npm:@internal/postgres',
      'npm:dotenv',
    ]);
  });

  it('passes packages directly for other managers', () => {
    expect(formatAddArgs('pnpm', ['@internal/postgres', 'dotenv'])).toEqual([
      'add',
      '@internal/postgres',
      'dotenv',
    ]);
  });
});

describe('quoteSpec', () => {
  it.each([
    [
      'a range with a space and comparators',
      '@prisma/orm-better-auth@>=1.7.6 <1.8.0',
      '"@prisma/orm-better-auth@>=1.7.6 <1.8.0"',
    ],
    ['a caret range', '@types/pg@^8.20.0', '"@types/pg@^8.20.0"'],
    ['a tilde at the start of the range', 'temporal-polyfill@~1.0.8', '"temporal-polyfill@~1.0.8"'],
    ['a plain version', '@prisma/orm-framework@8.1.0', '@prisma/orm-framework@8.1.0'],
    ['a bare name', 'dotenv', 'dotenv'],
  ])('quotes %s only when a shell would read it', (_case, spec, quoted) => {
    expect(quoteSpec(spec)).toBe(quoted);
  });

  it('quotes the specs in a printed add command', () => {
    expect(formatAddArgs('pnpm', ['temporal-polyfill@^1.0.8', 'pg'])).toEqual([
      'add',
      '"temporal-polyfill@^1.0.8"',
      'pg',
    ]);
  });
});

describe('formatAddDevArgs', () => {
  it('uses --dev for deno with npm: prefix', () => {
    expect(formatAddDevArgs('deno', ['prisma'])).toEqual(['add', '--dev', 'npm:prisma']);
  });

  it('uses -D for other managers', () => {
    expect(formatAddDevArgs('npm', ['prisma'])).toEqual(['add', '-D', 'prisma']);
  });
});

describe('printed add commands for exact versions', () => {
  const EXACT = ['@prisma/orm-postgres@8.0.0-rc.28', '@prisma/orm-framework@8.0.0-rc.28'];

  it.each([
    ['npm', ['add', '--save-exact', ...EXACT]],
    ['pnpm', ['add', '--save-exact', ...EXACT]],
    ['yarn', ['add', '--exact', ...EXACT]],
    ['bun', ['add', '--exact', ...EXACT]],
    ['deno', ['add', ...EXACT.map((spec) => `npm:${spec}`)]],
  ] as const)('%s saves exact versions exactly', (pm, args) => {
    expect(formatAddArgs(pm, [...EXACT])).toEqual(args);
  });

  it.each([
    ['npm', ['add', '-D', '--save-exact', ...EXACT]],
    ['pnpm', ['add', '-D', '--save-exact', ...EXACT]],
    ['yarn', ['add', '-D', '--exact', ...EXACT]],
    ['bun', ['add', '-D', '--exact', ...EXACT]],
    ['deno', ['add', '--dev', ...EXACT.map((spec) => `npm:${spec}`)]],
  ] as const)('%s saves exact development dependencies exactly', (pm, args) => {
    expect(formatAddDevArgs(pm, [...EXACT])).toEqual(args);
  });

  it.each([
    ['a caret range', ['pg@^8.22.0']],
    ['a tilde range', ['@prisma/orm-postgres@~8.1.0']],
    ['a bare name', ['dotenv']],
    ['a dist-tag', ['prisma@latest']],
    ['a major only', ['@prisma/client@7']],
    ['exact versions beside a bare name', [...EXACT, 'dotenv']],
  ])('adds no flag for %s', (_case, specs) => {
    expect({
      add: formatAddArgs('npm', [...specs]),
      dev: formatAddDevArgs('npm', [...specs]),
    }).toEqual({
      add: ['add', ...specs.map(quoteSpec)],
      dev: ['add', '-D', ...specs.map(quoteSpec)],
    });
  });

  it('prints exact versions and the rest as two commands', () => {
    expect({
      npm: formatAddCommand('npm', [...EXACT, 'dotenv', 'pg@^8.22.0']),
      yarnDev: formatAddCommand('yarn', [...EXACT, '@types/node'], {
        dev: true,
      }),
    }).toEqual({
      npm: `npm add --save-exact ${EXACT.join(' ')} && npm add dotenv "pg@^8.22.0"`,
      yarnDev: `yarn add -D --exact ${EXACT.join(' ')} && yarn add -D @types/node`,
    });
  });

  it('prints one command when every spec is exact, or none is', () => {
    expect({
      exact: formatAddCommand('pnpm', [...EXACT]),
      rest: formatAddCommand('pnpm', ['dotenv', 'pg']),
    }).toEqual({
      exact: `pnpm add --save-exact ${EXACT.join(' ')}`,
      rest: 'pnpm add dotenv pg',
    });
  });
});

describe('formatRemoveCommand', () => {
  it.each([
    ['pnpm', 'pnpm remove @prisma/orm-postgres dotenv'],
    ['npm', 'npm uninstall @prisma/orm-postgres dotenv'],
    ['yarn', 'yarn remove @prisma/orm-postgres dotenv'],
    ['bun', 'bun remove @prisma/orm-postgres dotenv'],
    ['deno', 'deno remove @prisma/orm-postgres dotenv'],
  ] as const)('formats the %s command', (pm, command) => {
    expect(formatRemoveCommand(pm, ['@prisma/orm-postgres', 'dotenv'])).toBe(command);
  });
});

describe('formatRunScriptCommand', () => {
  it('formats npm run for npm', () => {
    expect(formatRunScriptCommand('npm', 'db:init')).toBe('npm run db:init');
  });

  it('formats pnpm run for pnpm', () => {
    expect(formatRunScriptCommand('pnpm', 'dev')).toBe('pnpm run dev');
  });

  it('formats yarn run for yarn', () => {
    expect(formatRunScriptCommand('yarn', 'dev')).toBe('yarn run dev');
  });

  it('formats bun run for bun', () => {
    expect(formatRunScriptCommand('bun', 'dev')).toBe('bun run dev');
  });

  it('formats deno task for deno', () => {
    expect(formatRunScriptCommand('deno', 'db:init')).toBe('deno task db:init');
  });
});
