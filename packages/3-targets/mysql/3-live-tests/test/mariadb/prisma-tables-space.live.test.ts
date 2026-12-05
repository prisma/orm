import { describePrismaTablesSpace } from '../suites/prisma-tables-space';
import { mariadbLiveServer } from './server';

describePrismaTablesSpace(mariadbLiveServer);
