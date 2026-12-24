import { resolveTemplateTagEscapes } from '@internal/framework-components/authoring';
import { structuredError } from '@internal/utils/structured-error';

const BACKSLASH =
  /\\(?:[`$\\]|(['"bfnrtv\n\u2028\u2029]|0(?!\d)|x[\da-fA-F]{2}|u[\da-fA-F]{4}|u\{[\da-fA-F]+\}))?/g;

/** The first escape in `raw` that JavaScript reads as another character. The pattern matches a pair such as `\\` whole, so the second half of one never starts an escape. */
function ambiguousEscape(raw: string): string | undefined {
  for (const [match, javascriptEscape] of raw.matchAll(BACKSLASH)) {
    if (javascriptEscape !== undefined) return match;
  }
  return undefined;
}

/**
 * The text of each literal part of a tagged template, with its backslashes as written. Only `` \` ``, `\\` and `\$` are resolved. An escape JavaScript reads as another character, such as `\n`, throws `RUNTIME.TEMPLATE_ESCAPE_AMBIGUOUS`. ADR 247. `template` names the kind of template in the message.
 */
export function templateTexts(template: string, strings: TemplateStringsArray): readonly string[] {
  return strings.raw.map((raw, part) => {
    const ambiguous = ambiguousEscape(raw);
    if (ambiguous !== undefined) {
      const shown = ambiguous.replace(/[\n\u2028\u2029]/, '<line break>');
      throw structuredError(
        'RUNTIME.TEMPLATE_ESCAPE_AMBIGUOUS',
        `A ${template} template contains \`${shown}\`, which could mean the characters as written or the one JavaScript reads them as.`,
        {
          why: `A backslash in the template is sent as written. JavaScript gives \`${shown}\` a meaning of its own, so sending the backslash could silently change what the text means.`,
          fix: `To send the backslash, double it: \`\\${shown}\`. To send the character JavaScript means, type that character in the template or pass it as an interpolated value.`,
          meta: { template, escape: ambiguous, part },
        },
      );
    }
    return resolveTemplateTagEscapes(raw);
  });
}
