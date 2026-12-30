import { describeArithmetic } from '../suites/arithmetic';
import { mysqlLiveServer } from './server';

describeArithmetic(mysqlLiveServer);
