import {
  type ControlFamilyInstance,
  hasPslContractInfer,
} from '@internal/framework-components/control';

/**
 * Whether `contract infer` can write a contract from the database `schemaIR` was read from. A family can have the capability while its target, or something in this database, does not allow it, so this tries it. It runs to word the advice of another failure, which an error here must not replace.
 */
export async function contractInferSucceeds<TFamilyId extends string>(
  familyInstance: ControlFamilyInstance<TFamilyId, unknown>,
  schemaIR: unknown,
): Promise<boolean> {
  if (!hasPslContractInfer(familyInstance)) return false;
  try {
    await familyInstance.inferPslContract(schemaIR);
    return true;
  } catch {
    return false;
  }
}
