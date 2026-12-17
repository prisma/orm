import { type ImportRequirement, jsonToTsSource, TsExpression } from '@internal/ts-render';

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
