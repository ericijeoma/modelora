import { defineConfig } from '@playwright/test';

import base from './playwright.config.ts';

// `pnpm viewer:shots`: pictures of the page for a person to look at (the review of HG-3). It is
// the end-to-end setup, the built page on the demo village, pointed at tests/review instead. The
// pictures go to `.data/review/`; nothing here passes or fails on what a picture looks like.
export default defineConfig({ ...base, testDir: 'tests/review', outputDir: '.data/review-results' });
