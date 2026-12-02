import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import { type Detection, detectionHits } from '../guide-detections';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(
  here,
  '../../../../../skills/prisma-8/references/scripts/find-detection-hits.ts',
);

const BOOLEAN_CODEC_TYPE = String.raw`(?<!\b(?:import|export)\s+(?:type\s+)?\{[^}]*)\bBooleanCodecType\b(?!\s*<)`;

const PROJECT: Readonly<Record<string, string>> = {
  'root-hit.ts': 'const codec: BooleanCodecType = make();\n',
  'src/import-only.ts': "import { BooleanCodecType } from '@prisma/orm-postgres';\n",
  'src/multiline-import.ts':
    "import {\n  type Other,\n  BooleanCodecType,\n} from '@prisma/orm-postgres';\n",
  'src/generic.cts': 'type T = BooleanCodecType<string>;\n',
  'src/nested/hit-after-import.mts':
    "import { BooleanCodecType } from '@prisma/orm-postgres';\nlet c: BooleanCodecType;\n",
  'src/component.tsx': 'export const C = (p: { c: BooleanCodecType }) => null;\n',
  'src/schema.prisma': 'model User {\n  id Int @id\n}\n\nenum Role {\n  A\n}\n',
  'src/quote.ts': `const q = "it's";\n`,
  'node_modules/pkg/index.ts': 'let c: BooleanCodecType;\n',
  'packages/app/node_modules/pkg/index.ts': 'let c: BooleanCodecType;\n',
  '.cache/hit.ts': 'let c: BooleanCodecType;\n',
  '.github/workflows/ci.yml': 'run: prisma db update\n',
  '.yarnrc.yml': 'nodeLinker: node-modules\n',
  'package.json': '{"scripts":{"deploy":"prisma db update"}}\n',
};

const workDirs: string[] = [];

afterAll(() => {
  for (const dir of workDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The sample project on disk, with a link to a file, a link to a folder and a link to nothing. */
function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'find-detection-hits-'));
  workDirs.push(root);
  for (const [path, content] of Object.entries(PROJECT)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  symlinkSync('root-hit.ts', join(root, 'linked-file.ts'));
  symlinkSync('src', join(root, 'linked-folder'));
  symlinkSync('missing.ts', join(root, 'broken.ts'));
  return root;
}

/** Every regular file under `dir`, keyed by its path from `root`; links are not files. */
function projectFiles(root: string, dir = root): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(files, projectFiles(root, path));
    else if (entry.isFile()) files[relative(root, path)] = readFileSync(path, 'utf8');
  }
  return files;
}

function scriptHits(root: string, detection: Detection) {
  const args = [
    detection.glob ?? '',
    ...(detection.matches ?? []),
    ...(detection.contains === undefined ? [] : ['--contains', ...detection.contains]),
  ];
  const run = spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
  return {
    status: run.status,
    stderr: run.stderr,
    hits: run.stdout.split('\n').filter((line) => line !== ''),
  };
}

const CASES: readonly (readonly [string, Detection, readonly string[]])[] = [
  [
    'a pattern with a lookbehind of unbounded length',
    { glob: '**/*.{ts,tsx,mts,cts}', matches: [BOOLEAN_CODEC_TYPE] },
    ['root-hit.ts', 'src/component.tsx', 'src/nested/hit-after-import.mts'],
  ],
  [
    'a pattern that spans lines',
    { glob: '**/*.prisma', matches: [String.raw`model User \{[^}]*\}\s*enum Role`] },
    ['src/schema.prisma'],
  ],
  ['a contains text with a quote', { glob: '**/*.ts', contains: ["it's"] }, ['src/quote.ts']],
  [
    'patterns and contains texts together',
    { glob: '**/*.ts', matches: ['^const codec'], contains: ["it's"] },
    ['root-hit.ts', 'src/quote.ts'],
  ],
  [
    'a glob that names a dot folder and a dot file',
    {
      glob: '{**/{package.json,*.yml},.github/workflows/*.{yml,yaml},.yarnrc.yml}',
      contains: ['prisma db update', 'nodeLinker'],
    },
    ['.github/workflows/ci.yml', '.yarnrc.yml', 'package.json'],
  ],
  [
    'every file',
    { glob: '**/*', contains: ['BooleanCodecType'] },
    [
      'root-hit.ts',
      'src/component.tsx',
      'src/generic.cts',
      'src/import-only.ts',
      'src/multiline-import.ts',
      'src/nested/hit-after-import.mts',
    ],
  ],
];

describe('the find-detection-hits script of the prisma-8 skill', () => {
  const root = project();
  const files = projectFiles(root);

  it.each(CASES)(
    'finds the files the detection runner finds, for %s',
    (_name, detection, expected) => {
      expect(detectionHits(detection, files)).toEqual(expected);
      expect(scriptHits(root, detection)).toEqual({ status: 0, stderr: '', hits: expected });
    },
  );
});
