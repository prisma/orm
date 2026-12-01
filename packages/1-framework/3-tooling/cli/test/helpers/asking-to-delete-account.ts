import { asNamespaceId } from '@internal/contract/types';
import { dataLossQuestion } from '../../src/control-api/statements/plan-questions';
import type { DbUpdateOptions } from '../../src/control-api/types';

const accountContracts = {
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
          accountContracts,
        ),
      ]);
    }
    return result;
  };
}

/**
 * A `dbUpdate` double that, on an apply, asks whether to delete model `model` of namespace
 * `namespace`, which the destination contract removes, so a `--delete <namespace>` the run was
 * given answers it; then returns `result`.
 */
export function askingToDeleteNamespace<T>(namespace: string, model: string, result: T) {
  const contracts = {
    origin: {
      domain: {
        namespaces: {
          [namespace]: { models: { [model]: { fields: {}, relations: {}, storage: {} } } },
        },
      },
      storage: { namespaces: {} },
    },
    destination: { domain: { namespaces: {} }, storage: { namespaces: {} } },
    statements: [],
    canConvert: false,
    originKnown: true,
    temporaryValues: [],
  };
  return async (options: DbUpdateOptions): Promise<T> => {
    if (options.mode === 'apply') {
      await options.answerQuestions([
        {
          ...dataLossQuestion(
            {
              operationIndex: 0,
              label: `Drop table "${model}"`,
              subject: { kind: 'model', namespaceId: asNamespaceId(namespace), model },
              loss: 'drop',
            },
            contracts,
          ),
          removedNamespace: namespace,
        },
      ]);
    }
    return result;
  };
}

/**
 * A `dbUpdate` double that, on an apply, asks one question whose only answer is a `--delete` of
 * `subject`, so a `--delete <subject>` the run was given answers it; then returns `result`.
 */
export function askingToDelete<T>(subject: string, result: T) {
  return async (options: DbUpdateOptions): Promise<T> => {
    if (options.mode === 'apply') {
      await options.answerQuestions([
        {
          question: `Deleting deletes the data of "${subject}".`,
          subject,
          verbs: ['delete'],
          forms: {},
          validate: (_verb, text) => (text === subject ? undefined : `Write ${subject}.`),
        },
      ]);
    }
    return result;
  };
}
