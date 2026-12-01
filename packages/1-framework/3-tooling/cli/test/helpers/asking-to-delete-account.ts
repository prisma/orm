import { asNamespaceId } from '@internal/contract/types';
import { dataLossQuestion } from '../../src/control-api/statements/plan-questions';
import type { DbUpdateOptions } from '../../src/control-api/types';

const contracts = {
  origin: {
    domain: {
      namespaces: {
        app: { models: { Account: { fields: {}, relations: {}, storage: {} } } },
      },
    },
    storage: { namespaces: {} },
  },
  destination: { domain: { namespaces: { app: { models: {} } } }, storage: { namespaces: {} } },
  statements: [],
  canConvert: false,
  originKnown: true,
  temporaryValues: [],
};

/**
 * A `dbUpdate` double that, on an apply, asks whether to delete model `Account`, as a plan that
 * drops its table does, so a `--delete Account` the run was given answers it; then returns `result`.
 */
export function askingToDeleteAccount<T>(result: T) {
  return async (options: DbUpdateOptions): Promise<T> => {
    if (options.mode === 'apply') {
      await options.answerQuestions([
        dataLossQuestion(
          {
            operationIndex: 0,
            label: 'Drop table "Account"',
            subject: { kind: 'model', namespaceId: asNamespaceId('app'), model: 'Account' },
            loss: 'drop',
          },
          contracts,
        ),
      ]);
    }
    return result;
  };
}
