import { describeDivision } from '../suites/division';
import { mariadbLiveServer } from './server';

describeDivision(mariadbLiveServer);
