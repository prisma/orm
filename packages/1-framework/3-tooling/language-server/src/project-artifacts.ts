import type { ContractSourceDiagnostic, PslParserOptions } from '@internal/config/config-types';
import {
  type Binder,
  type BinderResult,
  buildSymbolTable,
  createBinder,
  isPrisma8Schema,
  type PslDiagnostic,
  type SymbolTable,
  type SymbolTableResult,
} from '@internal/psl-parser';
import { PslSources, type SourceFile } from '@internal/psl-parser/syntax';
import { LSPErrorCodes, ResponseError } from 'vscode-languageserver';
import type { ProjectInterpretation } from './config-resolution';
import {
  type LspDiagnostic,
  mapInterpreterDiagnostic,
  mapParseDiagnostics,
  ParseDiagnosticSeverity,
} from './diagnostic-mapping';
import { DocumentSnapshot } from './document-snapshot';
import { binderContextFromStack, type LspControlStack } from './lsp-control-stack';
import { canonicalFileIdentity, type SchemaInputSet } from './schema-inputs';

function schemaInputIdentities(inputs: SchemaInputSet): ReadonlySet<string> {
  return new Set(Array.from(inputs.uris(), canonicalFileIdentity));
}

export interface ProjectArtifactsOptions {
  readonly controlStack: LspControlStack;
  readonly inputs: SchemaInputSet;
  readonly readSnapshot: (uri: string) => DocumentSnapshot | undefined;
  readonly interpretation?: ProjectInterpretation;
  readonly parserOptions?: PslParserOptions;
  readonly onInterpretationError: (uri: string, error: unknown) => void;
}

export class ProjectArtifacts {
  readonly #options: ProjectArtifactsOptions;
  readonly #readSnapshot: ProjectArtifactsOptions['readSnapshot'];
  readonly #interpretation: ProjectInterpretation | undefined;
  readonly #parserOptions: PslParserOptions | undefined;
  readonly #snapshotsWithProjectOptions = new WeakMap<DocumentSnapshot, DocumentSnapshot>();
  #inputs: SchemaInputSet;
  readonly #documents = new Map<string, DocumentSnapshot>();
  #symbolTableResult: SymbolTableResult | undefined;
  #binderResult: BinderResult | undefined;
  #sources: PslSources | undefined;
  #interpretMemo: ReadonlyMap<string, readonly LspDiagnostic[]> | undefined;

  constructor(options: ProjectArtifactsOptions) {
    this.#options = options;
    this.#readSnapshot = options.readSnapshot;
    this.#interpretation = options.interpretation;
    this.#parserOptions = options.parserOptions;
    this.#inputs = options.inputs;
  }

  get sources(): PslSources {
    this.#sources ??= new PslSources(
      Array.from(
        this.#documents.values(),
        (snapshot) => [snapshot.parse().document.syntax, snapshot.sourceFile] as const,
      ),
    );
    return this.#sources;
  }

  document = (uri: string): DocumentSnapshot | undefined => this.#readDocument(uri);

  documents = (): readonly DocumentSnapshot[] => {
    const snapshots: DocumentSnapshot[] = [];
    for (const uri of this.#inputs.uris()) {
      const snapshot = this.#readDocument(uri);
      if (snapshot !== undefined) snapshots.push(snapshot);
    }
    return snapshots;
  };

  diagnostics = (
    uri: string,
    projectSymbolDiagnostics?: readonly PslDiagnostic[],
  ): readonly LspDiagnostic[] => {
    const snapshot = this.#readDocument(uri);
    if (snapshot === undefined) return [];
    const symbolDiagnostics = (projectSymbolDiagnostics ?? this.symbolDiagnostics()).filter(
      (diagnostic) => diagnostic.filename === snapshot.uri,
    );
    const binderDiagnostics = this.#binderDiagnostics().filter(
      (diagnostic) => diagnostic.filename === snapshot.uri,
    );
    return [
      ...mapParseDiagnostics(snapshot.parse().diagnostics),
      ...mapParseDiagnostics(symbolDiagnostics),
      ...mapParseDiagnostics(binderDiagnostics),
      ...this.#interpretDiagnostics(snapshot.uri),
    ];
  };

  symbolTable = (): SymbolTable => this.#readSymbolTable();

  symbolDiagnostics = (): readonly PslDiagnostic[] => this.#readSymbolTableResult().diagnostics;

  binder = (): Binder => this.#readBinderResult().binder;

  #readBinderResult(): BinderResult {
    if (this.#binderResult !== undefined) return this.#binderResult;
    const symbolTable = (this.#symbolTableResult ?? this.#readSymbolTableResult()).symbolTable;
    this.#binderResult = createBinder({
      capabilityMixins: this.#interpretation?.source.capabilityMixins ?? [],
      symbolTable,
      sources: this.sources,
      context: this.#interpretation?.context ?? binderContextFromStack(this.#options.controlStack),
    });
    return this.#binderResult;
  }

  documentChanged = (uri: string): void => this.#drop(uri);

  documentClosed = this.documentChanged;

  updateInputs = (next: SchemaInputSet): void => {
    this.#inputs = next;
    const validIdentities = schemaInputIdentities(next);
    let changed = false;
    for (const identity of this.#documents.keys()) {
      if (!validIdentities.has(identity)) {
        this.#documents.delete(identity);
        changed = true;
      }
    }
    if (changed) {
      this.#refreshSources();
    }
  };

  #refreshSources(): void {
    this.#sources = undefined;
    this.#symbolTableResult = undefined;
    this.#binderResult = undefined;
    this.#interpretMemo = undefined;
  }

  #projectInterpretDiagnostics(): ReadonlyMap<string, readonly LspDiagnostic[]> {
    if (this.#interpretation === undefined) return new Map();
    this.#interpretMemo ??= this.#computeInterpretDistribution(this.#interpretation);
    return this.#interpretMemo;
  }

  #computeInterpretDistribution(
    activeInterpretation: ProjectInterpretation,
  ): ReadonlyMap<string, readonly LspDiagnostic[]> {
    const currentSymbolTable = (this.#symbolTableResult ?? this.#readSymbolTableResult())
      .symbolTable;
    const allDocuments = Array.from(
      this.#documents.values(),
      (snapshot) => snapshot.parse().document,
    );
    const warnings: ContractSourceDiagnostic[] = [];
    const binderResult = this.#readBinderResult();
    const result = activeInterpretation.source.interpret(
      {
        documents: allDocuments,
        sources: this.sources,
        symbolTable: currentSymbolTable,
        binder: binderResult.binder,
      },
      {
        ...activeInterpretation.context,
        reportWarning: (diagnostic) => {
          warnings.push({ ...diagnostic, severity: 'warning' });
        },
      },
    );
    const diagnostics = [...warnings, ...(result.ok ? [] : result.failure.diagnostics)];
    if (diagnostics.length === 0) {
      return new Map();
    }
    const sourceFileByFilename = new Map<string, SourceFile>();
    for (const snapshot of this.#documents.values()) {
      sourceFileByFilename.set(snapshot.uri, snapshot.sourceFile);
    }
    const bySourceId = new Map<string, LspDiagnostic[]>();
    for (const diagnostic of diagnostics) {
      const sourceFile = sourceFileByFilename.get(diagnostic.sourceId);
      if (sourceFile === undefined) continue;
      const mapped = mapInterpreterDiagnostic(diagnostic, sourceFile);
      const group = bySourceId.get(diagnostic.sourceId);
      if (group === undefined) {
        bySourceId.set(diagnostic.sourceId, [mapped]);
      } else {
        group.push(mapped);
      }
    }
    return bySourceId;
  }

  #interpretDiagnostics(uri: string): readonly LspDiagnostic[] {
    try {
      return this.#projectInterpretDiagnostics().get(uri) ?? [];
    } catch (error) {
      if (
        error instanceof ResponseError &&
        (error.code === LSPErrorCodes.RequestCancelled ||
          error.code === LSPErrorCodes.ServerCancelled ||
          error.code === LSPErrorCodes.ContentModified)
      ) {
        throw error;
      }
      this.#options.onInterpretationError(uri, error);
      return [
        {
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
          code: 'PRISMA_INTERPRETATION_FAILED',
          message:
            'Semantic diagnostics are unavailable because of an internal error. A subsequent diagnostic request or edit will retry.',
          severity: ParseDiagnosticSeverity.Error,
        },
      ];
    }
  }

  #drop(uri: string): void {
    if (this.#documents.delete(canonicalFileIdentity(uri))) {
      this.#refreshSources();
    }
  }

  #readDocument(uri: string): DocumentSnapshot | undefined {
    const identity = canonicalFileIdentity(uri);
    const readSnapshot = this.#readSnapshot;
    const stored = readSnapshot(uri);
    if (stored === undefined || !this.#inputs.includes(uri) || !isPrisma8Schema(stored.text)) {
      if (this.#documents.delete(identity)) {
        this.#refreshSources();
      }
      return undefined;
    }
    const snapshot = this.#withProjectOptions(stored);
    if (this.#documents.get(identity) !== snapshot) {
      this.#documents.set(identity, snapshot);
      this.#refreshSources();
    }
    return snapshot;
  }

  #withProjectOptions(stored: DocumentSnapshot): DocumentSnapshot {
    const parserOptions = this.#parserOptions;
    if (parserOptions === undefined) return stored;
    let snapshot = this.#snapshotsWithProjectOptions.get(stored);
    if (snapshot === undefined) {
      snapshot = new DocumentSnapshot(stored.uri, stored.text, parserOptions);
      this.#snapshotsWithProjectOptions.set(stored, snapshot);
    }
    return snapshot;
  }

  #readSymbolTableResult(): SymbolTableResult {
    const currentDocuments = this.documents().map((snapshot) => snapshot.parse().document);
    this.#symbolTableResult ??= buildSymbolTable({
      documents: currentDocuments,
      sources: this.sources,
      defaultNamespaceId: this.#options.controlStack.defaultNamespaceId,
    });
    return this.#symbolTableResult;
  }

  #readSymbolTable(): SymbolTable {
    return this.#readSymbolTableResult().symbolTable;
  }

  #binderDiagnostics(): readonly PslDiagnostic[] {
    return this.#readBinderResult().diagnostics;
  }
}
