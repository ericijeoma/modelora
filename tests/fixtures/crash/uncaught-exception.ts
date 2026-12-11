// Run by tests/foundation/crash.test.ts in a child process: an error is thrown outside any try.
import { createLogger, installCrashHandlers } from '@modelora/utilities';

installCrashHandlers(createLogger({ runId: 'crash-fixture', component: 'fixture' }));

setTimeout(() => {
  throw new Error('thrown from a timer');
}, 0);
