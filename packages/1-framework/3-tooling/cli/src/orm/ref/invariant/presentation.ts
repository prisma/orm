import type { Block, Presentations } from '@prisma/cli-engine';
import { relative } from 'pathe';
import type { RefInvariantsEdit } from '../../../control-api/operations/ref-invariants';

export const refPositional = {
  brief: 'Ref name (e.g. staging, production)',
  placeholder: 'ref',
} as const;

export const idsPositional = { brief: 'Invariant ids', placeholder: 'id' } as const;

/** What an `add` or `delete` did to the ref file, and what it did not do to any database. */
export function editPresentations(
  edit: RefInvariantsEdit,
  output: unknown,
  cwd: string,
  wording: {
    /** After "Ref <name>", when ids changed. */
    readonly changed: string;
    /** After "ref <name>", when nothing changed. */
    readonly nothingChanged: string;
    /** Before the ids named that needed no change. */
    readonly unchanged: string;
    readonly closing: string;
  },
): Presentations {
  const { ref, changed, unchanged } = edit;
  const human = (): readonly Block[] =>
    changed.length === 0
      ? [
          {
            kind: 'summary',
            status: 'info',
            text: [
              { text: 'Nothing changed: ref ' },
              { text: ref, tone: 'ref' },
              { text: ` ${wording.nothingChanged}. No file was written.` },
            ],
          },
        ]
      : [
          {
            kind: 'summary',
            status: 'ok',
            text: [
              { text: 'Ref ' },
              { text: ref, tone: 'ref' },
              { text: ` ${wording.changed} (` },
              { text: relative(cwd, edit.refFile), tone: 'identifier' },
              { text: ')' },
            ],
          },
          { kind: 'list', items: changed },
          ...(unchanged.length === 0
            ? []
            : [
                {
                  kind: 'summary' as const,
                  status: 'info' as const,
                  text: `${wording.unchanged}: ${unchanged.join(', ')}.`,
                },
              ]),
          { kind: 'summary', status: 'info', text: wording.closing },
        ];
  return {
    stdout: () => edit.invariants.map((id) => [id]),
    next: () => [],
    human,
    json: () => output,
  };
}
