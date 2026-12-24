import { startBunTelemetryServer } from './bun-server';
import { runTelemetryBackendServer } from './server-runtime';

await runTelemetryBackendServer(startBunTelemetryServer, {
  ...process.env,
  DATABASE_URL: process.env['TELEMETRY_DATABASE_URL'],
  TRUST_FORWARDED_FOR: '1',
});
