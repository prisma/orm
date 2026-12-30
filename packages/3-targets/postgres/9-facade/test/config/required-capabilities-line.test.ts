import { RequiredCapabilitiesList } from '@internal/family-sql/contract-entry';
import { requiredCapabilitiesFix } from '@internal/sql-contract/required-capabilities';
import { describe, expect, it } from 'vitest';
import { configModule } from '../../src/config/module-base';
import { requiredCapabilityLists } from '../../src/contract/required-capability-lists';

describe('the requiredCapabilities line on PostgreSQL', () => {
  it('is the same in a refusal as where it is rendered for init and warnings', () => {
    const rendered = new RequiredCapabilitiesList(configModule, requiredCapabilityLists);
    const symbols = rendered.importRequirements().map((requirement) => requirement.symbol);
    expect(requiredCapabilitiesFix(configModule, requiredCapabilityLists)).toEqual({
      line: `requiredCapabilities: ${rendered.renderTypeScript()}`,
      imports: `import { ${symbols.join(', ')} } from '${configModule}';`,
    });
  });
});
