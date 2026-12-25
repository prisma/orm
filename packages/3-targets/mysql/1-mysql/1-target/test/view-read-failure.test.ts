import { expect, it } from 'vitest';
import { isUnknownViewState, viewReadFailureReason } from '../src/core/server-errors';

const serverError = (errno: number, message: string) =>
  Object.assign(new Error(message), { errno });

it.each([
  [1356, "View 'd.v' references invalid table(s)", false],
  [1449, "The user specified as a definer ('u'@'%') does not exist", false],
  [1142, "SELECT command denied to user 'u'@'%' for table 'v'", true],
  [1461, "Can't create more than max_prepared_stmt_count statements", true],
])(
  'server error %i says whether Prisma knows what is wrong with the view',
  (errno, message, unknown) => {
    const reason = viewReadFailureReason(serverError(errno, `${message}.`));

    expect(reason).toBe(
      unknown ? `${message}, so Prisma can't tell whether the view works` : message,
    );
    expect(isUnknownViewState(reason)).toBe(unknown);
  },
);
