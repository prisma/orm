import { describePrismaTablesGrants } from '../suites/prisma-tables-space.grants';
import { describePrismaTablesMove } from '../suites/prisma-tables-space.move';
import { describePrismaTablesRefusals } from '../suites/prisma-tables-space.refusals';
import { describePrismaTablesStoppedMove } from '../suites/prisma-tables-space.stopped';
import { mysqlLiveServer } from './server';

describePrismaTablesGrants(mysqlLiveServer);
describePrismaTablesMove(mysqlLiveServer);
describePrismaTablesStoppedMove(mysqlLiveServer);
describePrismaTablesRefusals(mysqlLiveServer);
