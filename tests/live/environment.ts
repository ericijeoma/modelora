// The environment for the live checks: this process's variables, completed from `.env`.
// Values are secrets. Nothing here prints one.
import { Secrets, loadEnvironment } from '@modelora/utilities';
import { repoPath } from '@modelora/testkit';

export const liveEnvironment = loadEnvironment(repoPath('.'));
export const liveSecrets = new Secrets(liveEnvironment);
