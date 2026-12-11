import { describeOrmBigNumber } from '../suites/orm-big-number';
import { mariadbLiveServer } from './server';

describeOrmBigNumber(mariadbLiveServer);
