import { describeOrmBigDecimal } from '../suites/orm-big-decimal';
import { mysqlLiveServer } from './server';

describeOrmBigDecimal(mysqlLiveServer);
