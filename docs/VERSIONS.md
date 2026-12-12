# VERSIONS.md

Maintenance check for every tool the build relies on. Rule (MODELORA.md 4.6): the newest
release must be less than 24 months old on the check date, otherwise substitute and record
the substitution in `DECISIONS.md`.

Checked: **2026-12-10**. Cut-off for "maintained": newest release on or after 2024-12-10.
Sources: `https://registry.npmjs.org/<package>` (fields `dist-tags.latest`, `time`),
`https://nodejs.org/dist/index.json`, and the GitHub releases API for binaries.

Exact installed versions are pinned by `pnpm-lock.yaml`; this file records what was checked
and why a version was chosen.

## Tools named in MODELORA.md sections 4.6, 9, 11, 13, 15

| Tool | Named in | Newest release | Released | Maintained | Version used | Substitution |
|---|---|---|---|---|---|---|
| TypeScript (`typescript`) | 4.6 | 7.0.2 | 2026-07-08 | yes | **6.0.3** (2026-04-16) | None. Held one major back: see D-002 |
| pnpm | 4.6 | 12.28.0 | 2026-12-07 | yes | **11.1.0** (2026-05-11), the installed version | None. See D-003 |
| dependency-cruiser | 4.6 | 18.9.1 | 2026-12-08 | yes | 18.9.1 | None |
| ESLint (`eslint`) | 4.6 | 10.16.0 | 2026-11-27 | yes | 10.16.0 | None |
| typescript-eslint | 4.6 | 8.75.0 | 2026-12-07 | yes | 8.75.0 | None |
| knip | 4.6 | 6.55.0 | 2026-12-09 | yes | 6.55.0 | None |
| zod | 9 | 4.6.7 | 2026-10-12 | yes | 4.6.7 | None |
| Vitest (`vitest`) | 11 | 5.1.2 | 2026-11-25 | yes | 5.1.2 | None |
| fast-check | 11 | 4.11.0 | 2026-11-21 | yes | 4.11.0 | None |
| StrykerJS (`@stryker-mutator/core`) | 11 | 10.1.1 | 2026-10-23 | yes | 10.1.1 | None |
| Stryker Vitest runner (`@stryker-mutator/vitest-runner`) | 11 | 10.1.1 | 2026-10-23 | yes | 10.1.1 | None |
| Playwright (`@playwright/test`) | 11 | 1.66.0 | 2026-12-10 | yes | 1.66.0 | None |
| pino | 13 | 10.4.0 | 2026-10-02 | yes | 10.4.0 | None |
| gitleaks (binary) | 15 | 8.30.1 | 2026-03-21 | yes | 8.30.1 (installed on the owner's machine) | None |

## Runtime

| Tool | Newest release | Released | Status on check date | Version used |
|---|---|---|---|---|
| Node.js 26 "Lithium" | 26.15.0 | 2026-12-07 | **Active LTS** (2026-10-28 to 2027-10-20) | 26.15.0, pinned through `devEngines.runtime` (D-001) |
| Node.js 24 "Krypton" | 24.24.0 | 2026-12-07 | Maintenance LTS since 2026-10-20 | Not used by the project. It is the system-wide install (24.13.0) |

## Supporting packages (not named in the spec, checked to the same rule)

| Package | Purpose | Newest release | Released | Maintained |
|---|---|---|---|---|
| `@libsql/client` | Turso and local libSQL file access | 0.18.0 | 2026-09-02 | yes |
| `vite` | Viewer build and dev server | 8.4.2 | 2026-12-08 | yes |
| `pixi.js` | Viewer 2D rendering | 8.23.0 | 2026-11-11 | yes |
| `@fontsource/fraunces` | Self-hosted display font (OFL-1.1) | 5.3.1 | 2026-12-06 | yes |
| `@fontsource/inter` | Self-hosted interface font (OFL-1.1) | 5.3.1 | 2026-12-06 | yes |
| `tsx` | Runs TypeScript entry points without a build step | 4.23.15 | 2026-09-20 | yes |
| `fast-xml-parser` | RSS and Atom parsing | 5.12.1 | 2026-11-13 | yes |
| `@vitest/coverage-v8` | Coverage thresholds (11.7) | 5.1.2 | 2026-11-25 | yes |
| `@axe-core/playwright` | Accessibility scan (S7.32) | 4.14.1 | 2026-11-24 | yes |
| `happy-dom` | A document for the viewer's unit tests (11.1) | 21.0.4 | 2026-10-20 | yes |
| `@types/node` | Node type definitions | 26.6.11 | 2026-11-26 | yes |
| `globals` | ESLint global sets | 17.15.0 | 2026-12-01 | yes |
| `@eslint/js` | ESLint base config | 10.0.1 | 2026-02-06 | yes |
| actionlint (binary) | Workflow linter (S6.9) | 1.7.12 | 2026-03-30 | yes |
| `rolldown` | Bundles the viewer API into the one Vercel function, `api/index.js` (D-061) | 1.5.0 (1.4.0 installed) | 2026-12-02 (1.4.0) | yes |

Packages are added to this table when a later stage first installs them.

## News feeds (MODELORA.md 6.1, added at HG-3)

6.1: "Add an RSS URL only after confirming it returns HTTP 200 and parses as a feed." Each feed in
`config/feeds.json` was fetched on **2026-12-11** with a generic User-Agent, read the way
`parseRss` reads it, and its robots.txt checked for the path (generic agent, longest match).

| Source | Address | Format | Items | Newest item | robots.txt |
|---|---|---|---|---|---|
| OpenAI news | https://openai.com/news/rss.xml | RSS 2.0 | 1,457 (whole archive, 888 KB: polled every 3 hours) | 2026-12-10 | allowed |
| Google DeepMind blog | https://deepmind.google/blog/rss.xml | RSS 2.0 | 100 | 2026-12-10 | allowed |
| Google, The Keyword: AI | https://blog.google/innovation-and-ai/technology/ai/rss/ | RSS 2.0 | 20 | 2026-12-10 | allowed |
| Hugging Face blog | https://huggingface.co/blog/feed.xml | RSS 2.0 | 937 (whole archive: polled every 2 hours) | 2026-12-11 | allowed |
| Mistral AI news | https://mistral.ai/news/rss | RSS 2.0 | 99 | 2026-12-03 | allowed |
| Microsoft Research blog | https://www.microsoft.com/en-us/research/feed/ | RSS 2.0 | 10 | 2026-12-11 | allowed |
| The Verge: AI | https://www.theverge.com/rss/ai-artificial-intelligence/index.xml | Atom | 10 | 2026-12-11 | allowed |
| Ars Technica: AI | https://arstechnica.com/ai/feed/ | RSS 2.0 | 20 | 2026-12-10 | allowed |
| TechCrunch: AI | https://techcrunch.com/category/artificial-intelligence/feed/ | RSS 2.0 | 20 | 2026-12-11 | allowed |
| WIRED: AI | https://www.wired.com/feed/tag/ai/latest/rss | RSS 2.0 | 10 | 2026-12-11 | allowed |

Every item had a title, a link and a date the parser reads. Looked at and not used: Anthropic
(no feed), Meta AI (no feed), Microsoft's AI blog (410 Gone), VentureBeat (refuses non-browser
clients), The Register (its robots.txt disallows), MIT Technology Review (most items sponsored).
S3.13 (`pnpm test:live:feeds`) fetches every enabled source and checks its shape.

## Compatibility notes found during the check

- Stage 7 (checked again 2026-12-11, when the viewer's packages were first installed): Playwright
  had moved from 1.65.2 to 1.66.0 the day before; 1.66.0 is what is installed. `vite` 8.4.2 names
  `rolldownOptions` where earlier versions said `rollupOptions` (the old name is marked
  deprecated in its types). `pixi.js` 8.23.0 was used as its own type declarations describe it:
  `Application.init`, `new Text({ text, style })`, `Graphics.rect().fill()`, `Texture.from`,
  `Assets.load`; the page is drawn with them in a real browser by the end-to-end tests.
- Playwright runs headless tests in its "headless shell" build of Chromium, so
  `playwright install --only-shell chromium` is enough on a developer's machine (about a third of
  the download of the full browser). CI installs with `--with-deps chromium`.
- Vercel, read on 2026-12-11 from its own documentation
  (`https://vercel.com/docs/project-configuration/vercel-json`,
  `https://vercel.com/docs/functions/functions-api-reference`,
  `https://vercel.com/docs/project-configuration/git-configuration`,
  `https://vercel.com/docs/functions/runtimes/node-js`,
  `https://vercel.com/docs/functions/runtimes/node-js/node-js-versions`,
  `https://vercel.com/docs/caching/cdn-cache`,
  `https://vercel.com/docs/caching/cache-control-headers`): `vercel.json` takes `buildCommand`,
  `outputDirectory`, `installCommand`, `framework` (null for none), `rewrites` and
  `git.deploymentEnabled`; a file under `/api` may export `{ fetch(request) }` on the Node.js
  runtime, in TypeScript; the CDN caches by `s-maxage` and does not pass that directive on to the
  browser. Three things the documentation does not say, to be looked at on the first deployment
  (Stage 9): what address a function sees after a rewrite (the handler accepts both, D-055);
  whether `immutable` is passed through for a function's answer; and that `/status/` is served
  from `status/index.html` of the output directory.

- `typescript-eslint` 8.75.0 declares peer `typescript >=4.8.4 <6.1.0`. TypeScript 7 is outside
  that range, so the project uses TypeScript 6.0.3 (D-002).
- `vitest` 5.1.2 requires Node `^22.12.0 || ^24.0.0 || >=26.0.0`; `dependency-cruiser` 18.9.1
  requires `^22 || ^24 || >=26`; `@stryker-mutator/core` 10.1.1 requires `>=22`. All accept Node 26.
- `@vitest/coverage-v8` must match the `vitest` version exactly (peer `vitest: 5.1.2`).

## Added in Stage 2 (checked 2026-12-10)

| Tool | Version | Source |
|---|---|---|
| `@eslint/js` | 10.0.1 | https://www.npmjs.com/package/@eslint/js |
| `@vitest/coverage-v8` | 5.1.2 | https://www.npmjs.com/package/@vitest/coverage-v8 |
| `actions/checkout` | v7.0.1 (`3d3c42e5aac5ba805825da76410c181273ba90b1`) | https://github.com/actions/checkout/releases |
| `actions/setup-node` | v7.2.0 (`8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`) | https://github.com/actions/setup-node/releases |
| `pnpm/action-setup` | v6.1.1 (`73e46992e05b19abd31f2f3c20e0e7370d762115`) | https://github.com/pnpm/action-setup/releases |
| `actions/cache` | v6.1.0 (`55cc8345863c7cc4c66a329aec7e433d2d1c52a9`), checked 2026-12-11 | https://github.com/actions/cache/releases |
| gitleaks (CI download) | 8.30.1, sha256 `551f6fc8…2470eb` for `linux_x64` | https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1 |

## Added in Stage 3 (checked 2026-12-10)

| Tool | Version | Source |
|---|---|---|
| `fast-xml-parser` | 5.12.1 (MIT), for RSS and Atom feeds | https://www.npmjs.com/package/fast-xml-parser |

## Added in Stage 9 (checked 2026-12-12)

| Tool | Version | Source |
|---|---|---|
| `rolldown` | 1.4.0 (MIT), pinned to the version `vite` 8.4.2 already installs, so the workspace holds one copy; 1.5.0 is the newest | https://www.npmjs.com/package/rolldown |
