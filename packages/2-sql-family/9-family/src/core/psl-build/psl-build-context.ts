import type { DataTypeSupport } from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import type { GeneratorFunctionRegistry } from '@internal/framework-components/components';
import type { AssembledAuthoringContributions } from '@internal/framework-components/control';

/**
 * The parts of the composed stack a target builds a PSL document with. The PSL contract source reads the document with the same parts, so the target writes a column type as a type constructor the stack contributes, a literal default through the data type of the column's codec, and a generated value as a default function or generator function the stack contributes, and all of them read back.
 */
export interface SqlPslBuildContext {
  readonly authoringContributions: Pick<AssembledAuthoringContributions, 'type'>;
  readonly codecLookup: CodecLookupWithDescriptors;
  readonly dataTypes: DataTypeSupport;
  /** The generator functions of the stack, which write each generator as `@onCreate(fn(...))` or `@onUpdate(fn(...))`. */
  readonly generatorFunctions: GeneratorFunctionRegistry;
  /** For each generator id the stack registers, the id of the component that registers it, when that component has one. */
  readonly componentIdsByGenerator: ReadonlyMap<string, string | undefined>;
}
