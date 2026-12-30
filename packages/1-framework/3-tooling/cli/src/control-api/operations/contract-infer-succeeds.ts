import {
  type ControlFamilyInstance,
  hasPslContractInfer,
} from '@internal/framework-components/control';
import { isStructuredError } from '@internal/utils/structured-error';

/**
 * Whether `contract infer` can write a contract from the database `schemaIR` was read from. A family can have the capability while its target, or something in this database, does not allow it, so this tries it. An inference that is not possible raises a structured error, such as `CONTRACT.INFER_UNSUPPORTED`; any other error is a bug and passes on.
 */
export async function contractInferSucceeds<TFamilyId extends string>(
  familyInstance: ControlFamilyInstance<TFamilyId, unknown>,
  schemaIR: unknown,
): Promise<boolean> {
  if (!hasPslContractInfer(familyInstance)) return false;
  try {
    await familyInstance.inferPslContract(schemaIR);
    return true;
  } catch (error) {
    if (!isStructuredError(error)) throw error;
    return false;
  }
}
