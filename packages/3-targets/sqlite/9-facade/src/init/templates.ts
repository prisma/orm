import type { ContractSourceFormat } from '@internal/config/config-types';
import { RequiredCapabilitiesList } from '@internal/family-sql/contract-entry';
import { capabilitiesBlockSource } from '@internal/sql-contract/required-capabilities';
import { renderImports, tsObjectSource } from '@internal/ts-render';
import { moduleBase } from '../config/module-base';
import { requiredCapabilityLists } from '../contract/required-capability-lists';

export const configModule = `${moduleBase}/config`;
const builder = `${moduleBase}/contract-builder`;
const required = new RequiredCapabilitiesList(builder, requiredCapabilityLists);
const contractOptions = tsObjectSource([['requiredCapabilities', required.renderTypeScript()]]);
const capabilitiesBlock = capabilitiesBlockSource(requiredCapabilityLists);

function builderImports(...symbols: readonly string[]): string {
  return renderImports([
    ...symbols.map((symbol) => ({ moduleSpecifier: builder, symbol })),
    ...required.importRequirements(),
  ]);
}

/** What `DATABASE_URL` holds: the path of the database file, from the folder commands run in. */
export const DATABASE_PATH = './dev.db';

export function starterContract(mode: ContractSourceFormat): string {
  return mode === 'typescript' ? starterContractTs() : starterContractPsl();
}

export function contractSample(mode: ContractSourceFormat): string {
  return mode === 'typescript' ? contractSampleTs() : contractSamplePsl();
}

/** The type a query result gives `id` in the starter contract: an integer in PSL, UUID text in TypeScript. */
export function starterIdType(mode: ContractSourceFormat): string {
  return mode === 'typescript' ? 'string' : 'number';
}

function contractSamplePsl(): string {
  return `\`\`\`prisma
${capabilitiesBlock}

model User {
  id       Int     @id @default(autoincrement())
  email    String  @unique
  username String?
  name     String?
}
\`\`\``;
}

function contractSampleTs(): string {
  return `\`\`\`typescript
${builderImports('defineContract')}

export const contract = defineContract(
  ${contractOptions},
  ({ field, model, gen, type }) => ({
    models: {
      User: model('User', {
        fields: {
          id: field.column(type.sql.Char(36)).id().onCreate(gen.uuid()),
          email: field.column(type.String()).unique(),
          username: field.column(type.String()).optional(),
          name: field.column(type.String()).optional(),
        },
      }),
    },
  }),
);
\`\`\``;
}

function starterContractPsl(): string {
  return `// use prisma-8

${capabilitiesBlock}

model User {
  id        Int                @id @default(autoincrement())
  email     String             @unique
  username  String?
  name      String?
  posts     Post[]
  createdAt DateTime           @default(now()) @onCreate(now())
  updatedAt temporal.UpdatedAt
}

model Post {
  id        Int                @id @default(autoincrement())
  title     String
  content   String?
  author    User               @relation(fields: [authorId], references: [id])
  authorId  Int
  createdAt DateTime           @default(now()) @onCreate(now())
  updatedAt temporal.UpdatedAt
}
`;
}

function starterContractTs(): string {
  return `${builderImports('defineContract', 'now')}

export const contract = defineContract(${contractOptions}, ({ field, model, rel, gen, type }) => {
  const User = model('User', {
    fields: {
      id: field.column(type.sql.Char(36)).id().onCreate(gen.uuid()),
      email: field.column(type.String()).unique(),
      username: field.column(type.String()).optional(),
      name: field.column(type.String()).optional(),
      createdAt: field.column(type.DateTime()).default(now()).onCreate(gen.now()),
      updatedAt: field.column(type.temporal.UpdatedAt()),
    },
  });

  const Post = model('Post', {
    fields: {
      id: field.column(type.sql.Char(36)).id().onCreate(gen.uuid()),
      title: field.column(type.String()),
      content: field.column(type.String()).optional(),
      authorId: field.column(type.sql.Char(36)),
      createdAt: field.column(type.DateTime()).default(now()).onCreate(gen.now()),
      updatedAt: field.column(type.temporal.UpdatedAt()),
    },
  });

  return {
    models: {
      User: User.relations({
        posts: rel.hasMany(Post, { by: 'authorId' }),
      }),
      Post: Post.relations({
        author: rel.belongsTo(User, { from: 'authorId', to: 'id' }),
      }),
    },
  };
});
`;
}

export function databaseFile(): string {
  return `import 'dotenv/config';
import sqlite from '${moduleBase}/runtime';
import { contractFromJson } from '${moduleBase}/static';
import type { Contract } from './contract.d.js';
import contractJson from './contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);

export const db = sqlite({
  contract,
  path: process.env['DATABASE_URL']!,
});
`;
}

export function envExample(): string {
  return [
    '# The path of the SQLite database file, relative to the folder you run commands and your app from.',
    '',
    `DATABASE_URL="${DATABASE_PATH}"`,
    '',
  ].join('\n');
}
