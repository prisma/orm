import { isInvariantError } from '@internal/utils/invariant-error';
import type {
  ArgsSpec,
  CommandDefinition,
  FlagSpec,
  Handler,
  HelpSpec,
  NeedsSpec,
  OutputDeclarations,
  PositionalSpec,
  SpawnDeclarations,
  StatementSpec,
} from '@prisma/cli-engine';
import { defineCommand } from '@prisma/cli-engine';
import { notOk } from '@prisma/cli-engine/protocol';
import { normalizeError } from './normalize-error';

/**
 * `defineCommand` with the ORM's error boundary already attached. Every ORM command is defined
 * through this rather than through `defineCommand` directly.
 *
 * Without it, an error a handler throws reaches the engine, whose duck test accepts
 * prisma/prisma's `CliStructuredError` — both classes carry that name — and then settles it
 * through fields the engine's own class has and this one does not. The envelope that results is
 * off-protocol. Catching here means every handler settles through the single conversion instead.
 *
 * An `InvariantError` is the one thing this boundary does not convert. Its own contract says never
 * to catch it outside the outermost boundary: it means an invariant broke, which is a bug in
 * Prisma ORM rather than something the user did. Re-throwing lets the engine settle it as a bug
 * at exit 1, where converting it would report the same number as a bad connection string.
 *
 * The reason of a cancelled run is not converted either, so the engine settles the run as cancelled.
 */

export function defineOrmCommand<
  TFlags extends Record<string, FlagSpec<unknown>> = Record<never, FlagSpec<unknown>>,
  TPositionals extends Record<string, PositionalSpec<unknown>> = Record<
    never,
    PositionalSpec<unknown>
  >,
  TConfig = undefined,
  TCode extends number = never,
  TInstallsPackages extends boolean = false,
>(
  def: {
    readonly help: HelpSpec;
    readonly args?: ArgsSpec<TFlags, TPositionals>;
    readonly needs?: NeedsSpec<TConfig>;
    readonly exitCodes?: Readonly<Record<TCode, string>>;
    readonly installsPackages?: TInstallsPackages;
    /** The statement verbs the command may ask with; see the engine README § Statement prompts. */
    readonly statements?: Readonly<Record<string, StatementSpec>>;
    /** The result schema `@prisma/orm-toolchain` publishes for the command; see `src/orm/output/`. */
    readonly outputSchema: string;
    readonly handler: Handler<TFlags, TPositionals, TConfig, TCode, false, TInstallsPackages>;
  } & SpawnDeclarations &
    Pick<OutputDeclarations, 'printsDocument'>,
): CommandDefinition<TFlags, TPositionals, TConfig, TCode, false, TInstallsPackages> {
  return defineCommand<TFlags, TPositionals, TConfig, TCode, false, TInstallsPackages>({
    ...def,
    handler: async (args, ctx) => {
      try {
        return await def.handler(args, ctx);
      } catch (error) {
        if (isInvariantError(error) || (ctx.signal.aborted && error === ctx.signal.reason)) {
          throw error;
        }
        return notOk(normalizeError(error));
      }
    },
  });
}
