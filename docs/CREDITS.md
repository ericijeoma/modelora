# Credits

Everything in Modelora that was not made for it, with its licence. A test
(`tests/viewer/credits.test.ts`) fails when a file under `apps/viewer/public/audio` or
`apps/viewer/public/art` is not listed here, or when a file listed here is not there.

## Art

No art was downloaded. Every tile, building, room, piece of furniture, person, portrait, icon,
weather effect and bird is drawn by the code in `apps/viewer/src/art/generators/` when the page
loads (MODELORA.md 10.2), so `apps/viewer/public/art` does not exist.

## Sound

The ambient beds (day, night, rain, crowd) are made in the browser from filtered noise and short
tones (`apps/viewer/src/audio/engine.ts`), and so are the soft sounds of the interface (a click, a
panel opening, a panel closing), which replaced Kenney's sharper ones at the owner's request at
HG-3. The music is Kevin MacLeod's (below). Every other sound is a file from one of three packs by
Kenney (www.kenney.nl), each released under Creative Commons Zero 1.0 (CC0 1.0, public domain
dedication, https://creativecommons.org/publicdomain/zero/1.0/). Credit is not required by the
licence and is given gladly. The packs were downloaded on 2026-12-10 from Kenney's own uploads
to OpenGameArt; each pack's licence text lies beside its files as `LICENSE.txt`, unchanged.
Only the files the sound manifest names (`apps/viewer/src/audio/manifest.ts`) were kept. None
was edited; the funeral bell is the hour bell played at a lower rate by the browser.

### Interface Sounds

- Author: Kenney (www.kenney.nl)
- Licence: CC0 1.0
- Source: https://opengameart.org/content/interface-sounds (`kenney_interfaceSounds.zip`)
- Folder: `apps/viewer/public/audio/kenney-interface-sounds/`

| File | Licence |
|---|---|
| `audio/kenney-interface-sounds/bong_001.ogg` | CC0 1.0 |
| `audio/kenney-interface-sounds/confirmation_002.ogg` | CC0 1.0 |
| `audio/kenney-interface-sounds/error_004.ogg` | CC0 1.0 |
| `audio/kenney-interface-sounds/glass_001.ogg` | CC0 1.0 |
| `audio/kenney-interface-sounds/LICENSE.txt` | the licence text of the pack |
| `audio/kenney-interface-sounds/pluck_001.ogg` | CC0 1.0 |
| `audio/kenney-interface-sounds/pluck_002.ogg` | CC0 1.0 |
| `audio/kenney-interface-sounds/scratch_001.ogg` | CC0 1.0 |
| `audio/kenney-interface-sounds/scratch_002.ogg` | CC0 1.0 |
| `audio/kenney-interface-sounds/scratch_003.ogg` | CC0 1.0 |

### RPG Audio (50 RPG sound effects)

- Author: Kenney (www.kenney.nl)
- Licence: CC0 1.0
- Source: https://opengameart.org/content/50-rpg-sound-effects (`RPGsounds_Kenney.zip`)
- Folder: `apps/viewer/public/audio/kenney-rpg-audio/`

| File | Licence |
|---|---|
| `audio/kenney-rpg-audio/bookClose.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/bookFlip1.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/bookFlip2.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/bookFlip3.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/bookOpen.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/bookPlace1.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/bookPlace2.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/bookPlace3.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/chop.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/cloth1.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/cloth2.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/cloth3.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/cloth4.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/clothBelt.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/clothBelt2.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/creak1.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/doorOpen_1.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/footstep00.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/footstep01.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/footstep02.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/handleCoins.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/handleCoins2.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/handleSmallLeather.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/LICENSE.txt` | the licence text of the pack |
| `audio/kenney-rpg-audio/metalClick.ogg` | CC0 1.0 |
| `audio/kenney-rpg-audio/metalPot1.ogg` | CC0 1.0 |

### Music Jingles (85 short music jingles)

- Author: Kenney (www.kenney.nl)
- Licence: CC0 1.0
- Source: https://opengameart.org/content/85-short-music-jingles (`jingleSounds_Kenney.zip`)
- Folder: `apps/viewer/public/audio/kenney-music-jingles/`

| File | Licence |
|---|---|
| `audio/kenney-music-jingles/jingles_NES09.ogg` | CC0 1.0 |
| `audio/kenney-music-jingles/jingles_PIZZA00.ogg` | CC0 1.0 |
| `audio/kenney-music-jingles/jingles_PIZZA05.ogg` | CC0 1.0 |
| `audio/kenney-music-jingles/jingles_SAX00.ogg` | CC0 1.0 |
| `audio/kenney-music-jingles/jingles_SAX07.ogg` | CC0 1.0 |
| `audio/kenney-music-jingles/jingles_STEEL00.ogg` | CC0 1.0 |
| `audio/kenney-music-jingles/LICENSE.txt` | the licence text of the pack |

## Music

Seven pieces by Kevin MacLeod (incompetech.com), each licensed under Creative Commons: By
Attribution 4.0 License (https://creativecommons.org/licenses/by/4.0/). The licence was read on
each track's page and at https://incompetech.com/music/royalty-free/licenses/ on 2026-12-11. The
credit lines the author asks for are in `LICENSE.txt` beside the files, and the About panel names
him and the pieces. Change made: each piece was re-encoded from the original 320 kbps MP3 to Ogg
Vorbis (about 70 kbps) so that the page loads less; the music itself is unchanged.

- Author: Kevin MacLeod (incompetech.com)
- Licence: CC BY 4.0
- Folder: `apps/viewer/public/audio/kevin-macleod-music/`

| File | Licence and credit |
|---|---|
| `audio/kevin-macleod-music/village-consort.ogg` | CC BY 4.0: "Village Consort" Kevin MacLeod (incompetech.com), https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1700007 |
| `audio/kevin-macleod-music/teller-of-the-tales.ogg` | CC BY 4.0: "Teller of the Tales" Kevin MacLeod (incompetech.com), https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400020 |
| `audio/kevin-macleod-music/master-of-the-feast.ogg` | CC BY 4.0: "Master of the Feast" Kevin MacLeod (incompetech.com), https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400019 |
| `audio/kevin-macleod-music/lord-of-the-land.ogg` | CC BY 4.0: "Lord of the Land" Kevin MacLeod (incompetech.com), https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400022 |
| `audio/kevin-macleod-music/master-disorder.ogg` | CC BY 4.0: "Master Disorder" Kevin MacLeod (incompetech.com), https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1600034 |
| `audio/kevin-macleod-music/heavy-heart.ogg` | CC BY 4.0: "Heavy Heart" Kevin MacLeod (incompetech.com), https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1600002 |
| `audio/kevin-macleod-music/suonatore-di-liuto.ogg` | CC BY 4.0: "Suonatore di Liuto" Kevin MacLeod (incompetech.com), https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400023 |
| `audio/kevin-macleod-music/LICENSE.txt` | the credit lines and the licence, as the author gives them |

### Not used

MODELORA.md 10.3 also names Kenney's Impact Sounds pack. Its download could not be fetched
by the build (the publisher's site refuses automated requests, and the pack is not among his
OpenGameArt uploads in a usable form), so no file of it is in the repository. The sounds it
would have given are taken from the three packs above (docs/DECISIONS.md).

## Fonts

Self-hosted from npm packages and bundled with the viewer; no request leaves the site.

| Font | Used for | Package | Licence |
|---|---|---|---|
| Fraunces | headings | `@fontsource/fraunces` | SIL Open Font License 1.1 |
| Inter | everything else | `@fontsource/inter` | SIL Open Font License 1.1 |

## Data sources

The village reads public facts about AI models and stores a one-sentence summary and a link,
never an article (MODELORA.md 6.1). Its sources are the ones in `config/feeds.json`. At HG-3 the
owner asked for more reliable sources than the first two, and for the About panel to list none:
the list is here. Each feed was checked on 2026-12-11 to answer HTTP 200, to parse as RSS or
Atom, and to be open to automated readers by its site's robots.txt (docs/VERSIONS.md). Only
titles, links and dates are read.

| Source | What is read | Address |
|---|---|---|
| OpenRouter | the public list of models: names, context sizes, prices | https://openrouter.ai/api/v1/models (terms: https://openrouter.ai/terms) |
| Hacker News, through the Algolia search API | titles and links of stories about AI models | https://hn.algolia.com/api |
| OpenAI news | headlines | https://openai.com/news/rss.xml |
| Google DeepMind blog | headlines | https://deepmind.google/blog/rss.xml |
| Google, The Keyword: AI | headlines | https://blog.google/innovation-and-ai/technology/ai/rss/ |
| Hugging Face blog | headlines | https://huggingface.co/blog/feed.xml |
| Mistral AI news | headlines | https://mistral.ai/news/rss |
| Microsoft Research blog | headlines | https://www.microsoft.com/en-us/research/feed/ |
| The Verge: AI | headlines | https://www.theverge.com/rss/ai-artificial-intelligence/index.xml |
| Ars Technica: AI | headlines | https://arstechnica.com/ai/feed/ |
| TechCrunch: AI | headlines | https://techcrunch.com/category/artificial-intelligence/feed/ |
| WIRED: AI | headlines | https://www.wired.com/feed/tag/ai/latest/rss |

## Software

The libraries Modelora is built with, and their licences, are listed in `docs/VERSIONS.md`.
