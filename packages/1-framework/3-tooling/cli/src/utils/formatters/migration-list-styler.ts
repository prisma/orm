import { bold, cyan, cyanBright, dim, green, yellow } from 'colorette';
import { IDENTITY_MIGRATION_LIST_STYLER, type MigrationListStyler } from './migration-list-render';
import { toned } from './tone-markup';

export type MigrationListStylerWithLabels = MigrationListStyler & {
  labels(names: readonly string[]): string;
};

function hasLabelsFormatter(styler: MigrationListStyler): styler is MigrationListStylerWithLabels {
  return 'labels' in styler && typeof styler.labels === 'function';
}

function styleLabelName(name: string): string {
  return name === CONTRACT_LABEL_NAME ? bold(green(name)) : green(name);
}

function plainLabels(names: readonly string[]): string {
  return names.map((name) => `@${name}`).join(' ');
}

export function formatContractNodeOverlays(
  styler: MigrationListStyler,
  labels: readonly string[],
  refs: readonly string[],
): string {
  const parts: string[] = [];
  if (labels.length > 0) {
    parts.push(hasLabelsFormatter(styler) ? styler.labels(labels) : plainLabels(labels));
  }
  if (refs.length > 0) {
    parts.push(styler.refs(refs));
  }
  return parts.join(' ');
}

/**
 * The current contract overlay label. Unlike user refs, this names the user's
 * declared desired state — the implicit base/target for `plan` / `migrate` —
 * not a stored label. It is emphasized (bold) so it stands out from plain refs
 * (including the live-database `db` label, which is just another ref).
 */
export const CONTRACT_LABEL_NAME = 'contract';

function styleRefName(name: string): string {
  return green(name);
}

/**
 * Build a {@link MigrationListStyler} that decorates `migration list`
 * tokens with ANSI SGR codes. When `useColor` is `false` (non-TTY,
 * `--no-color`, `NO_COLOR=1`, piped output) the function returns the
 * shared identity styler so callers get plain text with zero ANSI
 * bytes — pipe-friendly by construction.
 *
 * Palette:
 *
 * - `dirName`: bold
 * - `sourceHash`: dim cyan
 * - `destHash`: bright cyan
 * - `kind` (`*` / `↩` / `⟲`): bright — the signal; lanes and arrows dim
 * - `glyph` (`→` / `⟲` / `∅`): dim
 * - `lane` (graph gutter lines `│` and fan/join connectors `├─┐` / `├─┘`): dim
 * - `invariants` (`{...}`): yellow
 * - `labels` (`@contract @db`): green; the `contract` desired-state label is
 *   green-bold (`db` is plain green); the `@` sigil is applied to each name
 * - `refs` (`(...)`): green (the active ref is bolded separately by the tree styler)
 * - `spaceHeading` (`<spaceId>:`): bold
 * - `summary`: dim
 * - `emptyState`: dim
 */
export function createAnsiMigrationListStyler(opts: {
  readonly useColor: boolean;
}): MigrationListStylerWithLabels {
  if (!opts.useColor) {
    return {
      ...IDENTITY_MIGRATION_LIST_STYLER,
      labels: plainLabels,
    };
  }
  return {
    // Kind glyphs stay bright in both flat and graph views; lanes carry the dim gutter.
    kind: (text) => text,
    dirName: (text) => bold(text),
    sourceHash: (text) => dim(cyan(text)),
    destHash: (text) => cyanBright(text),
    glyph: (text) => dim(text),
    lane: (text) => dim(text),
    invariants: (ids) => yellow(`{${ids.join(', ')}}`),
    labels: (names) => {
      const sigil = green('@');
      return names.map((name) => sigil + styleLabelName(name)).join(' ');
    },
    refs: (names) => {
      const open = green('(');
      const close = green(')');
      const separator = green(', ');
      return open + names.map(styleRefName).join(separator) + close;
    },
    spaceHeading: (text) => bold(text),
    summary: (text) => dim(text),
    emptyState: (text) => dim(text),
  };
}

/**
 * The same vocabulary, said as meaning rather than as colour: each token is
 * marked with the tone it carries and the CLI engine chooses the bytes.
 *
 * Two distinctions the ANSI styler draws by shade do not survive, because a
 * span carries exactly one tone: the source and destination hashes are both
 * `identifier` (the ANSI styler dims the source and brightens the
 * destination), and the `contract` label is `emphasis` rather than bold
 * green, which is what tells it apart from a plain label such as `db`.
 */
export function createToneMigrationListStyler(): MigrationListStylerWithLabels {
  return {
    kind: (text) => text,
    dirName: (text) => toned('emphasis', text),
    sourceHash: (text) => toned('identifier', text),
    destHash: (text) => toned('identifier', text),
    glyph: (text) => toned('structure', text),
    lane: (text) => toned('structure', text),
    invariants: (ids) => toned('warn', `{${ids.join(', ')}}`),
    labels: (names) =>
      names
        .map(
          (name) =>
            toned('ref', '@') +
            (name === CONTRACT_LABEL_NAME ? toned('emphasis', name) : toned('ref', name)),
        )
        .join(' '),
    refs: (names) => toned('ref', `(${names.join(', ')})`),
    spaceHeading: (text) => toned('heading', text),
    summary: (text) => toned('muted', text),
    emptyState: (text) => toned('muted', text),
  };
}
