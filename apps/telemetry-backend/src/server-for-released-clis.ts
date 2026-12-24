import { startBunTelemetryServer } from './bun-server';
import { runTelemetryBackendServer } from './server-runtime';

const databaseUrl = process.env['TELEMETRY_DATABASE_URL'];
if (!databaseUrl) {
  throw new Error('TELEMETRY_DATABASE_URL must be set');
}

await runTelemetryBackendServer(startBunTelemetryServer, {
  ...process.env,
  DATABASE_URL: databaseUrl,
  TRUST_FORWARDED_FOR: '1',
});
