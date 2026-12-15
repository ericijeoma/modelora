# Changelog

All notable changes to Modelora. Dates are UTC. The decisions behind each change are in
`docs/DECISIONS.md` under the D-numbers given.

## [Unreleased]

### Added
- The village lies in countryside (D-078). Grass, woods and the river go on past the edge of the
  map, and beyond them the land is the colour of distant woodland, not the dark of night.
- What the village is reacting to (D-074). Under a Chronicle entry, "In the news: …" gives the
  real news a scene or event follows from. A rumor in the Storylines panel shows the news behind
  it. Hours published before this have no news line.
- A contact form (D-073): visitors report problems or suggest improvements, emailed to the
  maintainer through Resend. Nothing is stored.
- Search and sharing:
  - a canonical address, structured data (JSON-LD), `robots.txt` and `sitemap.xml`;
  - icons drawn from the theme: `favicon.svg`, `favicon.ico`, `apple-touch-icon.png`;
  - a 1200 × 630 picture for shared links (LinkedIn, X, Slack), with Open Graph and Twitter tags;
  - the status page is marked `noindex`.
- Security headers on every answer (`vercel.json`): a Content-Security-Policy with no inline
  script and no `eval`, `nosniff`, `X-Frame-Options: DENY`, a referrer policy and a permissions
  policy. Hashed build files are cached for a year as immutable. The local server sends the same
  headers, so the browser tests run under them.
- `README.md`, `SECURITY.md`, `LICENSE` (MIT), this changelog, and the production-readiness report.
- `pnpm gate:9`, `gate:10` and `gate:11`, and `pnpm check:production founded|uptime|storage`
  (read-only).
- An alert-drill switch on the Tick workflow.

### Changed
- The director camera goes where things happen (D-077):
  - first to the conversations, which are only heard when they are in the shot;
  - then to the scenes of the hints, where their people are now;
  - then to wherever most people are, in the street or inside a building.
  - A shot that shows nobody for 4 seconds gives way, so the camera is never stuck on an empty
    street.
- A frame takes about 2.1 ms to work out, not 3.9 ms: what stands still is worked out once
  (D-077).
- The page meets SonarQube's HTML rules:
  - the badge, banner and loading line are `<output>`;
  - the control groups are `<fieldset>`s with legends;
  - the recap strip is a named region;
  - the canvas carries no role, since it takes focus, drags and keys; its name and the scene
    summary describe it.
- The viewer runs without `eval`: `pixi.js/unsafe-eval` provides PixiJS's eval-free code paths,
  and zod runs `jitless`.

### Fixed
- A paused run no longer needs the model key. Before, `MODELORA_PAUSED=true` failed every run.
- A rumor in the Storylines panel shows the stranger's name as the news gave it, for example "Show
  HN: Time Tracker", not the squashed id "Showhntimetracker" (D-074).
- People no longer walk or stand through trees, stalls, benches, the stage, the well, notice
  boards, headstones or furniture. They step aside round them, or take another way through a
  crowded market. Townsfolk no longer stand inside buildings built on their spot (D-076).
- People no longer walk through walls. Each building's door is drawn on the wall people actually
  go in and out by, and they walk through it. Before, the door was always on the right front wall,
  and at the school, the infirmary and the workshop people left through the back wall (D-075).

## 2026-12-13: the village goes live

### Added
- The village was founded at 13:00 UTC, with the 35 models most talked about in the news of the
  two weeks before (D-065).
- Weather keeps people indoors, and the model is told the hour, the weather and whether a scene is
  outdoors. There are eight written scenes an hour by day (D-066).
- Small talk between the written scenes, shown as lighter bubbles (D-067).
- An outside clock (cron-job.org) starts the hourly run, because GitHub's schedule is best effort
  (D-068).
- A dead-man switch (healthchecks.io).
- `pnpm check:live smoke|headers`.

### Changed
- Stories are counted by each model's full name as an exact phrase, with typo tolerance off
  (D-065).
- Ambient sound defaults to 15 % (D-070).

### Fixed
- The village's tint covered only two thirds of the canvas on high-density screens.
- Speech bubbles are wide enough for the speaker's name.

### Migration
- `0002_cheap_reads` (D-069): new indexes, and per-month event counts kept by a trigger, so the
  hourly reads no longer grow with the log. Apply it with `pnpm job migrate` after CI passes,
  before the next run at :07.

### Configuration
- `config/models.json`: `maxCompletionTokens.narrating` is now 3000.
- `rules/behavior.json`: `weatherOutdoorCost`, and `scenesByDay` 8.
- `rules/templates.json`: `chatter`.

## 2026-12-11 to 2026-12-12: build and rehearsal

- Stages 0 to 8 of the specification were built and rehearsed. Gate 8 passed on 2026-12-12; the
  evidence is in `docs/PROGRESS.md`.
