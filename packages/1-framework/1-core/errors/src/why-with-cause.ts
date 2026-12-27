/** `why`, which can be a raw message without an end mark, followed by the sentence `cause`. */
export function whyWithCause(why: string, cause: string): string {
  const text = why.trimEnd();
  return `${/[.!?]$/.test(text) ? text : `${text}.`} ${cause}`;
}
