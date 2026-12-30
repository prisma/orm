/** Joins `why` and the sentence `cause`. Adds a full stop to `why` when it has no closing punctuation, because it can be a raw error message. */
export function whyWithCause(why: string, cause: string): string {
  const text = why.trimEnd();
  return `${/[.!?]$/.test(text) ? text : `${text}.`} ${cause}`;
}
