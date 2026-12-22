import { createMysqlControlTargetDescriptor } from '@internal/target-mysql/control';
import { mariadbTargetDescriptorMeta } from '../descriptor-meta';
import { mariadbCapabilitiesByVersion } from '../server-version';

/** The MariaDB control target: MySQL's planner, runner, schema verifier and contract serializer under the MariaDB target id, checking the database against MariaDB's versions. */
const mariadbControlTargetDescriptor = createMysqlControlTargetDescriptor({
  descriptorMeta: mariadbTargetDescriptorMeta,
  versions: { database: 'MariaDB', table: mariadbCapabilitiesByVersion },
});

export default mariadbControlTargetDescriptor;
