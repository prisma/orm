import {
  type ImportRequirement,
  jsonToTsSource,
  TsExpression,
  tsObjectSource,
} from '@internal/ts-render';
import {
  type CapabilityListModuleExports,
  RequiredCapabilitiesList,
} from './required-capabilities-list';

/** A TypeScript contract's entry: its path, since the contract lists its required capabilities in `defineContract`. */
export class TypeScriptContractEntry extends TsExpression {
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

/** A Prisma schema's entry: its path and the capabilities it requires, the lists `module` exports under `lists`. */
export class PrismaSchemaContractEntry extends TsExpression {
  readonly #required: RequiredCapabilitiesList;

  constructor(
    private readonly path: string,
    module: string,
    lists: readonly string[],
  ) {
    super();
    this.#required = new RequiredCapabilitiesList(module, lists);
  }

  renderTypeScript(): string {
    return tsObjectSource([
      ['path', jsonToTsSource(this.path)],
      ['requiredCapabilities', this.#required.renderTypeScript()],
    ]);
  }

  importRequirements(): readonly ImportRequirement[] {
    return this.#required.importRequirements();
  }

  contractValue(exports: CapabilityListModuleExports): unknown {
    return { path: this.path, requiredCapabilities: this.#required.valueIn(exports) };
  }
}
