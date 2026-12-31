/** Whether a function named `name` is on the call stack. With it, a mock can check which code path called it, when the paths give the same result and differ only in speed. */
export function isOnCallStack(name: string): boolean {
  const { stackTraceLimit } = Error;
  Error.stackTraceLimit = 50;
  const { stack = '' } = new Error();
  Error.stackTraceLimit = stackTraceLimit;
  return new RegExp(`\\bat (?:\\S+\\.)?${name} `).test(stack);
}
