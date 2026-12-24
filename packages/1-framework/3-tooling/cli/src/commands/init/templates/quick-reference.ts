import type { ServerRequirement } from '../init-contribution';

/**
 * The FR8.2 "Requirements" section of `prisma-8.md`: the minimum server the target package
 * states, and how to check it. Empty when the package states none.
 */
export function requirementsBlock(
  label: string,
  requirement: ServerRequirement | undefined,
  pkgRun: string,
  /** Whether the target package can check the server for `--probe-db`. */
  canProbe: boolean,
): string {
  if (requirement === undefined) {
    return '';
  }
  return [
    '## Requirements',
    '',
    `- **${label} ${requirement.minVersion} or newer.** Older servers are not supported. Run \`${requirement.checkCommand}\` against your server to verify.`,
    ...(canProbe
      ? [
          `- \`${pkgRun} orm init\` doesn't connect to your database unless you pass \`--probe-db\`, which checks the server's version. Commands that work on a database, such as \`db update\` and \`db migrate\`, do connect.`,
        ]
      : []),
  ].join('\n');
}
