// Runs once before the tests: clears temporary folders that an earlier run could not remove.
import { purgeTemporaryRoot } from '@modelora/testkit';

export default async function setup(): Promise<void> {
  await purgeTemporaryRoot();
}
