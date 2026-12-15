// @vitest-environment jsdom

import { UNBOUND_NAMESPACE_ID } from '@prisma/orm-framework/contract/types';
import { PostgresContractSerializer } from '@prisma/orm-postgres/target/runtime';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Contract } from '../prisma/contract.d';
import contractJson from '../prisma/contract.json' with { type: 'json' };
import { ContractView } from './ContractView';

const emittedContract = new PostgresContractSerializer().deserializeContract<Contract>(
  contractJson,
);

function buildContract(overrides?: Partial<Contract>): Contract {
  return { ...emittedContract, ...overrides };
}

describe('ContractView', () => {
  it('renders expected section headings and badges', () => {
    const contract = buildContract();
    render(<ContractView contract={contract} />);

    expect(screen.getByText('Target: postgres')).toBeDefined();
    expect(screen.getByText('Models')).toBeDefined();
    expect(screen.getByText('Tables')).toBeDefined();
    expect(screen.getByText('Capabilities')).toBeDefined();
    expect(screen.getByText('Extensions')).toBeDefined();
    expect(screen.getByText('pgvector')).toBeDefined();
  });

  it('renders each capability key the contract requires as a badge', () => {
    const contract = buildContract();
    const { container } = render(<ContractView contract={contract} />);

    const section = within(container).getByText('Capabilities').parentElement;
    const badges = [...(section?.querySelectorAll('.cap-badge') ?? [])];
    expect(badges.map((badge) => badge.textContent)).toEqual([...contract.requiredCapabilities]);
    expect(contract.requiredCapabilities).toContain('db.returning');
  });

  it('renders untrusted values as text content (no XSS)', () => {
    const untrusted = '<img src=x onerror=alert(1) />';
    const contract = buildContract({
      domain: {
        namespaces: {
          [UNBOUND_NAMESPACE_ID]: {
            models: {
              [untrusted]: {
                storage: {
                  table: 'users',
                  fields: {
                    [untrusted]: { column: untrusted },
                  },
                },
                fields: {
                  [untrusted]: { codecId: 'pg/text@1', nullable: false },
                },
                relations: {},
              },
            },
          },
        },
      },
    } as unknown as Partial<Contract>);

    const { container } = render(<ContractView contract={contract} />);

    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(untrusted)).toBeDefined();
  });
});
