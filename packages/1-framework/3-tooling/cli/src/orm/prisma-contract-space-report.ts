import type { EngineEvent } from '@prisma/cli-engine';

/** The line a command that changes the database prints when it updated the Prisma contract space first. */
export function reportPrismaContractSpaceApplied(report: (event: EngineEvent) => void): void {
  report({
    kind: 'message',
    severity: 'info',
    text: 'Prisma contract space updated.',
  });
}
