import { describeArithmetic } from '../suites/arithmetic';
import { mariadbLiveServer } from './server';

describeArithmetic(mariadbLiveServer);
