import { HEAD_REF_NAME } from '@internal/migration-tools/ref-files';
import { ActionableCliError } from '../../utils/cli-errors';
import { chooseAction } from '../../utils/next-actions';

const WHAT_A_REF_DECLARES = {
  policies: 'declare policies',
  invariants: 'require invariants',
} as const;

/** `head` is the ref the CLI keeps at the newest contract, so no `migration ref` command edits what it declares. */
export function errorHeadRefNotEditable(
  field: keyof typeof WHAT_A_REF_DECLARES,
): ActionableCliError {
  const fix = 'Name a ref your team keeps for a database, such as staging or production.';
  return new ActionableCliError(
    'CLI.INVALID_ARGUMENTS',
    `The head ref cannot ${WHAT_A_REF_DECLARES[field]}`,
    {
      why: `head is the ref the CLI keeps at the newest contract; a team does not declare ${field} for it.`,
      fix,
      nextActions: [chooseAction(fix)],
      meta: { ref: { name: HEAD_REF_NAME } },
    },
  );
}
