import {
  type CapabilityListModuleExports,
  exportOf,
  RequiredCapabilitiesList,
} from '@internal/family-sql/contract-entry';
import {
  type ImportRequirement,
  jsonToTsSource,
  TsExpression,
  tsObjectSource,
} from '@internal/ts-render';
import { InvariantError } from '@internal/utils/invariant-error';
import { newProjectCapabilityLists } from '../contract/default-required-capability-lists';
import { configModule } from './module-base';

/** A call of `callee` with arguments that are already source, on one line when it fits and one argument per line when it does not. */
function callSource(callee: string, args: readonly string[]): string {
  const singleLine = `${callee}(${args.join(', ')})`;
  if (singleLine.length <= 80 && !singleLine.includes('\n')) return singleLine;
  return `${callee}(\n${args.map((arg) => `  ${arg}`).join(',\n')},\n)`;
}

/** A Prisma 7 schema's entry: `prisma7Schema` with the path and the capabilities it requires, by default those `init` writes into a new project. */
export class Prisma7SchemaContractEntry extends TsExpression {
  readonly #required: RequiredCapabilitiesList;

  constructor(
    private readonly path: string,
    capabilityLists: readonly string[] = newProjectCapabilityLists,
  ) {
    super();
    this.#required = new RequiredCapabilitiesList(configModule, capabilityLists);
  }

  renderTypeScript(): string {
    return callSource('prisma7Schema', [
      jsonToTsSource(this.path),
      tsObjectSource([['requiredCapabilities', this.#required.renderTypeScript()]]),
    ]);
  }

  importRequirements(): readonly ImportRequirement[] {
    return [
      { moduleSpecifier: configModule, symbol: 'prisma7Schema' },
      ...this.#required.importRequirements(),
    ];
  }

  contractValue(exports: CapabilityListModuleExports): unknown {
    const prisma7Schema = exportOf(exports, 'prisma7Schema', configModule);
    if (typeof prisma7Schema !== 'function') {
      throw new InvariantError(`${configModule} exports a prisma7Schema that is not a function.`);
    }
    return prisma7Schema(this.path, { requiredCapabilities: this.#required.valueIn(exports) });
  }
}

/** A contract's entry: its path, since the contract lists its required capabilities in its own source, `defineContract` or the Prisma schema's `capabilities` block. */
export class ContractPathEntry extends TsExpression {
  constructor(private readonly path: string) {
    super();
  }

  renderTypeScript(): string {
    return jsonToTsSource(this.path);
  }

  importRequirements(): readonly ImportRequirement[] {
    return [];
  }

  contractValue(): unknown {
    return this.path;
  }
}
