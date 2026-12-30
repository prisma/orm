import { describePrismaTablesGrants } from '../suites/prisma-tables-space.grants';
import { describePrismaTablesMove } from '../suites/prisma-tables-space.move';
import { describePrismaTablesRefusals } from '../suites/prisma-tables-space.refusals';
import { describePrismaTablesStoppedMove } from '../suites/prisma-tables-space.stopped';
import { mariadbLiveServer } from './server';

describePrismaTablesGrants(mariadbLiveServer);
describePrismaTablesMove(mariadbLiveServer);
describePrismaTablesStoppedMove(mariadbLiveServer);
describePrismaTablesRefusals(mariadbLiveServer);
