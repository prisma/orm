import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicShells, type ShellName } from '@internal/publish-surface/shells';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

function shellDir(name: ShellName): string {
  const shell = publicShells.get(name);
  if (shell === undefined) throw new Error(`unknown shell ${name}`);
  return join(repoRoot, shell.dir);
}

function namesTakenFrom(statement: ts.Statement): readonly string[] {
  if (ts.isImportDeclaration(statement)) {
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    const named =
      bindings === undefined
        ? []
        : ts.isNamedImports(bindings)
          ? bindings.elements.map((element) => (element.propertyName ?? element.name).text)
          : ['*'];
    return clause?.name === undefined ? named : ['default', ...named];
  }
  if (ts.isExportDeclaration(statement)) {
    const clause = statement.exportClause;
    return clause !== undefined && ts.isNamedExports(clause)
      ? clause.elements.map((element) => (element.propertyName ?? element.name).text)
      : ['*'];
  }
  return [];
}

function driverNamesInDeclarations(name: ShellName): readonly string[] {
  const dist = join(shellDir(name), 'dist');
  const files = readdirSync(dist, { recursive: true, encoding: 'utf8' }).filter((file) =>
    file.endsWith('.d.mts'),
  );
  expect(files).not.toEqual([]);
  const names = new Set<string>();
  for (const file of files) {
    const text = readFileSync(join(dist, file), 'utf8');
    expect(text).not.toMatch(/import\(["'](?:mongodb|bson)["']\)/);
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const from = statement.moduleSpecifier;
      if (from === undefined || !ts.isStringLiteral(from)) continue;
      if (!/^(?:mongodb|bson)(?:\/|$)/.test(from.text)) continue;
      for (const taken of namesTakenFrom(statement)) names.add(`${from.text}: ${taken}`);
    }
  }
  return [...names].sort();
}

describe('the MongoDB driver in the published packages', () => {
  it('the family names no driver in its manifest or its declarations', () => {
    const manifest = JSON.parse(
      readFileSync(join(shellDir('@prisma/orm-family-mongo'), 'package.json'), 'utf8'),
    );
    const listed = Object.keys({
      ...manifest.dependencies,
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies,
    });
    expect(listed).not.toContain('mongodb');
    expect(listed).not.toContain('bson');
    expect(driverNamesInDeclarations('@prisma/orm-family-mongo')).toEqual([]);
  });

  it('the target takes only the client, the database and the document from the driver', () => {
    expect(driverNamesInDeclarations('@prisma/orm-target-mongo')).toEqual([
      'mongodb: Db',
      'mongodb: Document',
      'mongodb: MongoClient',
    ]);
  });

  it('the facade takes only the client and the classes of ./bson from the driver', () => {
    expect(driverNamesInDeclarations('@prisma/orm-mongo')).toEqual([
      'mongodb: Binary',
      'mongodb: Decimal128',
      'mongodb: Long',
      'mongodb: MongoClient',
      'mongodb: ObjectId',
      'mongodb: Timestamp',
    ]);
  });
});
