import { KNOWN_TARGET_PACKAGES } from '../../src/commands/init/target-packages';

const [POSTGRES, MONGO] = KNOWN_TARGET_PACKAGES;

/** The drivers of the listed target packages, as `init` asks the package manager for them. */
export const PG = `pg@${POSTGRES.peerPackages.pg}`;
export const MONGODB = `mongodb@${MONGO.peerPackages.mongodb}`;
