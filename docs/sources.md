# Recipe sources for FujiLit (beyond Fuji X Weekly)

Researched 2026-11-30. Each site got between 1 and about 13 read-only GET requests, no login. Most sites got 3–7; filmsimrecipes.com got about 13. The User-Agent was a plain one with no personal info. Ranked with extra weight on **sample photos per recipe** for the photo-first "Browse Sims" catalog.

## Ranked table

| # | Source | Recipes | Access | Settings format | X-Trans V / X-E5 | Photos per recipe | Image display | Terms / robots | Rec. |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **film.recipes** (Justin Gould), https://film.recipes | ~325 public posts (categories: Classic Neg 77, Classic Chrome 72, Eterna 46, EBB 36, Monotone 28, Pro Neg 26, Astia 22, others). The app says "800+", but the extra ones are app-only (🔒) | **WordPress.com public API, the same one FujiLit already uses for FXW:** `https://public-api.wordpress.com/rest/v1.1/sites/film.recipes/posts/?search=…` (found=328). Also `/wp-json/wp/v2/posts`, `/feed/`, `sitemap.xml` | Very parseable: a `<table class="recipe-settings">` of label/value rows (see sample A). Uses U+2011 non-breaking hyphens for minus signs, so normalise them | Yes. Posts say "X-Trans IV and V". 102 posts match "X-Trans V". X-E5 isn't named, but it is X-Trans V | **Very high:** a featured image plus a "Sample Photos" section with about 25–90 unique photos (includes user galleries) | Hotlink OK (no referer block, tested 200/206). `i0.wp.com/film.recipes/...?w=600` gives resized thumbnails from the Jetpack CDN. Image `src` values in `content` are **relative** (`/wp-content/uploads/...`), so prefix the host. Sample galleries include **reader-submitted photos** (each photographer owns theirs) | robots allows all except `/wp-admin/`. I only scanned homepage links for a terms page and found none; full terms not verified. Skip the 🔒 app-only teasers. Credit and link back. Fetch on demand only | **Include now** |
| 2 | **FilmSim Recipes**, https://filmsimrecipes.com | 162 recipes (custom post type `portfolio`) | **WP REST JSON with structured ACF fields:** `https://filmsimrecipes.com/wp-json/wp/v2/portfolio?search=…&per_page=…`. Images via `/wp-json/wp/v2/media?include=ids` | **Fully structured** `acf` object (sample B), with `camera_model`, `author`, `pro` flag, `image`, `gallery[]` | Strong. In a sample of 100: X100VI 45, X100V 15, X-T5 12, **X-E5 10**, X-T30 II/III, X-M5, X-T50, X-H2, X-S20 | **High:** cover plus about 8 gallery photos on average (7.8) | Technically hotlinkable (206, no referer check). But the terms forbid bulk copying, so hotlink or keep a short-lived cache. **Don't build a persistent local mirror** | robots allows the API. Terms §05: "may not copy, scrape, resell or republish it without written permission"; §08 bans "Scrape, crawl or bulk-download recipes, photographs". The terms do allow shooting with any recipe. Skip `pro: true` items (5 of 100) | **Ask permission first (blocker).** Best data quality, but the terms ban scraping and republishing without written permission. Email the owner. Until a yes, at most link out to it |
| 3 | **Fuji X Weekly** (baseline, already integrated) | 400+ | WP.com public API (already used) | Plain "Label: value" block | Yes | About 8–28 inline photos | Hotlink OK through `i0.wp.com` (tested 200) | Already in use | Keep |
| 4 | **Kevin Mullins**, https://www.kevinmullinsphotography.co.uk/fujifilm-recipes-jpeg-setting | Dozens: blog category "Fujifilm Recipes", 20 per page, more than one page (some posts are articles, not recipes) | **Squarespace JSON:** `https://www.kevinmullinsphotography.co.uk/blog?category=Fujifilm+Recipes&format=json` (paged with `offset`). RSS via `?format=rss` | Free text and tables in the post `body` HTML. Format varies, so it needs a forgiving parser. Some posts hold several recipes | States "X-Trans I–V & GFX". Many posts reference X-T5/X100VI | About 8–19 per post | Squarespace CDN, hotlink OK (206) | robots.txt lists AI crawlers by name; I read only the first 25 lines, so the rules for `*` were **not verified**. The page says "All recipes are free", but that says nothing about republishing them. Attribute and link back | **Later**: needs a heuristic parser |
| 5 | **Fujifilm official "X-E5 x FS RECIPE" stories**, https://www.fujifilm-x.com/en-gb/stories/x-e5-x-fs-recipe-ben-savage/ (also Davide Gazzotti, Mia Moran) | Small: roughly 3–6 articles with about 3 recipes each, so about 10–20 recipes | HTML only, from a hand-curated URL list. The site is WordPress, but `wp/v2/posts?search=recipe` returned 0 (stories are probably a custom post type; not verified) | Clean uppercase `LABEL:` / value lines (sample C). Includes D Range Priority and Tone Curve | **Made on the X-E5**, so X-Trans V | Many large photos per article (~90 upload URLs on the page, including site chrome; about 10+ per recipe) | CDN `fujifilm-x.b-cdn.net`, hotlink OK (206) | robots allows (crawl-delay for some bots). Fujifilm copyright on the photos, so hotlink rather than redistribute | **Later**: curated "official" shelf, a static list of about 15 recipes |
| 6 | **open-fuji-recipes** (GitHub), https://github.com/matthieurobin/open-fuji-recipes | 204 (X-Trans III: 122, X-Trans IV: 82) | Raw JSON-ish JS: `https://raw.githubusercontent.com/matthieurobin/open-fuji-recipes/master/src/stores/data/recipes.js` | Structured (`film, grain, ccfx, ccfxb, wb, wbr, wbb, dr, h-tone, s-tone, color, sharp, clarity, nr, ev, sensor, creator`) | **No X-Trans V.** Last pushed 2021 | **None** | n/a | **No license**, so all rights reserved by default | **Skip** (or a one-time IV-era seed with permission) |
| 7 | **quiode/fujifilm-recipes** (GitHub), https://github.com/quiode/fujifilm-recipes | 14 (all Fuji X Weekly recipes, so they duplicate the baseline) | `.FP1` X RAW Studio XML through raw.githubusercontent | Structured XML (`<FilmSimulation>Classic</FilmSimulation>`, `<WBShiftR>`, …). Profiles made on an X-T50 | X-Trans V | None | n/a | MIT | **Later**: handy as an `.FP1` import/export format reference more than as content |
| 8 | **Reddit** (r/fujifilm, r/FujiXWeekly, …) | Thousands of posts, unstructured | **Blocked without auth:** `www.reddit.com/…/search.json` returned **403**; `old.reddit.com` redirects to login. robots.txt is `Disallow: /` for `*` | Free text, inconsistent | Mixed | Varies (i.redd.it) | User images; rights belong to the posters | Needs a registered OAuth app under the Data API terms. Per third-party guides (redditinc.com refused the fetch, so not verified at the source): the free tier is non-commercial only, **100 queries/min per OAuth client** averaged over 10 min, about 10/min unauthenticated (and we got a 403 here). Guides say new apps now need Reddit's approval. The Public Content Policy (linked from robots.txt) restricts reuse | **Skip** |
| 9 | **Google Sheet "Fujifilm Film Simulation Recipes Database"** (H-P Chavaz), https://docs.google.com/spreadsheets/d/11PvZ7rOnwmbz5VylVIvzOuWwEa83c0DweAlBwJ2pZJc/ | Unknown. The first tab is a cover page that says "Most recent entry: 2024-05-05" | CSV export works (`/export?format=csv`, plus `&gid=` for other tabs) | Tabular | Likely little X-Trans V | None | n/a | No stated license | **Skip** (stale, no photos) |
| 10 | **Thomas Fitzgerald**, https://blog.thomasfitzgeraldphotography.com | No recipe collection found. The blog (Squarespace) "Film Simulation" tag has only 2 Lightroom posts. A "Process Recipe" tag exists but wasn't opened | Squarespace `?format=json` | n/a | n/a | n/a | n/a | Not checked | **Skip** (not verified in depth) |
| 11 | **Shutter Groove**, https://www.shuttergroove.com/fujifilm-film-simulation-recipes/ | Claims 85+ (X-Trans IV & V) | WordPress (has `/feed/`, so the WP REST API is likely; not tested) | Not inspected | IV & V (per the site) | The index page had 57 images | Not tested | Not checked | **Later**: worth a closer look; same WP pattern as #1 |
| 12 | Small app-backed sites: **fujirecipes.io** (39 recipes), **x-alchemy.app**, **fujixrecipe.com**, **xere.my** (personal, has `feed.xml`) | 5–40 each | JS-rendered SPAs (no images in the HTML) or small sites; only the homepage was probed | Not inspected | Mostly IV/V | Unknown | Not tested | Not checked | **Skip for now** |

Not found or not public: `fujirecipes.com`, `filmrecipes.app`, `fujifilmrecipes.com`, `fujirecipes.app` (no response). `filmsimulations.com` serves an empty JS shell. I didn't investigate the FujiStyle, Color X, Simulated Film and Fuji Pic apps beyond one web search, which found no public data source. A web search for other Ritchie Roesch sites found none; not verified beyond that.

## Sample settings blocks

**A. film.recipes** (HTML table inside `content`):
```html
<table class="recipe-settings"><tbody>
<tr><td>Film Simulation</td><td>Acros Yellow Filter</td></tr>
<tr><td>Grain Effect</td><td>Off</td></tr>
<tr><td>White Balance</td><td>Auto, 0 Red, &#8209;9 Blue</td></tr>
<tr><td>Dynamic Range</td><td>DR400</td></tr>
<tr><td>Highlights</td><td>1</td></tr> <tr><td>Shadows</td><td>2</td></tr>
<tr><td>Sharpness</td><td>1</td></tr> <tr><td>ISO N.R.</td><td>&#8209;4</td></tr>
<tr><td>Clarity</td><td>2</td></tr> <tr><td>EV Comp.</td><td>0</td></tr>
```
Parse it by stripping tags, turning `</td><td>` into `: `, and decoding `&#8209;` to `-`. The existing "Label: value" parser can then handle it. WP.com tags (e.g. "Bright Conditions", "Monotone") and categories are useful as catalog filters.

**B. filmsimrecipes.com** (`acf` in `/wp-json/wp/v2/portfolio`):
```json
{"film_simulation":"Classic Chrome","grain_effect":"Off","color_chrome_effect":"Strong",
 "color_chrome_fx_blue":"Weak","smooth_skin_effect":"Off","white_balance":"6900K, +6 Red, -4 Blue",
 "dynamic_range":"DR200","highlight":"-1","shadow":"-0.5","color":"+3","sharpness":"-1",
 "noise_reduction":"-3","clarity":"-2","exposure_compensation":"-1/3 to +1/3",
 "camera_model":"X-T30 III","author":"Flavia Padros","d_range_priority":"Off",
 "image":232512,"gallery":[232513,232514,232515,232516],"pro":false}
```

**C. Fujifilm X Stories** (text after stripping tags):
```
FILM SIMULATION: CLASSIC CHROME / GRAIN EFFECT: STRONG, LARGE / COLOR CHROME EFFECT: WEAK /
COLOR CHROME FX BLUE: WEAK / WHITE BALANCE: AUTO/ R 3, B-3 / DYNAMIC RANGE: DR100 /
D RANGE PRIORITY: OFF / TONE CURVE: H -2, S +1 / COLOR: +4 / SHARPNESS: -2 / HIGH ISO NR: -4 / CLARITY: 0
```

## Notes

- **Easiest win:** film.recipes uses the same WP.com endpoint shape as FXW, so it is mostly a second site slug plus a table-to-lines pre-pass. It also has the richest photo sets of any source.
- **Images:** every source tested served images to a foreign Referer (no hotlink protection). For both WP sites, prefer the Jetpack/Photon `i0.wp.com/<host>/<path>?w=<px>` URLs for sized thumbnails. Keep any local cache short-lived (an HTTP cache), not a permanent mirror, and always show creator and source links. That matters most for FilmSim Recipes, whose terms forbid bulk download. Ask the owner before using it at all.
- **Normalisation:** sources disagree on names (`Classic` vs `Classic Chrome`, `ISO N.R.` vs `HIGH ISO NR` vs `noise_reduction`, `Highlights`/`highlight`/`H-tone`). Build one alias map.
- **Etiquette:** fetch only on user search or open, page with small `number`/`per_page` values, cache responses for a few hours, and keep a plain identifying UA.
