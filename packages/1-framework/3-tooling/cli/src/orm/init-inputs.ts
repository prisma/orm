import { existsSync, readFileSync } from 'node:fs';
import type { ContractSourceFormat } from '@internal/config/config-types';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { PromptSurface } from '@prisma/cli-engine';
import { basename, extname, join } from 'pathe';
import type { PackageManager } from '../commands/init/detect-package-manager';
import {
  errorInitAuthoringUnsupported,
  errorInitFlagConflict,
  errorInitMissingFlags,
  errorInitPrisma6SchemaFound,
  errorInitPrisma7ConfigCollision,
  errorInitPrisma7ConfigUnreadable,
  errorInitPrisma7ProviderUnsupported,
  errorInitPrisma7SchemaInvalid,
  errorInitPrisma7SourceUnavailable,
  errorInitPrisma7TargetMismatch,
  errorInitStrictProbeWithoutProbe,
  errorInitUserAborted,
  type InstallReason,
  PRISMA7_CHECK,
} from '../commands/init/errors';
import type { InitContribution } from '../commands/init/init-contribution';
import {
  type InitAuthoring,
  rejectSchemaPathNoModeTakes,
  resolveAuthoring,
  resolveTarget,
  resolveTargetName,
  validateSchemaPath,
} from '../commands/init/input-values';
import { prisma6SideBySideSetup } from '../commands/init/prisma6-side-by-side';
import {
  conventionalSchemaPath,
  detectPrisma7Project,
  detectSchema,
  type Prisma7Detection,
  type Prisma7SchemaDetection,
} from '../commands/init/prisma7-detect';
import {
  findPrisma6OnlyTarget,
  findTargetByProvider,
  KNOWN_TARGET_PACKAGES,
  type KnownTarget,
  listedTargetPackage,
  PACKAGE_NAME_PLACEHOLDER,
  type TargetPackage,
} from '../commands/init/target-packages';
import { defaultSchemaPath } from '../commands/init/templates/code-templates';
import type { CheckPrisma7Source, Prisma7QuickReference } from './init-prisma7-check';
import type { RequiredPeers } from './init-required-peers';
import {
  CONFIG_FILE,
  generatedFilesInitReplaces,
  generatedFilesPrisma7PathReplaces,
} from './init-scaffold';
import {
  type PreparedTargetPackage,
  type PrepareTargetPackage,
  TargetPackageInstallFailed,
  TargetPackageRefusedAfterInstall,
  withPackagesAddedAction,
} from './init-target-package';
import type { InitWarning } from './init-warnings';

/** The flag values `init` reads, after the engine has parsed them. */
export interface InitFlagValues {
  readonly target: string | undefined;
  readonly authoring: string | undefined;
  readonly schemaPath: string | undefined;
  readonly writeEnv: boolean;
  readonly probeDb: boolean;
  readonly strictProbe: boolean;
  readonly skipInstall: boolean;
  readonly keepPreviousFacade: boolean;
  readonly fromPrisma7Schema: string | undefined;
}

/**
 * Where the contract comes from: a starter schema init writes, or an existing
 * Prisma 7 schema init points the config at.
 */
export type InitContractSource =
  | {
      readonly kind: 'starter';
      readonly authoring: InitAuthoring;
      readonly schemaPath: string;
    }
  | {
      readonly kind: 'prisma7-schema';
      readonly schemaPath: string;
      readonly provider: string | undefined;
      /** The Prisma 7 config's file name once init is done; `undefined` when the project has none. */
      readonly prisma7Config: string | undefined;
      readonly quickReference: Prisma7QuickReference;
    };

/**
 * The edits to files init did not write, agreed to under the consent token:
 * the Prisma 7 config to rename to `prisma7.config.<extension>`, and the
 * package moves (`@prisma/prisma7` in, `prisma` to 8, `@prisma/client` kept at
 * the Prisma 7 CLI's version). Each half is `null` when it does not apply.
 */
export interface Prisma7SideBySidePlan {
  readonly renameConfig: { readonly from: string; readonly extension: string } | null;
  readonly movePackages: {
    readonly cliVersion: string;
    readonly clientVersion: string | undefined;
  } | null;
}

/** Every decision the scaffold phase operates on. */
export interface ResolvedInitInputs {
  readonly target: TargetPackage;
  readonly contribution: InitContribution;
  /** `psl` on the Prisma 7 path: the schema is PSL, and no starter is written. */
  readonly authoring: InitAuthoring;
  readonly schemaPath: string;
  readonly contractSource: InitContractSource;
  readonly sideBySide: Prisma7SideBySidePlan | null;
  /** What detection and the Prisma 7 check could not do; reported, never fatal. */
  readonly warnings: readonly InitWarning[];
  readonly install: boolean;
  readonly requiredPeers: RequiredPeers;
  /** Whether init added the facade, so its line is init's to write. */
  readonly facadeAdded: boolean;
  /** Whether `package.json` listed `dependencies` before init installed anything; init leaves such an app's module type alone. */
  readonly existingProject: boolean;
  /** Packages installed with the facade, so the install phase skips them. */
  readonly preinstalled: readonly string[];
  readonly writeEnv: boolean;
  readonly probeDb: boolean;
  readonly strictProbe: boolean;
  /** True when this run replaces generated files a previous one wrote. */
  readonly reinit: boolean;
  /**
   * The facade package a previous run installed for the other target, when the
   * user consented to dropping it; `null` when there is nothing to drop or the
   * user kept it.
   */
  readonly removePreviousFacade: string | null;
}

/**
 * The install of the facade failed before anything was written. Carries what the output
 * document reports: on the starter path the authoring and schema path come from the flags, since
 * the questions that settle them come after the install.
 */
export class InitInstallFailedBeforeWriting extends Error {
  constructor(
    readonly failure: TargetPackageInstallFailed['failure'],
    readonly target: TargetPackage,
    readonly authoring: InitAuthoring | 'prisma7',
    readonly schemaPath: string,
  ) {
    super(failure.message);
    this.name = 'InitInstallFailedBeforeWriting';
  }
}

async function prepareTarget(
  prepareTargetPackage: PrepareTargetPackage,
  target: TargetPackage,
  report: { readonly authoring: InitAuthoring | 'prisma7'; readonly schemaPath: string },
  installReason: InstallReason,
): Promise<PreparedTargetPackage> {
  try {
    return await prepareTargetPackage(target);
  } catch (error) {
    if (error instanceof TargetPackageRefusedAfterInstall) {
      throw withPackagesAddedAction(error.cause, error.added, installReason);
    }
    if (error instanceof TargetPackageInstallFailed) {
      throw new InitInstallFailedBeforeWriting(
        error.failure,
        target,
        report.authoring,
        report.schemaPath,
      );
    }
    throw error;
  }
}

function formatFileList(files: readonly string[]): string {
  const last = files.at(-1) ?? '';
  return files.length <= 1 ? last : `${files.slice(0, -1).join(', ')} and ${last}`;
}

/**
 * Names the files at stake rather than the category they belong to: the user
 * knows `contract.prisma`, not "every generated file".
 */
function consentQuestion(replaced: readonly string[]): string {
  const written = replaced.length === 1 ? 'it' : 'them';
  return `Re-initializing replaces ${formatFileList(replaced)} with a fresh scaffold, losing anything you wrote in ${written}.`;
}

/**
 * The engine raises this when a prompt has no default and the session cannot
 * show it. For the two prompts that stand in for a required flag, that is the
 * same condition `init` has always reported as a missing flag.
 */
function isPromptRequired(error: unknown): boolean {
  return error instanceof Error && Reflect.get(error, 'code') === 'CLI.PROMPT_REQUIRED';
}

/**
 * `--confirm` matches a token, so the token has to be something the user can
 * see and type. The working directory's name is it; a directory with no name
 * of its own (the filesystem root) falls back to its path.
 *
 * Trimmed, because the engine compares the typed answer trimmed: an untrimmed
 * token from a directory named `my app ` is one no keystroke sequence matches.
 */
export function consentToken(cwd: string): string {
  const name = basename(cwd).trim();
  return name.length > 0 ? name : cwd.trim();
}

const ANOTHER_PACKAGE = 'another-package';

/**
 * The known facades, and a way to type another package's name, which then resolves as
 * `--target <name>` does.
 */
async function askTarget(prompt: PromptSurface): Promise<TargetPackage> {
  const answer = await prompt.select('What database are you using?', [
    ...KNOWN_TARGET_PACKAGES.map((entry) => ({ value: entry.shortName, label: entry.label })),
    { value: ANOTHER_PACKAGE, label: 'Another package' },
  ]);
  if (answer === ANOTHER_PACKAGE) {
    const packageName = await prompt.text('Which package?', {
      placeholder: PACKAGE_NAME_PLACEHOLDER,
    });
    return resolveTargetName(packageName.trim(), 'prompt');
  }
  const chosen = KNOWN_TARGET_PACKAGES.find((entry) => entry.shortName === answer);
  if (chosen === undefined) {
    throw errorInitUserAborted();
  }
  return listedTargetPackage(chosen);
}

const AUTHORING_CHOICES: readonly {
  readonly value: InitAuthoring;
  readonly label: string;
}[] = [
  { value: 'psl', label: 'Prisma Schema Language (.prisma)' },
  { value: 'typescript', label: 'TypeScript (.ts)' },
];

/** Asks only between the ways the facade offers; one way is taken without asking. */
async function askAuthoring(
  prompt: PromptSurface,
  offered: readonly ContractSourceFormat[],
): Promise<InitAuthoring> {
  const choices = AUTHORING_CHOICES.filter((choice) => offered.includes(choice.value));
  const [only] = choices;
  if (choices.length === 1 && only !== undefined) {
    return only.value;
  }
  return prompt.select<InitAuthoring>('How do you want to write your schema?', choices);
}

/**
 * The schema path the user typed goes through the same validator the flag
 * does, so an answer the engine accepted still has to agree with the authoring
 * style.
 */
async function askSchemaPath(prompt: PromptSurface, authoring: InitAuthoring): Promise<string> {
  const fallback = defaultSchemaPath(authoring);
  const answer = await prompt.text('Where should the schema file go?', {
    placeholder: fallback,
    default: fallback,
  });
  return validateSchemaPath(answer, authoring);
}

interface PreviousFacade {
  readonly target: KnownTarget;
  readonly packageName: string;
}

/**
 * The facade a previous `init` installed for another target, when this
 * run switches targets and one is still declared. Reads every name a previous
 * run could have written, because older versions scaffolded other names.
 */
function previousFacade(cwd: string, target: TargetPackage): PreviousFacade | undefined {
  const manifestPath = join(cwd, 'package.json');
  if (!existsSync(manifestPath)) {
    return undefined;
  }
  const candidates = KNOWN_TARGET_PACKAGES.filter(
    (entry) => entry.packageName !== target.packageName,
  ).flatMap((entry) =>
    [entry.packageName, entry.workspacePackageName].map((packageName) => ({
      target: entry,
      packageName,
    })),
  );
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf-8'));
  } catch {
    return undefined;
  }
  const deps = parsed['dependencies'];
  if (deps === null || typeof deps !== 'object' || Array.isArray(deps)) {
    return undefined;
  }
  const declared = deps;
  return candidates.find((candidate) => Object.hasOwn(declared, candidate.packageName));
}

async function resolveRemovePreviousFacade(ctx: {
  readonly cwd: string;
  readonly target: TargetPackage;
  /** The label the facade's contribution gives itself. */
  readonly label: string;
  readonly reinit: boolean;
  readonly keepPreviousFacade: boolean;
  readonly prompt: PromptSurface;
}): Promise<string | null> {
  if (!ctx.reinit || ctx.keepPreviousFacade) {
    return null;
  }
  const facade = previousFacade(ctx.cwd, ctx.target);
  if (facade === undefined) {
    return null;
  }
  const remove = await ctx.prompt.confirm(
    `Switching from ${facade.target.label} to ${ctx.label} — remove ${facade.packageName} from package.json dependencies?`,
    { default: true },
  );
  return remove ? facade.packageName : null;
}

const PRISMA7_SCHEMA_FLAG = 'from-prisma7-schema';
const PRISMA7_CONFIG_STEM = 'prisma.config.';
const SIDE_BY_SIDE_QUESTION =
  'Prisma 7 is installed as `prisma`. Keep it as @prisma/prisma7 (binary prisma7) and move `prisma` to Prisma 8?';

/**
 * `--from-prisma7-schema` names the contract source; `--schema-path` and
 * `--authoring` describe a starter schema to write. Both at once is a
 * contradiction, refused before anything is read.
 */
function rejectFlagConflict(flags: InitFlagValues): void {
  if (flags.fromPrisma7Schema === undefined) {
    return;
  }
  if (flags.schemaPath !== undefined) {
    throw errorInitFlagConflict({ flags: [PRISMA7_SCHEMA_FLAG, 'schema-path'] });
  }
  if (flags.authoring !== undefined) {
    throw errorInitFlagConflict({ flags: [PRISMA7_SCHEMA_FLAG, 'authoring'] });
  }
}

/**
 * True only for what detection actually saw: a schema with a `datasource`
 * block is called one; otherwise the question is about the config, and the
 * path is only what it declares.
 */
function looksLikePrisma7(detection: Prisma7Detection): boolean {
  const { config, schema } = detection;
  return config.kind === 'prisma7' || config.kind === 'collision' || schema.kind === 'datasource';
}

function prisma7Question(detection: Prisma7Detection): string {
  const { config, schema } = detection;
  if (schema.kind === 'datasource' || config.kind !== 'prisma7') {
    return `${schema.path} is a Prisma 7 schema. Use it as the Prisma 8 contract source?`;
  }
  return `${config.path} is a Prisma 7 config. Use the schema it declares (${schema.path}) as the Prisma 8 contract source?`;
}

/**
 * The Prisma 7 path is entered by the flag or by an explicit yes. The question
 * declares no default on purpose: a session that cannot ask (`--yes`, no
 * terminal) must run init as today rather than have the engine answer for the
 * user, so the engine's "cannot ask" is read as a no. An unlisted package
 * cannot keep the schema, so it is not asked about, and the user is told why.
 */
async function choosePrisma7Path(ctx: {
  readonly flags: InitFlagValues;
  readonly prompt: PromptSurface;
  readonly detection: Prisma7Detection;
  readonly flagTarget: TargetPackage | undefined;
  readonly warn: (warning: InitWarning) => void;
  readonly cliSpecifier: string;
}): Promise<boolean> {
  if (ctx.flags.fromPrisma7Schema !== undefined) {
    return true;
  }
  if (!looksLikePrisma7(ctx.detection)) {
    return false;
  }
  if (ctx.flagTarget !== undefined && ctx.flagTarget.listed === undefined) {
    ctx.warn(
      freshInitWarning(
        `${ctx.flagTarget.packageName} is not in the list of database packages that can keep a Prisma 7 schema`,
        ctx.detection,
        ctx.cliSpecifier,
      ),
    );
    return false;
  }
  const { schema } = ctx.detection;
  if (schema.kind === 'datasource' && !prisma7Target(schema, ctx.flagTarget, ctx.flags.target).ok) {
    return false;
  }
  try {
    return await ctx.prompt.confirm(prisma7Question(ctx.detection));
  } catch (error) {
    if (isPromptRequired(error)) {
      return false;
    }
    throw error;
  }
}

/**
 * The schema's provider names the target through the list; `--target` may only agree with it,
 * or name a listed database when the provider is not a string literal. An unlisted package takes
 * no Prisma 7 schema.
 */
function prisma7Target(
  schema: Extract<Prisma7SchemaDetection, { readonly kind: 'datasource' }>,
  flagTargetPackage: TargetPackage | undefined,
  rawFlagTarget: string | undefined,
): Result<TargetPackage, ReturnType<typeof errorInitPrisma7TargetMismatch>> {
  const flagTarget = flagTargetPackage?.listed;
  if (flagTargetPackage !== undefined && flagTarget === undefined) {
    return notOk(
      errorInitPrisma7SourceUnavailable({
        schemaPath: schema.path,
        packageName: flagTargetPackage.packageName,
        reason: 'unlisted',
      }),
    );
  }
  const providerTarget =
    schema.provider === undefined ? undefined : findTargetByProvider(schema.provider);
  if (schema.provider !== undefined && providerTarget === undefined) {
    return notOk(
      errorInitPrisma7ProviderUnsupported({ schemaPath: schema.path, provider: schema.provider }),
    );
  }
  if (
    schema.provider !== undefined &&
    flagTarget !== undefined &&
    flagTarget.shortName !== providerTarget?.shortName
  ) {
    return notOk(
      errorInitPrisma7TargetMismatch({
        schemaPath: schema.path,
        provider: schema.provider,
        target: rawFlagTarget ?? flagTarget.shortName,
      }),
    );
  }
  const target = flagTarget ?? providerTarget;
  return target === undefined
    ? notOk(errorInitPrisma7ProviderUnsupported({ schemaPath: schema.path, provider: undefined }))
    : ok(listedTargetPackage(target));
}

/**
 * What a fresh init does to a Prisma 7 project, said before its questions: the user answered yes
 * to adopting the schema and is about to be asked something else.
 */
function freshInitWarning(
  cause: string,
  detection: Prisma7Detection,
  cliSpecifier: string,
): InitWarning {
  const { config, schema, cli } = detection;
  const effects = [
    ...(config.kind === 'prisma7' && config.path === CONFIG_FILE
      ? [`asks before replacing the Prisma 7 ${CONFIG_FILE}`]
      : []),
    ...(cli.kind === 'earlier'
      ? [`installs ${cliSpecifier}, which replaces the Prisma 7 CLI`]
      : []),
  ];
  const consequences = effects.length === 0 ? '' : ` It ${effects.join(', and it ')}.`;
  return {
    code: 'CLI.INIT_PRISMA7_SCHEMA_LEFT_ALONE',
    summary: `${cause}, so init sets up a fresh Prisma 8 project instead and leaves ${schema.path} alone.${consequences}`,
  };
}

function sideBySidePlan(detection: Prisma7Detection): Prisma7SideBySidePlan | null {
  const { config, cli } = detection;
  const renameConfig =
    config.kind === 'prisma7' && config.path.startsWith(PRISMA7_CONFIG_STEM)
      ? { from: config.path, extension: extname(config.path).slice(1) }
      : null;
  const movePackages =
    cli.kind === 'earlier' ? { cliVersion: cli.version, clientVersion: cli.clientVersion } : null;
  if (renameConfig === null && movePackages === null) {
    return null;
  }
  return { renameConfig, movePackages };
}

function sideBySideQuestion(plan: Prisma7SideBySidePlan): string {
  const { renameConfig, movePackages } = plan;
  if (movePackages === null && renameConfig !== null) {
    return `${renameConfig.from} is a Prisma 7 config. Rename it to prisma7.config.${renameConfig.extension} so Prisma 8 can write its own?`;
  }
  if (renameConfig === null) {
    return SIDE_BY_SIDE_QUESTION;
  }
  return `${SIDE_BY_SIDE_QUESTION.slice(0, -1)}, and rename ${renameConfig.from} to prisma7.config.${renameConfig.extension}?`;
}

async function requireReinitConsent(ctx: {
  readonly cwd: string;
  readonly prompt: PromptSurface;
  readonly replaced: readonly string[];
}): Promise<boolean> {
  if (ctx.replaced.length === 0) {
    return false;
  }
  const granted = await ctx.prompt.consent(consentQuestion(ctx.replaced), {
    token: consentToken(ctx.cwd),
  });
  if (!granted) {
    throw errorInitUserAborted();
  }
  return true;
}

async function askWriteEnv(flags: InitFlagValues, prompt: PromptSurface): Promise<boolean> {
  return (
    flags.writeEnv ||
    (await prompt.confirm('Also write a .env file from .env.example? (gitignored)', {
      default: false,
    }))
  );
}

/**
 * The Prisma 7 path: every refusal comes before any consent, so a run that is
 * going to refuse never asks the user to type the consent token. That
 * includes the check that the facade can read the schema, which runs
 * as soon as the target is known. A facade without a Prisma 7
 * source makes this a fresh init, unless the flag asked for the schema.
 * `prisma.config.ts` counts as a file to replace only when it is init's own; a
 * Prisma 7 config there is renamed under the side-by-side consent, and one
 * that cannot be told apart is refused rather than overwritten.
 */
async function resolvePrisma7Inputs(ctx: {
  readonly cwd: string;
  readonly flags: InitFlagValues;
  readonly prompt: PromptSurface;
  readonly detection: Prisma7Detection;
  readonly flagTarget: TargetPackage | undefined;
  readonly prepareTargetPackage: PrepareTargetPackage;
  readonly checkPrisma7Source: CheckPrisma7Source;
  readonly warn: (warning: InitWarning) => void;
  readonly cliSpecifier: string;
}): Promise<ResolvedInitInputs> {
  const { cwd, flags, prompt, detection, flagTarget } = ctx;
  const { config, schema } = detection;
  if (config.kind === 'collision') {
    throw errorInitPrisma7ConfigCollision(config);
  }
  // Only prisma.config.* is at stake: init writes that name, and cannot tell
  // an unreadable Prisma 7 config to rename from its own to replace. An
  // unreadable prisma7.config.* is never written to, so it is only a warning.
  if (config.kind === 'unreadable' && config.path.startsWith(PRISMA7_CONFIG_STEM)) {
    throw errorInitPrisma7ConfigUnreadable(config);
  }
  if (schema.kind !== 'datasource') {
    throw errorInitPrisma7SchemaInvalid({ schemaPath: schema.path, reason: schema.kind });
  }
  const targetResult = prisma7Target(schema, flagTarget, flags.target);
  if (!targetResult.ok) {
    throw targetResult.failure;
  }
  const target = targetResult.value;

  const prepared = await prepareTarget(
    ctx.prepareTargetPackage,
    target,
    { authoring: 'prisma7', schemaPath: schema.path },
    PRISMA7_CHECK,
  );
  // Every refusal from here on comes after the install, so each carries the undo instruction.
  try {
    const check = await ctx.checkPrisma7Source({
      packageName: target.packageName,
      contribution: prepared.contribution,
      schemaPath: schema.path,
    });
    if (check.outcome === 'no-source' && flags.fromPrisma7Schema !== undefined) {
      throw errorInitPrisma7SourceUnavailable({
        schemaPath: schema.path,
        packageName: target.packageName,
        reason: 'no-prisma7-source',
      });
    }
    if (check.outcome === 'no-source') {
      ctx.warn(
        freshInitWarning(
          `${target.packageName} cannot read Prisma 7 schemas`,
          detection,
          ctx.cliSpecifier,
        ),
      );
      return await resolveStarterInputs({
        cwd,
        flags,
        prompt,
        target,
        flagAuthoring: undefined,
        prisma7SchemaPath: undefined,
        warnings: detection.warnings,
        prepared,
        prepareTargetPackage: ctx.prepareTargetPackage,
      });
    }
    return await confirmPrisma7Inputs({
      cwd,
      flags,
      prompt,
      detection,
      schema,
      target,
      prepared,
      quickReference: check.quickReference,
    });
  } catch (error) {
    throw prepared.added === undefined
      ? error
      : withPackagesAddedAction(error, prepared.added, PRISMA7_CHECK);
  }
}

function prisma7ConfigAfterInit(
  detection: Prisma7Detection,
  sideBySide: Prisma7SideBySidePlan | null,
): string | undefined {
  const rename = sideBySide?.renameConfig;
  if (rename !== undefined && rename !== null) {
    return `prisma7.config.${rename.extension}`;
  }
  const { config } = detection;
  return config.kind === 'prisma7' || config.kind === 'unreadable' ? config.path : undefined;
}

/** The consents and questions of the Prisma 7 path, once the check has read the schema. */
async function confirmPrisma7Inputs(ctx: {
  readonly cwd: string;
  readonly flags: InitFlagValues;
  readonly prompt: PromptSurface;
  readonly detection: Prisma7Detection;
  readonly schema: Extract<Prisma7SchemaDetection, { readonly kind: 'datasource' }>;
  readonly target: TargetPackage;
  readonly prepared: PreparedTargetPackage;
  readonly quickReference: Prisma7QuickReference;
}): Promise<ResolvedInitInputs> {
  const { cwd, flags, prompt, detection, schema, target, prepared } = ctx;
  const { config } = detection;
  const prisma7ConfigOccupiesConfigFile = config.kind === 'prisma7' && config.path === CONFIG_FILE;
  const replaced = generatedFilesPrisma7PathReplaces().filter(
    (relative) =>
      (relative !== CONFIG_FILE || !prisma7ConfigOccupiesConfigFile) &&
      existsSync(join(cwd, relative)),
  );
  const reinit = await requireReinitConsent({ cwd, prompt, replaced });

  const sideBySide = sideBySidePlan(detection);
  if (sideBySide !== null) {
    const granted = await prompt.consent(sideBySideQuestion(sideBySide), {
      token: consentToken(cwd),
    });
    if (!granted) {
      throw errorInitUserAborted();
    }
  }

  const writeEnv = await askWriteEnv(flags, prompt);
  const removePreviousFacade = await resolveRemovePreviousFacade({
    cwd,
    target,
    label: prepared.contribution.label,
    reinit,
    keepPreviousFacade: flags.keepPreviousFacade,
    prompt,
  });

  return {
    target,
    contribution: prepared.contribution,
    authoring: 'psl',
    schemaPath: schema.path,
    contractSource: {
      kind: 'prisma7-schema',
      schemaPath: schema.path,
      provider: schema.provider,
      prisma7Config: prisma7ConfigAfterInit(detection, sideBySide),
      quickReference: ctx.quickReference,
    },
    sideBySide,
    warnings: [...detection.warnings, ...prepared.warnings],
    install: !flags.skipInstall,
    requiredPeers: prepared.requiredPeers,
    facadeAdded: prepared.facadeAdded,
    existingProject: prepared.existingProject,
    preinstalled: prepared.installed,
    writeEnv,
    probeDb: flags.probeDb,
    strictProbe: flags.strictProbe,
    reinit,
    removePreviousFacade,
  };
}

function missingFlags(
  missing: readonly string[],
  prisma7SchemaPath: string | undefined,
): ReturnType<typeof errorInitMissingFlags> {
  return errorInitMissingFlags({
    missing,
    why: 'This session cannot prompt, so the answers have to arrive as flags.',
    prisma7SchemaPath,
  });
}

/**
 * A fresh init: the facade is installed and its contribution loaded first, since the
 * questions after the target, such as the ways to write the contract, come from it.
 */
async function resolveStarterInputs(ctx: {
  readonly cwd: string;
  readonly flags: InitFlagValues;
  readonly prompt: PromptSurface;
  readonly target: TargetPackage | undefined;
  readonly flagAuthoring: InitAuthoring | undefined;
  readonly prisma7SchemaPath: string | undefined;
  readonly warnings: readonly InitWarning[];
  /** The facade the Prisma 7 path already installed before it found no source. */
  readonly prepared: PreparedTargetPackage | undefined;
  readonly prepareTargetPackage: PrepareTargetPackage;
}): Promise<ResolvedInitInputs> {
  const { flags, prompt, flagAuthoring } = ctx;
  let target: TargetPackage;
  try {
    target = ctx.target ?? (await askTarget(prompt));
  } catch (error) {
    if (!isPromptRequired(error)) {
      throw error;
    }
    throw missingFlags(
      ['target', ...(flagAuthoring === undefined ? ['authoring'] : [])],
      ctx.prisma7SchemaPath,
    );
  }

  if (flags.schemaPath !== undefined) {
    if (flagAuthoring !== undefined) {
      validateSchemaPath(flags.schemaPath, flagAuthoring);
    } else {
      rejectSchemaPathNoModeTakes(flags.schemaPath);
    }
  }

  const installReason: InstallReason = {
    kind: 'init-contribution',
    packageName: target.packageName,
  };
  const reportedAuthoring = flagAuthoring ?? 'psl';
  const prepared =
    ctx.prepared ??
    (await prepareTarget(
      ctx.prepareTargetPackage,
      target,
      {
        authoring: reportedAuthoring,
        schemaPath: flags.schemaPath ?? defaultSchemaPath(reportedAuthoring),
      },
      installReason,
    ));
  // The Prisma 7 path adds the undo instruction itself when it hands its preparation over.
  const added = ctx.prepared === undefined ? prepared.added : undefined;
  try {
    return await confirmStarterInputs({ ...ctx, target, prepared });
  } catch (error) {
    throw added === undefined ? error : withPackagesAddedAction(error, added, installReason);
  }
}

/** The questions of a fresh init, once the facade's contribution is loaded. */
async function confirmStarterInputs(ctx: {
  readonly cwd: string;
  readonly flags: InitFlagValues;
  readonly prompt: PromptSurface;
  readonly target: TargetPackage;
  readonly flagAuthoring: InitAuthoring | undefined;
  readonly prisma7SchemaPath: string | undefined;
  readonly warnings: readonly InitWarning[];
  readonly prepared: PreparedTargetPackage;
}): Promise<ResolvedInitInputs> {
  const { cwd, flags, prompt, flagAuthoring, target, prepared } = ctx;
  const { contribution } = prepared;

  let authoring: InitAuthoring;
  if (flagAuthoring !== undefined) {
    if (!contribution.authoringModes.includes(flagAuthoring)) {
      throw errorInitAuthoringUnsupported({
        packageName: target.packageName,
        authoring: flagAuthoring,
        offered: contribution.authoringModes,
      });
    }
    authoring = flagAuthoring;
  } else {
    try {
      authoring = await askAuthoring(prompt, contribution.authoringModes);
    } catch (error) {
      if (!isPromptRequired(error)) {
        throw error;
      }
      throw missingFlags(['authoring'], ctx.prisma7SchemaPath);
    }
  }

  const schemaPath =
    flags.schemaPath !== undefined
      ? validateSchemaPath(flags.schemaPath, authoring)
      : await askSchemaPath(prompt, authoring);

  const replaced = generatedFilesInitReplaces(schemaPath).filter((relative) =>
    existsSync(join(cwd, relative)),
  );
  const reinit = await requireReinitConsent({ cwd, prompt, replaced });

  const writeEnv = await askWriteEnv(flags, prompt);

  const removePreviousFacade = await resolveRemovePreviousFacade({
    cwd,
    target,
    label: prepared.contribution.label,
    reinit,
    keepPreviousFacade: flags.keepPreviousFacade,
    prompt,
  });

  return {
    target,
    contribution,
    authoring,
    schemaPath,
    contractSource: { kind: 'starter', authoring, schemaPath },
    sideBySide: null,
    warnings: [...ctx.warnings, ...prepared.warnings],
    install: !flags.skipInstall,
    requiredPeers: prepared.requiredPeers,
    facadeAdded: prepared.facadeAdded,
    existingProject: prepared.existingProject,
    preinstalled: prepared.installed,
    writeEnv,
    probeDb: flags.probeDb,
    strictProbe: flags.strictProbe,
    reinit,
    removePreviousFacade,
  };
}

interface Prisma6Schema {
  readonly schema: Extract<Prisma7SchemaDetection, { readonly kind: 'datasource' }>;
  readonly target: KnownTarget;
}

function prisma6Schema(schema: Prisma7SchemaDetection): Prisma6Schema | undefined {
  if (schema.kind !== 'datasource') return undefined;
  const target = findPrisma6OnlyTarget(schema.provider);
  return target === undefined ? undefined : { schema, target };
}

/**
 * The stop for a Prisma 6 project, carrying the side-by-side setup. The provider names the target;
 * the project's own `prisma.config.*`, when it evaluates to an earlier version's config, is renamed
 * for the Prisma 6 CLI instead of a new one written.
 */
function prisma6SchemaFound(
  detection: Prisma7Detection,
  { schema, target }: Prisma6Schema,
  packageManager: PackageManager,
  requiredPeers: RequiredPeers,
  cliSpecifier: string,
) {
  const { config, cli } = detection;
  const ownConfigPath =
    (config.kind === 'prisma7' || config.kind === 'unreadable') &&
    config.path.startsWith(PRISMA7_CONFIG_STEM)
      ? config.path
      : undefined;
  return errorInitPrisma6SchemaFound({
    schemaPath: schema.path,
    database: target.label,
    cliSpecifier,
    setup: prisma6SideBySideSetup({
      schemaPath: schema.path,
      urlEnv: schema.urlEnv,
      packageManager,
      cliVersion: cli.kind === 'earlier' ? cli.version : undefined,
      cliSpecifier,
      ownConfigPath,
      requiredPeers,
      peerPackages: target.peerPackages,
      targetConfigEntrypoint: `${target.packageName}/config`,
    }),
  });
}

/** Said to a starter run in a Prisma 6 project, which it leaves alone but crowds. */
function starterBesidePrisma6Warnings(cwd: string, cliSpecifier: string): readonly InitWarning[] {
  const found = prisma6Schema(detectSchema(cwd, conventionalSchemaPath(cwd).path));
  if (found === undefined) return [];
  return [
    {
      code: 'CLI.INIT_PRISMA6_CLI_BROKEN',
      summary: `${found.schema.path} is a Prisma 6 ${found.target.label} schema, which this run leaves alone, but this run breaks the Prisma 6 CLI: it writes prisma.config.ts, which the Prisma 6 CLI reads too, so every Prisma 6 command fails until Prisma 6 gets its own config file, and its install step replaces the Prisma 6 CLI with ${cliSpecifier}. Run \`prisma orm init\` without --target and --authoring to see how to keep Prisma 6 working and read this schema instead.`,
    },
  ];
}

/**
 * Resolves every input from the flags and, where a flag is absent, from the
 * engine's prompt surface.
 *
 * Order matters three times. Every flag value is validated before anything is
 * asked, so a typo costs a typo rather than a typed consent token. The target
 * package is installed and its contribution loaded as soon as the target is
 * known, because the questions after it come from that package; nothing is
 * asked between naming the target and installing it. And consent comes as
 * soon as the schema path is known, because that is the point at which the
 * question can name the files it is about — and before any question whose
 * answer only matters if the run proceeds.
 */
export async function resolveInitInputs(ctx: {
  readonly cwd: string;
  readonly flags: InitFlagValues;
  readonly prompt: PromptSurface;
  readonly prepareTargetPackage: PrepareTargetPackage;
  readonly checkPrisma7Source: CheckPrisma7Source;
  /** Reports a warning at once, for what the user should know before the next question. */
  readonly warn: (warning: InitWarning) => void;
  /** The manager the printed Prisma 6 setup names in its commands. */
  readonly packageManager: PackageManager;
  /** The required peers of a facade, for the printed Prisma 6 setup. */
  readonly requiredPeersFor: (packageName: string) => Promise<RequiredPeers>;
  /** The `prisma` init installs: the running CLI's version, such as `prisma@8.0.0`. */
  readonly cliSpecifier: string;
}): Promise<ResolvedInitInputs> {
  const { cwd, flags, prompt } = ctx;

  if (flags.strictProbe && !flags.probeDb) {
    throw errorInitStrictProbeWithoutProbe();
  }
  rejectFlagConflict(flags);

  const flagTarget = resolveTarget(flags.target);
  const flagAuthoring = resolveAuthoring(flags.authoring);

  // Detection evaluates the user's config, so it runs only when its answer can
  // matter: the flag names a schema, or no starter flag has settled the source.
  const mayAdoptPrisma7 =
    flags.fromPrisma7Schema !== undefined ||
    (flagAuthoring === undefined && flags.schemaPath === undefined);
  let prisma7SchemaPath: string | undefined;
  if (mayAdoptPrisma7) {
    const detection = await detectPrisma7Project({ cwd, schemaPath: flags.fromPrisma7Schema });
    const prisma6 = prisma6Schema(detection.schema);
    if (prisma6 !== undefined) {
      const requiredPeers = await ctx.requiredPeersFor(prisma6.target.packageName);
      for (const unread of requiredPeers.unread) {
        ctx.warn({
          code: 'CLI.INIT_REQUIRED_PEERS_UNREAD',
          summary: `init could not read the peer dependencies of ${unread} from the registry, so the install command below leaves out the packages it needs as required peers. After installing ${unread}, add each package its package.json lists under peerDependencies, at the range listed there.`,
        });
      }
      for (const warning of requiredPeers.warnings) ctx.warn(warning);
      throw prisma6SchemaFound(
        detection,
        prisma6,
        ctx.packageManager,
        requiredPeers,
        ctx.cliSpecifier,
      );
    }
    if (
      await choosePrisma7Path({
        flags,
        prompt,
        detection,
        flagTarget,
        warn: ctx.warn,
        cliSpecifier: ctx.cliSpecifier,
      })
    ) {
      return resolvePrisma7Inputs({
        cwd,
        flags,
        prompt,
        detection,
        flagTarget,
        prepareTargetPackage: ctx.prepareTargetPackage,
        checkPrisma7Source: ctx.checkPrisma7Source,
        warn: ctx.warn,
        cliSpecifier: ctx.cliSpecifier,
      });
    }
    prisma7SchemaPath = looksLikePrisma7(detection) ? detection.schema.path : undefined;
  }

  return resolveStarterInputs({
    cwd,
    flags,
    prompt,
    target: flagTarget,
    flagAuthoring,
    prisma7SchemaPath,
    warnings: mayAdoptPrisma7 ? [] : starterBesidePrisma6Warnings(cwd, ctx.cliSpecifier),
    prepared: undefined,
    prepareTargetPackage: ctx.prepareTargetPackage,
  });
}
