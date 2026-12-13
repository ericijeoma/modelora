# Front-end audit report

Audit of 2026-12-13 with the Front-End Checklist MCP server (`frontend-checklist`,
https://mcp.frontendchecklist.io, version 2.0.1), asked for by the owner.

What was checked:
- The `alt-text` rule against every page and every UI module that draws an image.
- `audit_url` on the live village and the live status page.
- `review_code` on `apps/viewer/index.html`, `apps/viewer/status/index.html` and
  `apps/viewer/src/styles.css`.
- The accessibility checklist at critical and high priority, set against the axe-core end-to-end
  suite that already runs in CI (`tests/e2e/a11y.spec.ts`: WCAG 2.0 and 2.1 A and AA plus best
  practice, failing on any serious or critical violation).

The server's checks are static heuristics, so each finding was checked in the code before it was
acted on.

## Alt text (rule `alt-text`, critical): PASS

| Element | Where | Alternative |
|---|---|---|
| The village canvas | `apps/viewer/index.html` | no role (it takes focus, drags and keys, so SonarQube Web:S6843 forbids a non-interactive role such as `img` or `application`, and no ARIA widget role fits), `aria-label="The village of Modelora: drag or use the arrow keys to look around"`, and `aria-describedby="scene-summary"`, a live text summary of who is where and what they are doing |
| Citizen portraits (canvas) | `apps/viewer/src/ui/portrait.ts` | `role="img"`, `aria-label="Portrait of <name>"` |
| House emblems | `apps/viewer/src/ui/lists.ts` | decorative: `aria-hidden="true"` next to the house's name in text |
| Speech bubbles over the canvas | `apps/viewer/index.html` `#bubbles` | `aria-hidden="true"`; the same lines are read in the chronicle and the scene summary |
| `<img>`, `<input type="image">`, `<object>` | none in the viewer | — |

`check_rule alt-text` found no issue in the village page, the status page or the portrait
module.

## Findings and what was done

| Rule | Priority | Verdict | Action |
|---|---|---|---|
| `font-size` | medium | **Real**: 27 font sizes in px did not grow with the reader's default font size | 24 changed to rem. At the default 16 px they render the same. `.bubble`, `.bubble.chatter` and `#name-tag` stay in px, because `village.ts` places them over the canvas from those pixel sizes (`bubbleSize`). |
| `empty-heading` | medium | **Real, minor**: `<h2 id="panel-title">` was empty until a panel opened | Given the default text "Details". Every panel sets its own title when it opens. |
| `og-tags`, `twitter-cards` | medium | **Real**: a shared link to the village showed no preview | Added `og:type`, `og:title`, `og:description` and `twitter:card` to the village page. |
| `defer-async` | high | False positive | The only script is `type="module"`, which is deferred by default; the rule itself accepts `type=module`. |
| `resource-hints` | high | False positive | The build emits `modulepreload` for every shared chunk. There is no third-party origin to preconnect to: the API is on the same origin. |
| `animation-performance` | high | False positive | The only animation (`hint-in`) moves `opacity` and `transform`, and `prefers-reduced-motion` turns all motion off. |
| `canonical-url`, `canonical-chain`, `canonical-header` | high, medium | **Applied** later on 2026-12-13 | The canonical link names `https://modelora-umber.vercel.app/`; change it in `index.html`, `robots.txt` and `sitemap.xml` together if the village moves to its own domain (`tests/viewer/seo.test.ts` checks all three). |
| `robots-meta`, `robots-meta-conflict` | high | Not needed | With no robots tag the default is to index and follow, which is what the village wants. |
| `structured-data`, `schema-noindex-conflict`, `json-ld-valid` | high, medium | **Applied** later on 2026-12-13 | A `WebSite` JSON-LD block (name, address, description). |
| `web-app-manifest` | medium | Not applied | The village is not meant to be installed as an app. |
| `css-print` | medium | Not applied | The page is a live canvas; there is nothing useful to print. |
| `responsive-units` | high | Not applied | Spacing in px is a style choice. Text now scales (see `font-size`), and the layout already reflows at narrow widths (`@media` rules). |
| `css-containment` | medium | Not applied | No measured layout cost (PREF R6). |

## Accessibility checklist, critical and high

These items are covered by the axe suite in CI or by tests of their own:
- names of buttons and inputs;
- labels;
- heading order (one `h1`, then `h2`);
- keyboard use (camera keys and focus, S7.x tests);
- flashing (no animation flashes; motion is off under reduced motion);
- zoom and reflow (narrow-width layout).

No new issue was found.

## Later on 2026-12-13: SonarQube's HTML rules, security headers, SEO

- **SonarQube Web:S6819 and Web:S6843** (8 and 1 findings on `index.html`, from the owner's
  SonarLint export), fixed in the markup:
  - the badge, banner and loading line are `<output>`;
  - the control groups are `<fieldset>` with visually hidden legends;
  - the recap strip is a named `<section>`;
  - the canvas has no role (an `img` or `application` role on a focusable element breaks S6843).
- **Security headers** (`vercel.json`): a Content-Security-Policy, `nosniff`, framing and referrer
  policies. Zero violations on both pages: `tests/e2e/smoke.spec.ts`.
- **Search and sharing:**
  - icons drawn from the theme;
  - `robots.txt`, `sitemap.xml` and a canonical address;
  - a 1200 × 630 preview picture with Open Graph and Twitter tags;
  - the status page is `noindex`.

  Tested by `tests/viewer/seo.test.ts` and the e2e test of the served files.
