# Where to fix things

The table of MODELORA.md Section 17, kept current (S8.9). Start from what you see; the right-hand
column says where to look first. Exit codes are those of `pnpm job` (docs/RUNBOOK.md).

| Symptom | Look here first |
|---|---|
| The site says `QUIET` or `ASLEEP` | Status page Heartbeat tile; GitHub Actions `tick.yml` runs; `MODELORA_PAUSED` variable |
| A run failed with exit code 1 | The run's log (the last `error` line names the component, key, and file); `packages/utilities/src/errors` |
| A run failed with exit code 2 | Status page: Feeds, Model, and Holds tiles; `runs.degradations` |
| No new signals for many hours | `config/feeds.json`; `packages/resource-access/src/feeds`; the source's own status |
| A new model did not appear | Status page Intake tile (unclassified ids); `rules/identity.json`; `rules/admission.json`; open holds |
| Two citizens are the same model, or one citizen is two models | `rules/identity.json` (noise words, tiers); `registry_aliases` |
| A capability is not reflected | Status page Intake tile (unmapped keywords); add a row to `rules/features.json` |
| Reactions feel too strong, too weak, or wrong | `rules/appraisal.json` |
| Citizens do boring or repetitive things | `rules/behavior.json`; then run the soak test |
| The village is always calm or always in unrest | `rules/appraisal.json` half-lives; Section 7.6 thresholds in `config/town.json`; soak test |
| Wrong event follows a kind of news | `rules/rulebook.json` |
| Dialogue is poor, off-tone, or repeats | Appendix B prompts in `packages/engines/src/narrating`; `rules/templates.json`; `config/models.json` |
| A line must come down | `pnpm job redact <eventId> --reason "..."` |
| Model limits hit early in the day | `config/budgets.json`; status page Model tile |
| A model was retired by the provider | `config/models.json` (replace the id); clear the retired flag with a new deployment |
| Wrong date, time, or season on screen | `apps/viewer/src/clock` |
| Camera picks dull scenes | Scene scoring in `rules/behavior.json`; `apps/viewer/src/camera` |
| A character or building looks wrong | `apps/viewer/src/art/generators`; `apps/viewer/src/art/manifest.ts` |
| Colours or fonts | `apps/viewer/src/theme/tokens.ts` |
| A sound is wrong, missing, or too loud | `apps/viewer/src/audio/manifest.ts`; `apps/viewer/public/audio` |
| Characters jump or slide | `apps/viewer/src/playback`; property P16 |
| The site shows old data | Cache headers in `apps/viewer-api`; the hour's `rev` |
| An architecture check fails | `.dependency-cruiser.cjs`; Section 4.5 |
| Replay does not match | A non-deterministic change in `engines/src/simulating`; properties P1 and P2; the purity test |
| The scheduled job stopped running entirely | GitHub may have disabled it after inactivity; `daily.yml` keep-alive step; re-enable in the Actions tab |

## Added since Section 17 was written

| Symptom | Look here first |
|---|---|
| People stand inside each other, or walk through a wall | Personal space and indoor staging in `apps/viewer/src/world/scene.ts` (`spreadOut`, `staged`); `apps/viewer/src/world/interiors.ts` |
| A building's inside looks wrong, or the wrong people are in it | `apps/viewer/src/world/interiors.ts` (layouts, which spots are indoors); `apps/viewer/src/art/generators/buildings.ts` (`interior`, `front`) and `furniture.ts` |
| A building does not open when it should, or opens when it should not | `#openRooms` in `apps/viewer/src/app/village.ts` (director, follow, click, `DOLLHOUSE_ZOOM`) |
| Something is drawn in front of what should hide it | `apps/viewer/src/world/depth.ts` (rooms, buildings, points) |
| The wrong music plays, or it does not change with the mood | `musicFor` and `MUSIC` in `apps/viewer/src/audio/manifest.ts`; `setMusic` in `apps/viewer/src/audio/engine.ts` |
| No sound at all | Browsers allow none before the visitor's first click or key press; the visitor may have turned it off (`modelora.sound.v1` in the browser's storage); `#armSound` in `apps/viewer/src/app/village.ts` |
| A citizen's name is wrong | `realNameOf` in `packages/engines/src/interpreting/identity.ts` (the catalog's own name, without the maker) |
| Trees, smoke, birds or lamps move wrongly | `apps/viewer/src/env/life.ts`; `apps/viewer/src/render/stage.ts` |
| A news feed stopped answering | `config/feeds.json` (switch it off with `"enabled": false`); `pnpm test:live:feeds` shows which; docs/VERSIONS.md lists the replacements checked on 2026-12-11 |
| You want to look at every picture the village draws | `pnpm viewer:art` (sheets in `.data/art/`); `pnpm viewer:shots` (the page in many moods, in `.data/review/`) |
