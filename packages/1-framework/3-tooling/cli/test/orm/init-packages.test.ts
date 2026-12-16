import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { linesStillWritten, replaceFile, writeDependencyLines } from '../../src/orm/init-packages';
import { declaredPackages } from '../../src/orm/init-target-package';
import { createTestProjectDir } from '../utils/test-project-dir';

let projectDir: string;

beforeEach(() => {
  projectDir = createTestProjectDir('init-packages');
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

function writeManifest(text: string): void {
  writeFileSync(join(projectDir, 'package.json'), text, 'utf-8');
}

const manifestText = () => readFileSync(join(projectDir, 'package.json'), 'utf-8');

const write = (lines: Record<string, string>) =>
  writeDependencyLines(projectDir, new Map(Object.entries(lines)), new Set(['prisma'])).changed;

describe('writing the Prisma lines into package.json', () => {
  it('keeps tab indentation and the final newline', () => {
    writeManifest('{\n\t"dependencies": {\n\t\t"@prisma/orm-postgres": "^8.1.0"\n\t}\n}\n');

    const changed = write({ '@prisma/orm-postgres': '8.1.0' });

    expect({ changed, text: manifestText() }).toEqual({
      changed: true,
      text: '{\n\t"dependencies": {\n\t\t"@prisma/orm-postgres": "8.1.0"\n\t}\n}\n',
    });
  });

  it('keeps Windows line endings', () => {
    writeManifest(
      '{\r\n  "dependencies": {\r\n    "@prisma/orm-postgres": "^8.1.0"\r\n  }\r\n}\r\n',
    );

    write({ '@prisma/orm-postgres': '8.1.0' });

    expect(manifestText()).toBe(
      '{\r\n  "dependencies": {\r\n    "@prisma/orm-postgres": "8.1.0"\r\n  }\r\n}\r\n',
    );
  });

  it('updates a package in every dependency field that lists it, and leaves its peer range alone', () => {
    writeManifest(
      `${JSON.stringify({
        dependencies: { '@prisma/orm-toolchain': '^8.1.0' },
        devDependencies: { '@prisma/orm-toolchain': '^8.1.0' },
        peerDependencies: { '@prisma/orm-toolchain': '^8.0.0' },
      })}`,
    );

    write({ '@prisma/orm-toolchain': '8.1.0' });

    expect(JSON.parse(manifestText())).toEqual({
      dependencies: { '@prisma/orm-toolchain': '8.1.0' },
      devDependencies: { '@prisma/orm-toolchain': '8.1.0' },
      peerDependencies: { '@prisma/orm-toolchain': '^8.0.0' },
    });
  });

  it('puts a package no field lists in devDependencies or dependencies, as given', () => {
    writeManifest('{}');

    write({ prisma: '^8.1.2', '@prisma/orm-postgres': '^8.1.0' });

    expect(JSON.parse(manifestText())).toEqual({
      devDependencies: { prisma: '^8.1.2' },
      dependencies: { '@prisma/orm-postgres': '^8.1.0' },
    });
  });

  it('leaves the file untouched when every line is already written', () => {
    const text = '{ "dependencies": { "@prisma/orm-postgres": "8.1.0" }, "files": ["dist"] }';
    writeManifest(text);

    const changed = write({ '@prisma/orm-postgres': '8.1.0' });

    expect({ changed, text: manifestText() }).toEqual({ changed: false, text });
  });
});

describe('replacing a file', () => {
  it('keeps the file mode', () => {
    const target = join(projectDir, 'package.json');
    writeFileSync(target, '{}');
    chmodSync(target, 0o600);

    replaceFile(target, '{ "name": "app" }');

    expect({ mode: statSync(target).mode & 0o777, text: readFileSync(target, 'utf-8') }).toEqual({
      mode: 0o600,
      text: '{ "name": "app" }',
    });
  });

  it('restores mode bits the umask removes', () => {
    const target = join(projectDir, 'package.json');
    writeFileSync(target, '{}');
    chmodSync(target, 0o644);
    const umask = process.umask(0o077);
    try {
      replaceFile(target, '{ "name": "app" }');
    } finally {
      process.umask(umask);
    }

    expect(statSync(target).mode & 0o777).toBe(0o644);
  });

  it('replaces the file a symlink points to and keeps the link', () => {
    const real = join(projectDir, 'shared', 'package.json');
    mkdirSync(join(projectDir, 'shared'));
    writeFileSync(real, '{}');
    const link = join(projectDir, 'package.json');
    symlinkSync(real, link);

    replaceFile(link, '{ "name": "app" }');

    expect({
      link: lstatSync(link).isSymbolicLink(),
      text: readFileSync(real, 'utf-8'),
    }).toEqual({ link: true, text: '{ "name": "app" }' });
  });

  it('removes its temporary file and leaves the target as it was when the replace fails', () => {
    const target = join(projectDir, 'package.json');
    mkdirSync(join(target, 'occupied'), { recursive: true });

    expect(() => replaceFile(target, '{}')).toThrow();
    expect({
      temporary: existsSync(`${target}.${process.pid}.tmp`),
      target: existsSync(join(target, 'occupied')),
    }).toEqual({ temporary: false, target: true });
  });
});

describe('whether package.json still holds the lines init wrote', () => {
  function writtenInBothFields() {
    writeManifest(
      JSON.stringify({ dependencies: { prisma: '8.0.4' }, devDependencies: { prisma: '8.0.4' } }),
    );
    return writeDependencyLines(projectDir, new Map([['prisma', '8.1.2']]), new Set(['prisma']))
      .written;
  }

  function editManifest(change: (manifest: Record<string, Record<string, string>>) => void) {
    const manifest = JSON.parse(manifestText());
    change(manifest);
    writeManifest(JSON.stringify(manifest));
  }

  it('records every field it wrote each line into', () => {
    expect(writtenInBothFields()).toEqual([
      { name: 'prisma', field: 'dependencies', line: '8.1.2' },
      { name: 'prisma', field: 'devDependencies', line: '8.1.2' },
    ]);
  });

  it('holds them when every field it wrote still has its line', () => {
    const written = writtenInBothFields();

    expect(linesStillWritten(projectDir, written)).toBe(true);
  });

  it('does not hold them when one of two fields changed', () => {
    const written = writtenInBothFields();
    editManifest((manifest) => {
      manifest['devDependencies'] = { prisma: '^8.1.2' };
    });

    expect(linesStillWritten(projectDir, written)).toBe(false);
  });

  it('does not hold them when one of two entries was removed', () => {
    const written = writtenInBothFields();
    editManifest((manifest) => {
      manifest['devDependencies'] = {};
    });

    expect(linesStillWritten(projectDir, written)).toBe(false);
  });

  it('does not hold them when the file cannot be read', () => {
    const written = writtenInBothFields();
    writeManifest('{ not json');

    expect(linesStillWritten(projectDir, written)).toBe(false);
  });
});

describe('the lines package.json declares', () => {
  it('reads a package in several fields as npm does: optionalDependencies, then dependencies, then devDependencies, then the peer range', () => {
    writeManifest(
      JSON.stringify({
        peerDependencies: { a: '^1.0.0', b: '^1.0.0', c: '^1.0.0' },
        devDependencies: { a: '1.0.1', b: '1.0.1', c: '1.0.1' },
        dependencies: { b: '1.0.2', c: '1.0.2' },
        optionalDependencies: { c: '1.0.3' },
      }),
    );

    expect(Object.fromEntries(declaredPackages(projectDir))).toEqual({
      a: '1.0.1',
      b: '1.0.2',
      c: '1.0.3',
    });
  });
});
