import { twoFactor } from 'better-auth/plugins';
import { describe, expect, it, vi } from 'vitest';
import { editContractSource } from '../../src/generate/edit-contract-source';
import { useContractFixture } from '../helpers/contract-fixture';
import { compare } from '../helpers/printed-psl';
import { appPsl, contractPath, refusal } from './sources';

vi.mock('../../src/generate/check-edited-source', () => ({
  firstNewDiagnostic: () => ({
    path: 'prisma/contract.prisma',
    message: 'Duplicate declaration of "TwoFactor"',
    line: 85,
  }),
}));

const fixture = useContractFixture();

describe('auth generate when the check of the edited source reports a diagnostic', () => {
  it('refuses the edit and names the diagnostic', async () => {
    const comparison = compare(await fixture().contractOf('sqlite', appPsl), {
      plugins: [twoFactor()],
    });
    expect(() => editContractSource([{ path: contractPath, text: appPsl }], comparison)).toThrow(
      refusal(
        comparison,
        '`auth generate` did not change your contract, because Prisma would not accept the edited prisma/contract.prisma: Duplicate declaration of "TwoFactor" (line 85).',
      ),
    );
  });
});
