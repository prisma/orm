import { describeOrmBigNumber } from '../suites/orm-big-number';
import { mysqlLiveServer } from './server';

describeOrmBigNumber(mysqlLiveServer);
