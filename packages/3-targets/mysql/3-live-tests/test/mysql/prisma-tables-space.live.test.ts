import { describePrismaTablesSpace } from '../suites/prisma-tables-space';
import { mysqlLiveServer } from './server';

describePrismaTablesSpace(mysqlLiveServer);
