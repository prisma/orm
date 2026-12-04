import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  commandsInOrder,
  detectPackageManager,
  formatAddCommands,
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
});

describe('formatAddCommands', () => {
  const EXACT = ['@prisma/orm-postgres@8.0.0-rc.28', '@prisma/orm-framework@8.0.0-rc.28'];

  it('prefixes packages with npm: for deno', () => {
    expect(formatAddCommands('deno', ['@internal/postgres', 'dotenv'])).toEqual([
      'deno add npm:@internal/postgres npm:dotenv',
    ]);
  });

  it('passes packages directly for other managers', () => {
    expect(formatAddCommands('pnpm', ['@internal/postgres', 'dotenv'])).toEqual([
      'pnpm add @internal/postgres dotenv',
    ]);
  });

  it('quotes the specs in a printed add command', () => {
    expect(formatAddCommands('pnpm', ['temporal-polyfill@^1.0.8', 'pg'])).toEqual([
      'pnpm add "temporal-polyfill@^1.0.8" pg',
    ]);
  });

  it.each([
    ['deno', 'deno add --dev npm:prisma'],
    ['npm', 'npm add -D prisma'],
  ] as const)('adds development dependencies with %s', (pm, command) => {
    expect(formatAddCommands(pm, ['prisma'], { dev: true })).toEqual([command]);
  });

  it.each([
    ['npm', `npm add --save-exact ${EXACT.join(' ')}`],
    ['pnpm', `pnpm add --save-exact ${EXACT.join(' ')}`],
    ['yarn', `yarn add --exact ${EXACT.join(' ')}`],
    ['bun', `bun add --exact ${EXACT.join(' ')}`],
    ['deno', `deno add ${EXACT.map((spec) => `npm:${spec}`).join(' ')}`],
  ] as const)('%s saves exact versions exactly', (pm, command) => {
    expect(formatAddCommands(pm, EXACT)).toEqual([command]);
  });

  it.each([
    ['npm', `npm add -D --save-exact ${EXACT.join(' ')}`],
    ['pnpm', `pnpm add -D --save-exact ${EXACT.join(' ')}`],
    ['yarn', `yarn add -D --exact ${EXACT.join(' ')}`],
    ['bun', `bun add -D --exact ${EXACT.join(' ')}`],
    ['deno', `deno add --dev ${EXACT.map((spec) => `npm:${spec}`).join(' ')}`],
  ] as const)('%s saves exact development dependencies exactly', (pm, command) => {
    expect(formatAddCommands(pm, EXACT, { dev: true })).toEqual([command]);
  });

  it.each([
    ['a caret range', 'pg@^8.22.0'],
    ['a tilde range', '@prisma/orm-postgres@~8.1.0'],
    ['a bare name', 'dotenv'],
    ['a dist-tag', 'prisma@latest'],
    ['a major only', '@prisma/client@7'],
  ])('adds no flag for %s', (_case, spec) => {
    expect({
      add: formatAddCommands('npm', [spec]),
      dev: formatAddCommands('npm', [spec], { dev: true }),
    }).toEqual({
      add: [`npm add ${quoteSpec(spec)}`],
      dev: [`npm add -D ${quoteSpec(spec)}`],
    });
  });

  it('gives exact versions and the rest as separate commands, exact first', () => {
    expect({
      npm: formatAddCommands('npm', ['dotenv', ...EXACT, 'pg@^8.22.0']),
      yarnDev: formatAddCommands('yarn', [...EXACT, '@types/node'], { dev: true }),
    }).toEqual({
      npm: [`npm add --save-exact ${EXACT.join(' ')}`, 'npm add dotenv "pg@^8.22.0"'],
      yarnDev: [`yarn add -D --exact ${EXACT.join(' ')}`, 'yarn add -D @types/node'],
    });
  });

  it('gives no command for no packages', () => {
    expect(formatAddCommands('npm', [])).toEqual([]);
  });
});

describe('commandsInOrder', () => {
  it('names one command, or several as steps in order', () => {
    expect({
      one: commandsInOrder(['pnpm add dotenv']),
      three: commandsInOrder(['pnpm add a@1.0.0', 'pnpm add b', 'pnpm add -D c']),
    }).toEqual({
      one: '`pnpm add dotenv`',
      three: '`pnpm add a@1.0.0`, then `pnpm add b`, then `pnpm add -D c`',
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
