import { type ArkErrors, type Type, type } from 'arktype';

class OtherCopyArkError {
  readonly message: string;
  readonly path: readonly PropertyKey[];

  constructor(message: string, path: readonly PropertyKey[]) {
    this.message = message;
    this.path = path;
  }
}

class OtherCopyArkErrors extends Array<OtherCopyArkError> {
  get summary(): string {
    return this.map((error) => error.message).join('\n');
  }

  get issues(): this {
    return this;
  }
}

function otherCopyErrorsOf(errors: ArkErrors): OtherCopyArkErrors {
  const copy = new OtherCopyArkErrors();
  for (const error of errors) copy.push(new OtherCopyArkError(error.message, [...error.path]));
  return copy;
}

/**
 * A validator as a package built on another copy of arktype hands it over. Everything it answers comes from that copy: calling it returns that copy's errors, `~standard.validate` returns them as arktype's does, and `allows` answers from its own traversal. None of its errors is an instance of this copy's `type.errors`. It wraps a validator built with this copy, so a test can give any schema, such as one with a morph, the errors of another copy without building it twice; tests that need a real second copy import `arktype-second-copy`.
 */
export function fromAnotherArktypeCopy<T extends Type<unknown>>(validator: T): T {
  const call = (data: unknown): unknown => {
    const result = validator(data);
    return result instanceof type.errors ? otherCopyErrorsOf(result) : result;
  };
  const standard = {
    vendor: 'arktype',
    version: 1,
    validate: (data: unknown) => {
      const result = call(data);
      return result instanceof OtherCopyArkErrors ? result : { value: result };
    },
  };
  return new Proxy(validator, {
    apply: (_target, _thisArg, [data]: unknown[]) => call(data),
    get: (target, key) => (key === '~standard' ? standard : Reflect.get(target, key, target)),
  });
}
