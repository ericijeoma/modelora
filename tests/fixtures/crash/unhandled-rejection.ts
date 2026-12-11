// Run by tests/foundation/crash.test.ts in a child process: a promise is rejected and nobody handles it.
import { createLogger, installCrashHandlers } from '@modelora/utilities';

installCrashHandlers(createLogger({ runId: 'crash-fixture', component: 'fixture' }));

void Promise.reject(new Error('nobody is listening'));

// Without the crash handlers this timer would let the process end normally with code 0.
setTimeout(() => {
  process.exit(0);
}, 2000);
