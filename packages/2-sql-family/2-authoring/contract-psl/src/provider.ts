import { readFile } from 'node:fs/promises';
import type {
  CapabilityMixin,
  ContractConfig,
  ContractSourceDiagnostic,
} from '@internal/config/config-types';
import type { ControlPolicy } from '@internal/contract/types';
import { collectScalarTypeConstructors } from '@internal/framework-components/authoring';
import type { ExtensionPackRef, TargetPackRef } from '@internal/framework-components/components';
import {
  assertBinderSuppliesCapabilityMixins,
  buildSymbolTable,
  createBinder,
  isPrisma8Schema,
  mapPslDiagnostics,
} from '@internal/psl-parser';
import type { PslInterpretCapable } from '@internal/psl-parser/interpret';
import { withSeedDiagnostics } from '@internal/psl-parser/interpret';
import { parse } from '@internal/psl-parser/syntax';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import type { SqlNamespaceBase, SqlNamespaceInput } from '@internal/sql-contract/types';
import { applySqlSpecifierControlPolicy } from '@internal/sql-contract-ts/family-wiring';
import { assertDefined } from '@internal/utils/assertions';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok } from '@internal/utils/result';
import { basename, extname } from 'pathe';
import { isDynamicPattern } from 'tinyglobby';

import { interpretPslDocumentToSqlContract } from './interpreter';
import {
  type MissingRequiredCapabilities,
  requiredCapabilitiesOfSchema,
  takesDefaultRequiredCapabilities,
} from './required-capabilities-of-schema';
import { recordSourceGivenCapabilities } from './sources-given-capabilities';
import { recordSourceGivenNoCapabilities } from './sources-given-no-capabilities';

export interface PrismaContractOptions {
  readonly output?: string;
  readonly target: TargetPackRef<'sql', string>;
  readonly composedExtensionPackRefs?: readonly ExtensionPackRef<'sql', string>[];
  readonly createNamespace: (input: SqlNamespaceInput) => SqlNamespaceBase;
  readonly defaultControlPolicy?: ControlPolicy;
  /** The target's default codec ids for an `enum` block that omits `@@type`. */
  readonly enumInferenceCodecs?: { readonly text: string; readonly int: string };
  /** The capabilities the contract requires, as its author lists them in the config. A schema with a `capabilities` block lists them there instead. No component adds to them. */
  readonly requiredCapabilities?: RequiredCapabilities;
  /** The named lists of capability keys a `capabilities` block can include, as `+<name>`. A target's config supplies its own. */
  readonly capabilityMixins?: readonly CapabilityMixin[];
  /** What the target does when the schema has no `capabilities` block and the author lists none: a default list, or a refusal. Kept apart from `requiredCapabilities`, which is the author's. */
  readonly missingRequiredCapabilities?: MissingRequiredCapabilities;
}

/**
 * The directory portion of `pattern` before its first glob-magic segment,
 * joined back with `/` (e.g. a `prisma` directory holding a recursive
 * `.prisma` glob derives `./prisma`). A rootless pattern with no static
 * segments yields `''`.
 */
function staticPrefixDirectory(pattern: string): string {
  const staticSegments: string[] = [];
  for (const segment of pattern.replaceAll('\\', '/').split('/')) {
    if (isDynamicPattern(segment)) break;
    staticSegments.push(segment);
  }
  return staticSegments.join('/');
}

/**
 * Derives the emit output path from the schema input path so artefacts land
 * colocated with the source (e.g. `src/contract/schema.prisma` →
 * `src/contract/contract.json`). A glob-shaped path derives from its static
 * prefix directory instead (a recursive glob under `prisma` derives
 * `./prisma/contract.json`). The provider owns this because it is the only
 * layer that knows the input path; the upstream `normalizeContractConfig`
 * default is a last-resort fallback for providers that don't carry one.
 */
function defaultOutputFromSchemaPath(schemaPath: string): string {
  if (isDynamicPattern(schemaPath)) {
    const prefix = staticPrefixDirectory(schemaPath);
    return prefix.length === 0 ? 'contract.json' : `${prefix}/contract.json`;
  }
  const ext = extname(schemaPath);
  if (ext.length === 0) return `${schemaPath}.json`;
  const base = schemaPath.slice(0, -ext.length);
  // PSL schemas commonly use `schema.prisma`; the emitted JSON is called
  // `contract.json` to mirror the rest of the toolchain, not `schema.json`.
  // Match only the exact basename `schema` so files like `my-schema.prisma`
  // are not silently rewritten to `my-contract.json`.
  if (basename(base) === 'schema') {
    return `${base.slice(0, -'schema'.length)}contract.json`;
  }
  return `${base}.json`;
}

const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** A source's own mixins win over the target's of the same name. */
function withOwnMixinsFirst(
  own: readonly CapabilityMixin[],
  target: readonly CapabilityMixin[],
): readonly CapabilityMixin[] {
  const ownNames = new Set(own.map(({ name }) => name));
  return [...own, ...target.filter(({ name }) => !ownNames.has(name))];
}

function isDirectoryError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EISDIR';
}

export function prismaContract(schemaPath: string, options: PrismaContractOptions): ContractConfig {
  const capabilityMixins = options.capabilityMixins ?? [];
  const source: PslInterpretCapable = {
    format: 'psl',
    inputs: [schemaPath],
    capabilityMixins,
    interpret(input, context) {
      assertBinderSuppliesCapabilityMixins(input.binder, capabilityMixins);
      const { requiredCapabilities, diagnostics: capabilityDiagnostics } =
        requiredCapabilitiesOfSchema({
          capabilities: input.symbolTable.capabilities,
          documents: input.documents,
          sources: input.sources,
          listed: options.requiredCapabilities,
          missing: options.missingRequiredCapabilities,
          schemaPath,
        });
      const scalarColumnDescriptors = collectScalarTypeConstructors(
        context.authoringContributions.type,
      );
      const interpreted = interpretPslDocumentToSqlContract({
        documents: input.documents,
        symbolTable: input.symbolTable,
        sources: input.sources,
        binder: input.binder,
        seedDiagnostics: [],
        target: options.target,
        authoringContributions: context.authoringContributions,
        scalarColumnDescriptors,
        ...ifDefined(
          'composedExtensions',
          context.composedExtensions.length > 0 ? [...context.composedExtensions] : undefined,
        ),
        composedExtensionContracts: context.composedExtensionContracts,
        ...ifDefined(
          'composedExtensionPackRefs',
          options.composedExtensionPackRefs?.length ? options.composedExtensionPackRefs : undefined,
        ),
        controlMutationDefaults: context.controlMutationDefaults,
        generatorFunctions: context.generatorFunctions,
        createNamespace: options.createNamespace,
        requiredCapabilities,
        codecLookup: context.codecLookup,
        dataTypes: context.dataTypes,
        ...ifDefined('enumInferenceCodecs', options.enumInferenceCodecs),
        ...ifDefined('reportWarning', context.reportWarning),
      });
      return withSeedDiagnostics(interpreted, capabilityDiagnostics);
    },
    async load(context) {
      const candidates = [...new Set(context.resolvedInputs)].sort();
      if (candidates.length === 0) {
        return notOk({
          summary: 'No schema files matched the configured contract source',
          diagnostics: [
            {
              code: 'PSL_NO_SCHEMA_FILES_MATCHED',
              message: `No files matched the configured pattern "${schemaPath}"`,
              sourceId: schemaPath,
            },
          ],
        });
      }

      const readDiagnostics: ContractSourceDiagnostic[] = [];
      const members: { readonly path: string; readonly text: string }[] = [];
      const undirected: string[] = [];
      let anyFileOptedIn = false;
      for (const path of candidates) {
        try {
          const bytes = await readFile(path);
          if (isPrisma8Schema(bytes.toString('utf-8'))) {
            anyFileOptedIn = true;
            members.push({ path, text: strictUtf8.decode(bytes) });
          } else {
            undirected.push(path);
          }
        } catch (error) {
          readDiagnostics.push({
            code: 'PSL_SCHEMA_READ_FAILED',
            message: isDirectoryError(error)
              ? `${path} is a folder. A Prisma 8 schema's path names a .prisma file or a glob: for the files in this folder, use '${schemaPath.replace(/\/+$/, '')}/*.prisma'`
              : `Could not read ${path}: ${error instanceof Error ? error.message : String(error)}`,
            sourceId: path,
          });
        }
      }

      if (members.length === 0) {
        if (anyFileOptedIn || undirected.length === 0) {
          return notOk({
            summary: 'Failed to read Prisma schema files',
            diagnostics: readDiagnostics,
          });
        }
        return notOk({
          summary: 'No schema file carries the "// use prisma-8" directive',
          diagnostics: [
            ...readDiagnostics,
            {
              code: 'PSL_NO_OPTED_IN_SCHEMA_FILES',
              message: `None of the matched files carry the "// use prisma-8" directive: ${undirected.join(', ')}`,
              sourceId: schemaPath,
            },
          ],
        });
      }

      const parsed = members.map(({ path, text }) => parse(text, path));
      const documents = parsed.map(({ document }) => document);
      const [firstSources, ...restSources] = parsed.map(({ sources }) => sources);
      assertDefined(firstSources, 'prismaContract requires at least one parsed schema file');
      const sources = firstSources.merge(...restSources);

      // Do not short-circuit on provider-level diagnostics; recovered CST can
      // still produce interpreter diagnostics in the same response.
      const seedDiagnostics = [
        ...readDiagnostics,
        ...mapPslDiagnostics(
          parsed.flatMap(({ diagnostics }) => diagnostics),
          sources,
        ),
      ];

      const { symbolTable, diagnostics: symbolTableDiagnostics } = buildSymbolTable({
        documents,
        sources,
        defaultNamespaceId: context.defaultNamespaceId,
      });
      const { binder, diagnostics: binderDiagnostics } = createBinder({
        capabilityMixins,
        symbolTable,
        sources,
        context,
      });
      const interpreted = withSeedDiagnostics(
        this.interpret({ documents, sources, symbolTable, binder }, context),
        [
          ...seedDiagnostics,
          ...mapPslDiagnostics([...symbolTableDiagnostics, ...binderDiagnostics], sources),
        ],
      );
      if (!interpreted.ok) {
        return interpreted;
      }

      // The specifier's policy lands after the contract is built, so the
      // funnel runs here rather than at the emission site: a table that only
      // becomes non-managed now must still shed its derived checks.
      const contract = applySqlSpecifierControlPolicy(
        interpreted.value,
        options.defaultControlPolicy,
        options.createNamespace,
      );
      const missing = options.missingRequiredCapabilities;
      if (
        missing?.kind === 'default' &&
        takesDefaultRequiredCapabilities({
          capabilities: symbolTable.capabilities,
          listed: options.requiredCapabilities,
          missing,
        })
      ) {
        missing.onDefaulted(contract, context);
      }
      return ok(contract);
    },
  };

  if (options.requiredCapabilities !== undefined) recordSourceGivenCapabilities(source);
  if (
    options.requiredCapabilities === undefined &&
    options.missingRequiredCapabilities === undefined
  ) {
    recordSourceGivenNoCapabilities(source, {
      kind: 'schema',
      rebuild: (target) =>
        prismaContract(schemaPath, {
          ...options,
          ...target,
          capabilityMixins: withOwnMixinsFirst(capabilityMixins, target.capabilityMixins),
        }),
    });
  }
  return {
    source,
    output: options.output ?? defaultOutputFromSchemaPath(schemaPath),
  };
}
