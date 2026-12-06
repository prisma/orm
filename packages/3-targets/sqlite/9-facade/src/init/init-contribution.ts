import type {
  ContractEntryNode,
  InitContribution,
  QuickReferenceInput,
} from '@internal/cli/init-contribution';
import { renderImports } from '@internal/ts-render';
import { dirname, isAbsolute } from 'pathe';
import { moduleBase } from '../config/module-base';
import { contractEntry } from './contract-entry';
import { renderTemplate } from './render';
import {
  configModule,
  contractSample,
  DATABASE_PATH,
  databaseFile,
  envExample,
  starterContract,
  starterIdType,
} from './templates';

/** The import block of the config the quick reference shows, as `init` writes it around `entry`. */
function configImports(entry: ContractEntryNode): string {
  return renderImports([
    { moduleSpecifier: 'prisma/config', symbol: 'definePrismaConfig' },
    { moduleSpecifier: configModule, symbol: 'defineConfig', alias: 'ormConfig' },
    ...entry.importRequirements(),
  ]);
}

function quickReference(input: QuickReferenceInput): string {
  const entry = contractEntry({
    kind: 'starter',
    mode: input.mode,
    path: isAbsolute(input.schemaPath) ? input.schemaPath : `./${input.schemaPath}`,
  });
  const schemaDir = dirname(input.schemaPath);
  return renderTemplate('init-quick-reference.md', {
    schemaPath: input.schemaPath,
    schemaDir,
    dbImportPath: `./${schemaDir}/db`,
    pkgRun: input.cliCommand,
    pkg: moduleBase,
    configImports: configImports(entry),
    contractEntry: entry.renderTypeScript().replaceAll('\n', '\n    '),
    schemaSample: contractSample(input.mode),
    idType: starterIdType(input.mode),
    requirements: input.requirements,
    databasePath: DATABASE_PATH,
  });
}

const contribution: InitContribution = {
  label: 'SQLite',
  configModule,
  peerPackages: [],
  authoringModes: ['psl', 'typescript'],
  starterContract,
  contractSample,
  databaseFile,
  envExample,
  quickReference,
  contractEntry,
};

export default contribution;
