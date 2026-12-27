/**
 * Options for the Postgres full-text operations, and the checks each one goes through.
 *
 * Every option here reaches the SQL as an inline literal rather than a bound parameter, because
 * Postgres accepts no parameter in these positions. Each is therefore validated before a statement
 * exists; anything unrecognized throws `RUNTIME.ARGUMENT_INVALID`.
 *
 * The headline markers are the only free text among them, and `checkMarker` restricts their
 * characters precisely so that the literal path never carries a quote or a backslash for
 * `escapeLiteral` to have to reason about.
 */
import { LiteralExpr } from '@internal/sql-relational-core/ast';
import { postgresError } from './errors';
import {
  type FullTextSearchLanguage,
  isFullTextSearchLanguage,
  POSTGRES_TEXT_SEARCH_LANGUAGES,
} from './text-search-languages';

export interface FullTextMatchesOptions {
  /**
   * Text-search configuration of the searched column, the `to_tsvector` side. Defaults to
   * `english`. It must match the `@@fullTextIndex` language for the index to be used. It does not
   * configure the query: a parser or the `tsquery` tag takes its own `language`.
   */
  readonly language?: FullTextSearchLanguage;
}

export interface FullTextRankOptions extends FullTextMatchesOptions {
  /** `ts_rank` normalization bitmask, 0 to 63; see the PostgreSQL manual. */
  readonly normalization?: number;
  /** Rank by cover density (`ts_rank_cd`) instead of `ts_rank`. */
  readonly coverDensity?: boolean;
}

export interface FullTextHeadlineOptions extends FullTextMatchesOptions {
  /** Markup placed before each match. */
  readonly startSel?: string;
  /** Markup placed after each match. */
  readonly stopSel?: string;
  /** Longest headline, in words. Postgres defaults to 35. */
  readonly maxWords?: number;
  /**
   * Shortest headline, in words. Postgres defaults to 15. Below `maxWords` unless `highlightAll`
   * is set.
   */
  readonly minWords?: number;
  /** Mark up the whole document rather than extracting fragments. */
  readonly highlightAll?: boolean;
}

/** Refuses `argument` of `method`. `problem` ends the message, `advice` is the next action, and `cause` ends the error's `why`. */
function invalid({
  method,
  argument,
  received,
  problem,
  advice,
  cause,
}: {
  readonly method: string;
  readonly argument: string;
  readonly received: unknown;
  readonly problem: string;
  readonly advice: string;
  readonly cause?: string;
}) {
  return postgresError('RUNTIME.ARGUMENT_INVALID', `${method}: ${problem}`, {
    why: [
      'The option is written into the SQL as an inline literal, not a bound parameter, so it is checked before the statement is built.',
      ...(cause === undefined ? [] : [cause]),
    ].join(' '),
    nextActions: [{ kind: 'user-choice', label: advice }],
    meta: { helper: method, argument, received },
  });
}

export function languageLiteral(method: string, language: string): LiteralExpr {
  if (!isFullTextSearchLanguage(language)) {
    throw invalid({
      method,
      argument: 'language',
      received: language,
      problem: `'${language}' is not a PostgreSQL text-search configuration Prisma recognizes.`,
      advice: `Pass one of: ${POSTGRES_TEXT_SEARCH_LANGUAGES.join(', ')}.`,
    });
  }
  return LiteralExpr.of(language);
}

export function normalizationLiteral(method: string, normalization: number): LiteralExpr {
  if (!Number.isInteger(normalization) || normalization < 0 || normalization > 63) {
    throw invalid({
      method,
      argument: 'normalization',
      received: normalization,
      problem: `normalization must be an integer between 0 and 63, received ${normalization}.`,
      advice:
        'Combine the flags documented for ts_rank, e.g. 32 to divide the rank by itself plus one.',
    });
  }
  return LiteralExpr.of(normalization);
}

function checkWordCount(method: string, argument: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw invalid({
      method,
      argument,
      received: value,
      problem: `${argument} must be a positive integer, received ${value}.`,
      advice: 'Pass a whole number of words, one or more.',
    });
  }
}

/** `ts_headline`'s own defaults for `MinWords` and `MaxWords`. */
const DEFAULT_MIN_WORDS = 15;
const DEFAULT_MAX_WORDS = 35;

/** Non-empty, and none of `"` `,` `=` `\` or whitespace. */
const MARKER = /^[^"=,\\\s]+$/;

function checkMarker(method: string, argument: string, value: string): void {
  if (!MARKER.test(value)) {
    throw invalid({
      method,
      argument,
      received: value,
      problem: `${argument} must be non-empty and free of " , = \\ and whitespace, received ${JSON.stringify(value)}.`,
      advice: 'Use markup such as <mark> or <b>.',
      cause:
        'ts_headline parses its options as a quoted, comma-separated list of Key=Value pairs, and the whole list reaches SQL as one literal, so a marker carrying those characters cannot survive either step.',
    });
  }
}

/**
 * The fourth `ts_headline` argument: one text literal of `Key=Value` pairs. Returns `undefined` when
 * nothing but the language was given, so the common call keeps rendering the three-argument form.
 */
export function headlineOptionsLiteral(
  method: string,
  options: FullTextHeadlineOptions,
): LiteralExpr | undefined {
  const pairs: string[] = [];
  if (options.startSel !== undefined) {
    checkMarker(method, 'startSel', options.startSel);
    pairs.push(`StartSel=${options.startSel}`);
  }
  if (options.stopSel !== undefined) {
    checkMarker(method, 'stopSel', options.stopSel);
    pairs.push(`StopSel=${options.stopSel}`);
  }
  if (options.maxWords !== undefined) {
    checkWordCount(method, 'maxWords', options.maxWords);
    pairs.push(`MaxWords=${options.maxWords}`);
  }
  if (options.minWords !== undefined) {
    checkWordCount(method, 'minWords', options.minWords);
    pairs.push(`MinWords=${options.minWords}`);
  }
  if (options.highlightAll !== undefined) {
    if (typeof options.highlightAll !== 'boolean') {
      throw invalid({
        method,
        argument: 'highlightAll',
        received: options.highlightAll,
        problem: `highlightAll must be a boolean, received ${JSON.stringify(options.highlightAll)}.`,
        advice: 'Pass true to mark up the whole document, or false to extract fragments.',
      });
    }
    pairs.push(`HighlightAll=${options.highlightAll}`);
  }
  const minWords = options.minWords ?? DEFAULT_MIN_WORDS;
  const maxWords = options.maxWords ?? DEFAULT_MAX_WORDS;
  if (options.highlightAll !== true && minWords >= maxWords) {
    const argument = options.minWords === undefined ? 'maxWords' : 'minWords';
    throw invalid({
      method,
      argument,
      received: options[argument],
      problem: `minWords (${minWords}) must be below maxWords (${maxWords}).`,
      advice: 'Lower minWords, or raise maxWords.',
      cause: `Postgres requires MinWords strictly below MaxWords, and defaults them to ${DEFAULT_MIN_WORDS} and ${DEFAULT_MAX_WORDS}.`,
    });
  }
  return pairs.length === 0 ? undefined : LiteralExpr.of(pairs.join(', '));
}
