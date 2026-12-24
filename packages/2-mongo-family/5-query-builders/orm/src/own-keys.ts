/** Stores `value` as an own key of `target`, so a key named `__proto__` is a key rather than the prototype. */
export function defineOwn<Value>(target: Record<string, Value>, key: string, value: Value): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}
