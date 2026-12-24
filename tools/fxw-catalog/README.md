# Fuji X Weekly recipe catalog

Builds `data/fxw-catalog.json`, a local, offline-searchable catalog of film-simulation
recipes from [Fuji X Weekly](https://fujixweekly.com), for FujiLit. It uses plain Node 22
with built-in `fetch` and has no dependencies.

## Attribution and use

- This catalog is for **personal use** inside FujiLit.
- Every recipe links to its original post (`url`, plus `sources[]` for reposts and older versions).
  Show the credit ("Fuji X Weekly · Ritchie Roesch") and a "View original" link wherever a recipe appears.
- Full articles are **never republished**. The catalog stores only:
  - the camera settings
  - a ≤200-character excerpt
  - image URLs that point at the original site (not copies)
  - a token-count keyword map that is used for search

  It never stores the article text.
- Only Fuji X Weekly is included. filmsimrecipes.com is deliberately excluded because its terms
  forbid it. film.recipes was tried and then dropped at the user's request.

## Build / update

```sh
node tools/fxw-catalog/build.mjs              # incremental: only posts newer than the last build
node tools/fxw-catalog/build.mjs --full       # re-crawl everything (needed after changing parse/tags/looks/dedupe)
node tools/fxw-catalog/build.mjs --limit 20   # stop after 20 new recipes (testing)
node tools/fxw-catalog/collections.mjs        # rebuild only data/fxw-collections.json
```

- **Source.** The crawler uses `https://public-api.wordpress.com/rest/v1.1/sites/fujixweekly.com/posts/`,
  because the site's own wp-json returns 401.
- **Politeness.** It sends one request at a time, about 1.1 s apart, with User-Agent `FujiLit-catalog/1.0`.
  A full crawl is about 20 requests (roughly 1961 posts) and takes under a minute.
- **Incremental runs.** These stop paging at `newestPostDate` from the meta file and skip any ids already present
  (including `duplicateIds`). A `--limit` run marks the meta `complete: false`, so the next run walks the whole
  archive again.

### Outputs (`data/`)

| file | contents |
|---|---|
| `fxw-catalog.json` | `Recipe[]`, newest first |
| `fxw-catalog.meta.json` | `builtAt`, `count`, `duplicatesMerged`, `merges[]`, `avgImages`, `candidates`, `failureRate`, `failures[] {id,title,url,reason}`, `reviewDuplicates[]`, per-source crawl state |
| `fxw-collections.json` | `{ builtAt, shelfSize, collections: [{id, title, subtitle, rule, total, recipeIds[]}] }` |

### Record shape

```jsonc
{
  "id": "fxw-58658",                    // "fxw-<WordPress post ID>"
  "source": "Fuji X Weekly", "author": "Ritchie Roesch", "sourceUrl": "https://fujixweekly.com",
  "recipeBy": "Hiroshi Fujiwara",       // only when the title credits a guest creator ("… Recipe by X")
  "sources": [{ "name", "author", "url", "title", "date" }],   // kept post first, then merged older versions
  "duplicateIds": ["fxw-..."],          // only on merged records
  "name": "Kodak Gold 200", "fullTitle": "...", "url": "https://fujixweekly.com/...", "date": "ISO-8601",
  "sensor": "X-Trans V",                // X-Trans V|IV|III|II|I | Bayer | GFX | null
  "cameras": ["X-T5", "X-H2", ...],
  "image": "https://...",               // = images[0].src
  "images": [{ "src", "thumb", "width", "height", "alt" }],   // ≤12; src ≤~1600px, thumb ~600px
  "excerpt": "≤200 chars",
  "lookSummary": "Very warm, vivid color with soft highlights and strong grain, built on Classic Chrome",
  "recipe": { "filmSim", "monoWC", "monoMG", "grainRoughness", "grainSize", "colorChrome", "colorChromeFxBlue",
              "wbMode", "kelvin", "wbRed", "wbBlue", "dynamicRange", "dRangePriority", "highlight", "shadow",
              "color", "sharpness", "highIsoNR", "clarity", "iso", "exposureComp" },
  "tags": ["warm", "kodak", "summer", "classic chrome", "x-trans v"],
  "keywords": { "beach": 4, "golden": 3, ... }   // whole-post token counts (top 80), search only
}
```

Values use FujiLit's vocabulary (see `xe5-studio/API.md`). For example, `"Classic Neg."`, `"Provia/Standard"`,
`"Acros+R"`, `Off/Weak/Strong`, `DR-Auto/DR100/DR200/DR400`, and `Kelvin` WB with a numeric `kelvin`.
Numeric fields are numbers, and half steps are kept. `iso` and `exposureComp` are free text.
Any field may be `null`. For example, X-Trans III recipes have no clarity or Color Chrome FX Blue.

## Files

| file | role |
|---|---|
| `build.mjs` | crawler, then parse, de-duplicate, and write the catalog, meta and collections |
| `sources.mjs` | source config (Fuji X Weekly) |
| `parse.mjs` | HTML to lines, settings-block detection, value normalisers, title, sensor and camera detection, images |
| `tags.mjs` | **tag rule table** (look, scene and activity tags) |
| `looks.mjs` | `lookSummary()` and `warmth()`, both deterministic and settings-only |
| `dedupe.mjs` | settings fingerprint and version merging |
| `collections.mjs` | "Browse Sims" shelves |
| `text.mjs` | shared tokenizer, stemmer and stop-word lists |
| `search.mjs` | search function plus CLI |
| `*.test.mjs`, `fixtures/` | tests (real post JSON in `fixtures/`) |

Run the tests with `cd tools/fxw-catalog && node --test`, or from the repo root with
`node --test tools/fxw-catalog/parse.test.mjs tools/fxw-catalog/search.test.mjs`.

## Parsing

1. Strip `<figure>` blocks. Lines from `<figcaption>`, and lines shaped like "Title – Place – Fujifilm X…",
   become captions, which are kept apart from the prose.
2. A **settings block** is a run of at least 5 consecutive known `Label: value` lines. Label variants
   handled: `Sharpening`, `Noise Reduction`, `Color Chrome Effect Blue`, `Toning`, `Monochromatic Color`,
   `Grain`, `Highlight & Shadow`, `Tone Curve`, `D-Range Priority`, `Hightlight`, and others.
3. The film sim comes from `Film Simulation:` or from the **unlabeled line just above the block**, as in older posts
   (for example "Classic Negative" or "Acros (Acros+Y, Acros+R, Acros+G)").
4. These posts are skipped: no block, non-Fujifilm brands, multi-recipe roundups.
   A post with recipe labels but no parseable block counts as a failure and is listed in the meta file.
5. Sensor comes from the title first ("X-Trans IV & V" gives the newest, "Fifth-Generation" gives V), then the camera models
   in the title, then the camera models in the "compatible with…" prose, then WP tags, then the settings themselves
   (Reala Ace or Nostalgic Neg. means V).

## De-duplication

- **Same settings.** The fingerprint covers `filmSim, grainRoughness, grainSize, colorChrome, colorChromeFxBlue, wbMode,
  kelvin, wbRed, wbBlue, dynamicRange, highlight, shadow, color, sharpness, highIsoNR, clarity`.
  It needs at least 9 non-null fields. Matching records are the same recipe.
- **Versions.** Records count as reposts of one recipe when all of these hold:
  - Their names match once `v2`/`v3`/"Recipe" are stripped.
  - They have the same film sim, the same sensor and the same "generation" (which of clarity, CC FX Blue and Color Chrome exist).
  - They were published more than 3 days apart. A v1 and v2 posted together are kept as a deliberate pair.

  The same name on a different sensor or generation (for example an X-T30 post and an X-T4 post) is kept, because it is a separate variant.
- **Merging.** The **newest** post is kept. Older posts are appended to `sources[]` and their ids go to `duplicateIds`.
  Photos are merged (up to 12). Tags are unioned only for identical-settings merges. For version merges the newest post's
  tags win, because the older settings differ and are dropped (the old post stays linked in `sources`).
  Names one letter apart are only flagged in `reviewDuplicates`.

## Tags

The rules are a small table in `tags.mjs`. Each rule matches on the title, on text (title plus intro prose, or 2 or more caption hits),
or on the settings. Examples:

- An Acros, Monochrome or Sepia film sim gives `b&w`.
- Kelvin ≤ 4000 with a red shift, red−blue ≥ 5, Kelvin ≥ 6300, or Shade WB gives `warm`.
- Kelvin ≤ 4000 without a red shift, blue−red ≥ 4, or Fluorescent WB gives `cool`.
- highlight+shadow ≥ 3 gives `high-contrast`, and ≤ −2 gives `low-contrast`.
- Title words Portra/Gold/Ektar/Kodachrome/Tri-X/… give `kodak`.
- Eterna gives `cinematic`. Nostalgic Neg. gives `vintage`.
- Scene and activity tags: snow, winter, ski/snowboard, beach, summer, night, street, portrait, travel, landscape, indoor,
  autumn, spring, video.

When both tags of a pair end up set (warm and cool, or high-contrast and low-contrast), the settings decide.
Every record is also tagged with its film sim and its sensor.

## Search

```sh
node tools/fxw-catalog/search.mjs snowboarding --xe5
node tools/fxw-catalog/search.mjs "warm kodak" --limit 10 --sensor "X-Trans IV" --json
```

```js
import { search, loadCatalog } from "./tools/fxw-catalog/search.mjs";
const res = search(loadCatalog(), "tokyo neon night", { limit: 20, sensor: "xe5" });
// { query, groups:[{label, corrected, terms}], closest, missing:[...], total, results:[Recipe + {score, matched}] }
```

`sensor: "xe5"` means X-Trans V plus X-Trans IV, because IV recipes also work on V. `search()` is pure:
no I/O, no globals except a per-catalog index cache.

### Search algorithm (mirror this in the C# backend)

1. **Tokenize** (`text.mjs`):
   - Lowercase the query and straighten quotes.
   - Split on anything other than `a-z0-9&+`.
   - Stem: `ies→y`; drop a final `s` when the word is longer than 4 letters and doesn't end in ss, us or is.
2. **Pre-pass on the raw query**:
   - Camera models (`x100v`, `x-t5`) become `cam:x100v`.
   - `dr400`/`dr-auto` become the predicate `@dr:DR400`.
   - `x-trans iv` becomes `@sensor:X-Trans IV`.
   - `black and white` becomes `b&w`.
3. Drop stop words (including "like" and "but"). Then match the **longest `CONCEPTS` key** greedily, up to 4 tokens
   (for example "golden hour", "classic chrome", "film noir", "fall foliage").
4. Each query word or phrase becomes a **group** of weighted expansions:
   - The word itself has weight 1.0. A phrase's own words also count, except generic site words like "film".
   - Concept synonyms have weight 0.6.
   - Settings predicates (`@warm @cool @hicon @locon @faded @vibrant @bw @green @sim:<Film Sim> @simprefix:Acros`)
     have weight 1.0.
   - A word not in the vocabulary (all record tokens plus concept keys) gets two extra kinds of expansion:
     - **Fuzzy matching.** Edit distance (OSA) ≤ 1 for 5–7 letters, ≤ 2 for 8+. The nearest word is used, ties go to the one with the higher
       document frequency, and the weight is 0.9 at distance 1 and 0.75 at distance 2. If the nearest word is a concept key, its expansions are added too.
     - **Prefix matching.** Up to 5 vocabulary words that start with it, at weight 0.6.
5. **Field score** for one term on one record:
   - name 6, otherwise full title 4
   - plus tag or film sim token 4
   - plus excerpt 2, otherwise body keyword `1 + min(1.5, ln(count))`
   - camera term: 5 if listed in `cameras`, otherwise 2 if the model's sensor equals the record's
   - predicate: 5 if true
   - multi-word expansions are substring-matched on name, title and excerpt
6. **Group score** = the best expansion score (weight × field score), plus 0.3 × the sum of the other hits, capped at 2 × best.
7. **Record score** = Σ group scores × (0.4 + 0.6 × groupsMatched / groups),
   plus a phrase bonus when the whole query (two or more words) appears in the name (+10), title (+6) or excerpt (+3),
   plus a recency boost of 0 to 1, linear over the catalog's date range. Ties go to the newer post.
8. **Never empty.** If nothing scores, retry with loose fuzzy matching (distance 3, 2-letter prefixes). If that still finds nothing,
   return the newest recipes. In both cases set `closest: true`, and the UI shows "closest matches".
9. **`missing`** lists the groups that matched no record. The backend sends just those words to the live
   WordPress.com search (`.../posts/?search=<words>`) and merges the results below the catalog hits.

## Collections

`collections.mjs` contains `SHELVES`, a list of `{id, title, subtitle, rule}`. A rule can use
`query` (ranked with `search()`), `tagsAny`, `tagsAll`, `sensor`, and `sort: "date"`. Each shelf keeps the top 24 recipes.
Recipes that match the tags but are not ranked by the query are appended newest first.

Shelves: Snow & Mountains, Night & Neon, Warm Kodak looks, Black & White, Summer & Beach,
Moody & Cinematic, Vintage & Faded, Portraits, Made for your X-E5, New this week (newest).

## Loading from the backend

- Read `data/fxw-catalog.json`, a JSON array of the records above, newest first and camelCase.
- Shelves come from `data/fxw-collections.json`, where `recipeIds` reference the record `id`s.
- Records are keyed by string `id`. Resolve old links through `duplicateIds`.
- `search()` returns `{query, groups, closest, missing, total, results}` with no paging. If the API needs
  `terms/page/hasMore` (see `xe5-studio/API.md`), map `groups[].terms` to `terms` and slice `results` for pages.
