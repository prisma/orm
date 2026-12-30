import { existsSync } from 'node:fs';
import { ormConfigSection } from '@internal/config-loader';
import type { SuppliedCapabilityList } from '@internal/framework-components/control';
import { printPsl as printPslFromAst } from '@internal/psl-printer';
import { InvariantError } from '@internal/utils/invariant-error';
import type { Block, Presentations } from '@prisma/cli-engine';
import { flag } from '@prisma/cli-engine';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { relative } from 'pathe';
import { createControlClient as createDefaultControlClient } from '../../control-api/client';
import { errorFromCaught } from '../../control-api/operations/caught-errors';
import { retryCommandFor } from '../../control-api/operations/ref-resolution';
import { shellQuoted } from '../../control-api/statements/statement-flag';
import type { ControlClient, ControlClientOptions } from '../../control-api/types';
import {
  errorDatabaseConnectionRequired,
  errorDriverRequired,
  errorRuntime,
} from '../../utils/cli-errors';
import { closeQuietly, maskConnectionUrl } from '../../utils/command-helpers';
import { chooseAction } from '../../utils/next-actions';
import { publishTextArtifact } from '../../utils/publish-text-artifact';
import { defineOrmCommand } from '../define-command';
import { dbFlag } from '../flags';
import { normalizeError } from '../normalize-error';
import type { ContractInferOutput } from '../output/contract';
import { outputSchemaSpecifier } from '../output/schema-files';
import { targetOf } from '../output/shapes';
import { controlProgressReporter } from '../progress';
import { importFromProject } from '../project-modules';
import { createIsInitStarter, type IsInitStarter } from './init-starter';
import { inferredContractPathFor } from './paths';

type InferDocument = ContractInferOutput;

function inferPresentations(inputs: {
  readonly document: InferDocument;
  readonly database: string | undefined;
}): Presentations {
  const { document, database } = inputs;
  return {
    stdout: () => [[document.psl.path]],
    next: () => [],
    human: (): readonly Block[] => [
      ...(database === undefined
        ? []
        : [
            {
              kind: 'fields' as const,
              rail: true,
              rows: [{ label: 'database', value: database }],
            },
          ]),
      {
        kind: 'summary',
        status: 'ok',
        text: [{ text: 'Contract written to ' }, { text: document.psl.path, tone: 'identifier' }],
      },
    ],
    json: () => document,
  };
}

/**
 * The lists the configured PSL source supplies, from which the inferred `capabilities` block names the database's version list and the driver list, in the form `init` writes. None when the config lists the capabilities beside the schema's path: a schema that lists them too is refused, so the inferred schema keeps the config's list and has no block.
 */
function suppliedCapabilityLists(
  source:
    | {
        readonly format: string;
        readonly capabilityMixins?: readonly SuppliedCapabilityList[] | undefined;
        readonly requiredCapabilitiesInConfig?: boolean | undefined;
      }
    | undefined,
): readonly SuppliedCapabilityList[] {
  if (source?.format !== 'psl' || source.requiredCapabilitiesInConfig === true) return [];
  return source.capabilityMixins ?? [];
}

function overwriteQuestion(displayPath: string): string {
  return `contract infer replaces ${displayPath} with the contract it reads from the database, losing anything you wrote in it.`;
}

/** What `contract infer` uses of the control client; doubles implement just this. */
export type InferControlClient = Pick<
  ControlClient,
  'introspect' | 'inferPslContract' | 'getPslBlockDescriptors' | 'close'
>;

export interface ContractInferCommandDeps {
  readonly createControlClient: (options: ControlClientOptions) => InferControlClient;
  readonly printPsl: typeof printPslFromAst;
  readonly isInitStarter: IsInitStarter;
}

export function createContractInferCommand({
  createControlClient,
  printPsl,
  isInitStarter,
}: ContractInferCommandDeps) {
  return defineOrmCommand({
    help: {
      summary: 'Infer a PSL contract from the live database schema',
      description:
        'Reads the live database schema and writes an inferred PSL contract to\n' +
        'disk. This command stops at contract.prisma; follow it with\n' +
        '`contract emit` and `db sign` as separate steps. It replaces the\n' +
        'starter contract `orm init` wrote without asking. Before replacing any\n' +
        'other file at the output path, it asks you to type that path, or to\n' +
        'pass it as `--confirm <path>`.',
      examples: [
        'contract infer --db $DATABASE_URL',
        'contract infer --db $DATABASE_URL --output ./src/prisma/contract.prisma',
        'contract infer --json',
      ],
    },
    outputSchema: outputSchemaSpecifier('contract infer'),
    args: {
      flags: {
        db: dbFlag,
        output: flag.string({
          brief: 'Write the inferred PSL contract to the specified path',
          placeholder: 'path',
        }),
      },
    },
    needs: { config: ormConfigSection },
    handler: async (args, ctx) => {
      const dbConnection = args.flags.db ?? ctx.config.db?.connection;
      if (dbConnection === undefined) {
        return notOk(
          normalizeError(
            errorDatabaseConnectionRequired({
              why: 'Database connection is required for contract infer (set db.connection in prisma.config.ts, or pass --db <url>)',
              commandName: 'contract infer',
              retryCommand: retryCommandFor({
                invocation: ctx,
                commandName: 'contract infer',
                rerunArgs:
                  args.flags.output === undefined
                    ? []
                    : ['--output', shellQuoted(args.flags.output)],
              }),
              missingFlags: ['--db'],
            }),
          ),
        );
      }
      if (ctx.config.driver === undefined) {
        return notOk(
          normalizeError(
            errorDriverRequired({ why: 'Config.driver is required for contract infer' }),
          ),
        );
      }

      const outputPath = inferredContractPathFor({
        config: ctx.config,
        cwd: ctx.cwd,
        output: args.flags.output,
      });
      const displayPath = relative(ctx.cwd, outputPath);
      const starterDir = ctx.config.baseDir ?? ctx.cwd;
      const consentToOverwrite = async () => {
        if (!(await ctx.prompt.consent(overwriteQuestion(displayPath), { token: displayPath }))) {
          throw new InvariantError('A consent with a token either returns true or throws.');
        }
      };
      const needsConsent = async () =>
        existsSync(outputPath) && !(await isInitStarter(outputPath, starterDir));
      const askedEarly = await needsConsent();
      if (askedEarly) {
        await consentToOverwrite();
      }

      const client = createControlClient({
        family: ctx.config.family,
        target: ctx.config.target,
        adapter: ctx.config.adapter,
        driver: ctx.config.driver,
        extensions: ctx.config.extensions ?? [],
      });

      let pslContent: string;
      try {
        const schema = await client.introspect({
          connection: dbConnection,
          onProgress: controlProgressReporter(ctx.report),
        });
        const pslContractAst = await client.inferPslContract(schema, {
          capabilityMixins: suppliedCapabilityLists(ctx.config.contract?.source),
        });
        if (pslContractAst === undefined) {
          return notOk(
            normalizeError(
              errorRuntime(
                'CONTRACT.INFER_UNSUPPORTED',
                'contract infer is not supported for this family',
                {
                  why: 'The configured family does not implement the PslContractInferCapable capability, so an inferred PSL contract cannot be produced from the live database schema.',
                  nextActions: [
                    chooseAction(
                      // biome-ignore lint/plugin/no-family-vocabulary: names a family on purpose — this is user-facing guidance about which family to switch to, not a framework type
                      'Use a family that supports contract inference (e.g. SQL/Postgres).',
                    ),
                  ],
                },
              ),
            ),
          );
        }
        pslContent = printPsl(pslContractAst, {
          pslBlockDescriptors: client.getPslBlockDescriptors(),
          description:
            'Contract inferred from the live database schema. Edit as needed, then run `prisma contract emit`.',
        });
      } catch (error) {
        return notOk(
          normalizeError(
            errorFromCaught(
              error,
              (message) => `Unexpected error during contract infer: ${message}`,
              {
                connection: typeof dbConnection === 'string' ? dbConnection : undefined,
              },
            ),
          ),
        );
      } finally {
        await closeQuietly(client);
      }

      if (!askedEarly && (await needsConsent())) {
        await consentToOverwrite();
      }
      await publishTextArtifact({
        path: outputPath,
        content: pslContent,
        publicationToken: String(process.hrtime.bigint()),
      });

      const database =
        typeof dbConnection === 'string' ? maskConnectionUrl(dbConnection) : undefined;
      const document: InferDocument = {
        target: targetOf({
          familyId: ctx.config.family.familyId,
          targetId: ctx.config.target.targetId,
        }),
        psl: { path: displayPath },
      };

      return ok(ctx.present({ data: document }, inferPresentations({ document, database })));
    },
  });
}

export const contractInferCommand = createContractInferCommand({
  createControlClient: createDefaultControlClient,
  printPsl: printPslFromAst,
  isInitStarter: createIsInitStarter(importFromProject),
});
