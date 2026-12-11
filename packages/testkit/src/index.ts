/**
 * @modelora/testkit: helpers for tests only (R12). Sample data, temporary folders, test
 * databases, the contract suites, and the fake twins of every resource access (S3.9).
 */
export * from './repo.ts';
export * from './samples.ts';
export * from './temporary.ts';
export * from './database.ts';
export * from './stub-server.ts';
export * from './village.ts';
export * from './scenario.ts';
export * from './town-system.ts';
export * from './contracts/event-log.ts';
export * from './contracts/registry.ts';
export * from './contracts/published.ts';
export { FakeEventLog, FakeFeeds, FakeModel, FakePublished, FakeRegistry, FakeRules, cannedReply } from '@modelora/resource-access';
export type { CannedScript } from '@modelora/resource-access';
