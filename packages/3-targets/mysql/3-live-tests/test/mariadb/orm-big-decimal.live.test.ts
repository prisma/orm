import { describeOrmBigDecimal } from '../suites/orm-big-decimal';
import { mariadbLiveServer } from './server';

describeOrmBigDecimal(mariadbLiveServer);
