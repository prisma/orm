import { fileURLToPath } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { dirname, resolve } from 'pathe';
import ts from 'typescript';
import { expect, it } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(testDirectory, 'write-to-a-view-diagnostics.virtual.ts');

const viewModel = 'StockMetadata is read from a database view, and nothing writes to a view';
const view = 'stock_metadata is a database view, and nothing writes to a view';

const explanations = {
  'StockMetadata.create(row)': viewModel,
  'StockMetadata.createAll([])': viewModel,
  'StockMetadata.createAndCount([])': viewModel,
  'StockMetadata.updateFirst({ delivered: true })': viewModel,
  'StockMetadata.deleteAll()': viewModel,
  'StockMetadata.deleteAndCount()': viewModel,
  'Stock.deleteAll()': 'hasWhere',
  'stock_metadata.insert([])': view,
  'stock_metadata.update({})': view,
  'stock_metadata.delete()': view,
} as const;

const fixture = `
import type postgres from '@internal/postgres/runtime';
import type { Contract } from './fixtures/stock/generated/contract';

declare const db: ReturnType<typeof postgres<Contract>>;
const { Stock, StockMetadata } = db.orm.public;
const { stock_metadata } = db.sql.public;
const row = { stockId: 'a', delivered: true };
${Object.keys(explanations)
  .map((call) => `${call};`)
  .join('\n')}
`;

function messages(): Readonly<Record<string, string>> {
  const { config } = ts.readConfigFile(
    resolve(testDirectory, '../../tsconfig.json'),
    ts.sys.readFile,
  );
  const parsed = ts.parseJsonConfigFileContent(config, ts.sys, resolve(testDirectory, '../..'));
  const options: ts.CompilerOptions = { ...parsed.options, noEmit: true, types: [] };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.readFile = (file) => (file === fixturePath ? fixture : readFile(file));
  host.fileExists = (file) => file === fixturePath || fileExists(file);
  const program = ts.createProgram([fixturePath], options, host);
  const source = program.getSourceFile(fixturePath);
  if (source === undefined) throw new Error('fixture not in program');
  const lines = fixture.split('\n');
  return Object.fromEntries(
    program.getSemanticDiagnostics(source).map(({ start, messageText }) => {
      const { line } = source.getLineAndCharacterOfPosition(start ?? 0);
      return [
        lines[line]?.replace(/;$/, '') ?? '',
        ts.flattenDiagnosticMessageText(messageText, '\n'),
      ];
    }),
  );
}

it(
  'explains a write to a view by the view, and an unfiltered write to a table by the filter',
  () => {
    expect(messages()).toEqual(
      Object.fromEntries(
        Object.entries(explanations).map(([call, explanation]) => [
          call,
          expect.stringContaining(explanation),
        ]),
      ),
    );
  },
  timeouts.typeScriptCompilation,
);
