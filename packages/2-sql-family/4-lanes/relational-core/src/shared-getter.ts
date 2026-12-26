import { blindCast } from '@internal/utils/casts';

/**
 * Makes a function that adds the listed property `name` to an object. Reading the property calls `read` with the state the object was given, so its value can change, and a spread copies the value it has then.
 *
 * Call it once per property, at module level: every object then has the same getter function, and is freed with the call that made it. An object with a getter of its own is not; see "What a call may leave behind" in the runtime subsystem doc.
 */
export function sharedGetter<Name extends string, State, Value>(
  name: Name,
  read: (state: State) => Value,
): <T extends object>(target: T, state: State) => T & { readonly [P in Name]: Value } {
  const stateKey = Symbol(name);
  const property: PropertyDescriptor & ThisType<{ readonly [stateKey]: State }> = {
    enumerable: true,
    configurable: true,
    get() {
      return read(this[stateKey]);
    },
  };
  return <T extends object>(target: T, state: State) => {
    Object.defineProperty(target, stateKey, { value: state });
    return blindCast<T & { readonly [P in Name]: Value }, 'the call defines the property'>(
      Object.defineProperty(target, name, property),
    );
  };
}
