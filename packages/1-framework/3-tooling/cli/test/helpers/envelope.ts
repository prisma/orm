import type { Envelope, ErroredEnvelope } from '@prisma/cli-engine';

/** The one envelope a `--json` run wrote to stdout, parsed as a consumer reads it. */
export function stdoutEnvelope(stdout: string): Envelope {
  return JSON.parse(stdout) as Envelope;
}

/** The `meta` of the error envelope a failed `--json` run wrote. */
export function stdoutErrorMeta(stdout: string): unknown {
  const envelope = stdoutEnvelope(stdout);
  if (envelope.ok) {
    throw new Error('the run did not settle as an errored envelope');
  }
  return envelope.error.meta;
}

/** The envelope of a run that failed; throws when the run did not fail. */
export function erroredEnvelope(run: { readonly envelope: Envelope | undefined }): ErroredEnvelope {
  const envelope = run.envelope;
  if (envelope === undefined || envelope.ok) {
    throw new Error('the run did not settle as an errored envelope');
  }
  return envelope;
}

/** The error code of a run's envelope, or undefined when the run did not fail. */
export function errorCodeOf(run: { readonly envelope: Envelope | undefined }): string | undefined {
  return run.envelope?.ok === false ? run.envelope.error.code : undefined;
}
