import { RequiredCapabilitiesList } from '@internal/family-sql/contract-entry-nodes';
import { requiredCapabilitiesFix } from '@internal/sql-contract/required-capabilities';
import { describe, expect, it } from 'vitest';
import { configModule } from '../../src/config/module-base';
import { defaultRequiredCapabilityLists } from '../../src/contract/default-required-capability-lists';

describe('the requiredCapabilities line on PostgreSQL', () => {
  it('is the same in a refusal as where it is rendered for init and warnings', () => {
    const rendered = new RequiredCapabilitiesList(configModule, defaultRequiredCapabilityLists);
    const symbols = rendered.importRequirements().map((requirement) => requirement.symbol);
    expect(requiredCapabilitiesFix(configModule, defaultRequiredCapabilityLists)).toEqual({
      line: `requiredCapabilities: ${rendered.renderTypeScript()}`,
      imports: `import { ${symbols.join(', ')} } from '${configModule}';`,
    });
  });
});
