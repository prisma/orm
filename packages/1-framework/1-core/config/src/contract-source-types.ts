import type { Contract } from '@internal/contract/types';
import type { DataTypeSupport } from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import type { GeneratorFunctionRegistry } from '@internal/framework-components/components';
import type {
  AssembledAuthoringContributions,
  ControlMutationDefaults,
} from '@internal/framework-components/control';
import type { Result } from '@internal/utils/result';
import type { NonExhaustive } from '@internal/utils/types';

export interface ContractSourceDiagnosticPosition {
  readonly offset: number;
  readonly line: number;
  readonly column: number;
}

export interface ContractSourceDiagnosticSpan {
  readonly start: ContractSourceDiagnosticPosition;
  readonly end: ContractSourceDiagnosticPosition;
}

export interface ContractSourceDiagnostic {
  readonly code: string;
  readonly message: string;
  readonly sourceId: string;
  readonly span?: ContractSourceDiagnosticSpan;
  /** `'warning'` for a finding that does not stop the source from producing a contract; absent means `'error'`. */
  readonly severity?: NonExhaustive<'error' | 'warning'>;
  /**
   * Optional structured payload for machine-readable consumers (agents,
   * IDE extensions, CLI auto-fix). Human-readable prose lives in `message`;
   * `data` carries the extracted facts (e.g. `{ namespace: 'pgvector' }`).
   */
  readonly data?: Readonly<Record<string, unknown>>;
}

export interface ContractSourceDiagnostics {
  readonly summary: string;
  readonly diagnostics: readonly ContractSourceDiagnostic[];
  readonly meta?: Record<string, unknown>;
}

export interface ContractSourceContext {
  readonly composedExtensions: readonly string[];
  /** Extension contracts keyed by space ID, required for cross-space FK resolution. */
  readonly composedExtensionContracts: ReadonlyMap<string, Contract>;
  readonly authoringContributions: AssembledAuthoringContributions;
  readonly codecLookup: CodecLookupWithDescriptors;
  /** The stack's data types with their authoring entries, so a written value can be read and cast into a receiving type. ADR 254. */
  readonly dataTypes: DataTypeSupport;
  readonly controlMutationDefaults: ControlMutationDefaults;
  /** The stack's generator functions, which `@onCreate(fn())` and `@onUpdate(fn())` resolve through. */
  readonly generatorFunctions: GeneratorFunctionRegistry;
  /**
   * The flat, expanded, deduped, sorted member file list — every
   * `source.inputs` glob resolved to the files it currently matches. A glob
   * can expand to many files or none, so this list's length and order do
   * not mirror `source.inputs` entry-for-entry.
   */
  readonly resolvedInputs: readonly string[];
  readonly defaultNamespaceId: string;
  /**
   * Receives a warning the source reports while it still produces a contract, such as a deprecated name. Callers that show diagnostics supply it; a source reports through it when present and otherwise drops the warning.
   */
  readonly reportWarning?: (diagnostic: ContractSourceDiagnostic) => void;
  readonly pslDiagnostics?:
    | {
        readonly describeUnsupportedAttribute?: unknown;
        readonly describeUnresolvedType?: unknown;
      }
    | undefined;
}

/**
 * The language a contract source's inputs are written in. Every source states
 * one. Tooling that reads the inputs itself, such as `contract format` and the
 * language server, checks this instead of guessing from file extensions.
 */
export type ContractSourceFormat = NonExhaustive<'psl' | 'typescript'>;

export interface ContractSourceProviderBase {
  /**
   * Glob patterns naming the contract source's member files. A wildcard-free
   * entry is the degenerate glob (a literal path). Directories are not
   * auto-expanded.
   */
  readonly inputs?: readonly string[];
  readonly load: (
    context: ContractSourceContext,
  ) => Promise<Result<Contract, ContractSourceDiagnostics>>;
}

/** The PSL grammar versions the parser knows. `prisma-7` reads the lines of a `view` block as model fields; Prisma 6 schemas use the same grammar. */
// biome-ignore lint/plugin/no-family-vocabulary: the parser names the grammar versions it parses
export type PslGrammar = 'prisma-7' | 'prisma-8';

/** What a PSL source tells the parser about its files. Every tool that parses the source's files passes these to the parser. */
export interface PslParserOptions {
  /** The grammar the files are written in. Defaults to `prisma-8`. */
  readonly grammar?: PslGrammar;
}

/** A named list of capability keys a PSL source supplies, which a `capabilities` block includes as `+<name>`. Supplying one adds nothing to a contract. */
export interface CapabilityMixin {
  readonly name: string;
  readonly keys: readonly string[];
  /** One line saying what the list is, such as the database version it describes. */
  readonly description: string;
}

export interface PslContractSourceProvider extends ContractSourceProviderBase {
  readonly format: 'psl';
  readonly parserOptions?: PslParserOptions;
  /** The capability mixins this source's schema can include. Every tool that binds the source's files passes these to the binder. */
  readonly capabilityMixins?: readonly CapabilityMixin[];
  /** Whether the config lists the contract's required capabilities beside the schema's path, so the schema may not list them in a `capabilities` block too. `contract infer` then writes no block. Prisma 9.0 removes the list beside the path, and this with it. */
  readonly requiredCapabilitiesInConfig?: boolean;
}

export interface TypeScriptContractSourceProvider extends ContractSourceProviderBase {
  readonly format: 'typescript';
}

export type ContractSourceProvider = NonExhaustive<
  PslContractSourceProvider | TypeScriptContractSourceProvider,
  'format'
>;
