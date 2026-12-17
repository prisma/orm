// Checks one package for api-compat.mjs. The check runs on a thread of its own, which can be given
// a larger heap and stack than the process: the largest packages need more than Node's default
// heap, and TypeScript recurses deeply when it compares their types.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { checkPackage } from './compat.mjs';

const HEAP_MB = 10240;
const STACK_MB = 64;

const describe = (name, error) =>
  `${name}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;

if (isMainThread) {
  process.once('message', (job) => runThread(job));
} else {
  try {
    parentPort.postMessage({ result: checkPackage(workerData) });
  } catch (error) {
    parentPort.postMessage({ error: describe(workerData.name, error) });
  }
}

function runThread(job) {
  const thread = new Worker(new URL(import.meta.url), {
    workerData: job,
    resourceLimits: { maxOldGenerationSizeMb: HEAP_MB, stackSizeMb: STACK_MB },
  });
  let replied = false;
  const reply = (message) => {
    replied = true;
    process.send(message, () => process.disconnect());
  };
  thread.on('message', (message) => {
    reply(
      message.result
        ? {
            result: {
              ...message.result,
              maxRssMb: Math.round(process.resourceUsage().maxRSS / 1024),
            },
          }
        : message,
    );
  });
  thread.on('error', (error) => reply({ error: describe(job.name, error) }));
  thread.on('exit', () => {
    if (!replied) process.disconnect();
  });
}
