import type { EngineEvent } from '@prisma/cli-engine';

/** The line a command that changes the database prints when it updated the Prisma contract space first. */
export function reportPrismaContractSpaceApplied(report: (event: EngineEvent) => void): void {
  report({
    kind: 'message',
    severity: 'info',
    text: 'The records Prisma keeps for itself in this database were brought up to date.',
  });
}

/** Reports the line, and records for the run's error that Prisma's own records changed. */
export function prismaContractSpaceAppliedReporter(
  report: (event: EngineEvent) => void,
  findings: { readonly onPrismaContractSpaceApplied: () => void },
): () => void {
  return () => {
    reportPrismaContractSpaceApplied(report);
    findings.onPrismaContractSpaceApplied();
  };
}
