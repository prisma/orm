import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'pathe';
import { schemaFor } from './schema';

export const packageRoot = resolve(import.meta.dirname, '..');
export const casesDir = join(packageRoot, 'cases');
export const generatedDir = join(packageRoot, '.generated');
export const countsPath = join(packageRoot, 'counts.json');
export const budgetsPath = join(packageRoot, 'budgets.json');

export const schemaSizes = [10, 500] as const;

const prismaConfig = `import { definePrismaConfig } from '@prisma/cli-engine';
import { postgres18, postgresDriver, defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: {
      path: './contract.prisma',
      requiredCapabilities: [...postgres18, ...postgresDriver],
    },
  }),
});
`;

const db = `import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract';
import contractJson from './contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);

export const db = postgres({ contract, url: 'postgres://localhost/type-perf' });
`;

export function listCases(dir = casesDir, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      if (entry.isDirectory()) return listCases(join(dir, entry.name), `${prefix}${entry.name}/`);
      return entry.name.endsWith('.ts') ? [`${prefix}${entry.name.slice(0, -'.ts'.length)}`] : [];
    })
    .sort();
}

export function caseFile(caseName: string): string {
  return join(casesDir, `${caseName}.ts`);
}

function schemaDir(models: number): string {
  return join(generatedDir, 'schemas', String(models));
}

export function emitSchema(models: number): void {
  const dir = schemaDir(models);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'contract.prisma'), schemaFor(models));
  writeFileSync(join(dir, 'prisma.config.ts'), prismaConfig);
  writeFileSync(join(dir, 'db.ts'), db);
  execFileSync(join(packageRoot, 'node_modules', '.bin', 'prisma'), ['contract', 'emit'], {
    cwd: dir,
    env: { ...process.env, PRISMA_DISABLE_TELEMETRY: '1' },
    stdio: 'pipe',
  });
}

export function writeProgram(caseName: string, models: number): string {
  const project = join(generatedDir, 'programs', String(models), caseName, 'tsconfig.json');
  const projectDir = dirname(project);
  mkdirSync(projectDir, { recursive: true });
  const tsconfig = {
    compilerOptions: {
      module: 'preserve',
      target: 'esnext',
      lib: ['esnext'],
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      resolveJsonModule: true,
      types: [],
      paths: { '#db': [relative(projectDir, join(schemaDir(models), 'db.ts'))] },
    },
    files: [relative(projectDir, caseFile(caseName))],
  };
  writeFileSync(project, `${JSON.stringify(tsconfig, null, 2)}\n`);
  return project;
}
