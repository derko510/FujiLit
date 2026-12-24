# FujiLit — product and UX design

For the agents building it. `API.md` is the backend contract; section 9 lists what this design adds. Product name is **FujiLit**. Code keeps the `XE5Studio` namespace and `xe5-studio` folder.

**UI builders, before editing any UI file:** load the `frontend-design:frontend-design` skill, and read `%USERPROFILE%\.claude\skills\impeccable\reference\craft-floor.md` and `reference\operate.md` (this app is Operate mode). Do not run impeccable's `scripts/impeccable` launcher; read the files directly.

Already built (do not restart): backend in `Program.cs`, `Camera/`, `Codec/`, `Fxw/` (live search with typo correction, `matchedOn`, `closestMatches`), `Library/`, `SelfTest/`; UI shell in `wwwroot/` (`index.html`, `styles.css`, `app.js` with Camera, Library, write-confirm sheet, demo data); `tools/fxw-catalog` (crawler, parser, de-dupe, look summaries, shelves) with its output in `FujiLit\data\` (`fxw-catalog.json`, 362 sims today, and `fxw-collections.json`); `ios/`. Fuji X Weekly is the only source. The shell's Apple-blue look is replaced by section 7; its working behaviour is kept.

## 1. Concept and the gate

FujiLit is a shop window for film simulations ("sims") for the owner's Fujifilm X-E5: he browses or searches a photo catalog pulled from Fuji X Weekly, opens a sim like a product, and adds it to his Camera bag. Loading the bag onto the camera is the checkout: it shows what each slot will become, writes over USB, and ends on "Loaded". It looks like it came from Fujifilm's world, moves like an Apple app, and reads like a shop, not a settings tool.

### Gate 0: the base idea works (before any polish)

1. Browse, or search "snowboarding": real sims appear with photos.
2. Open one: its photos, name and details show.
3. **Add to Camera**: it lands in the Camera bag against a slot.
4. **Load onto camera**: a review shows what changes. With `--mock` the write completes and reads back. On the real X-E5 the final button is not pressed without the owner's OK.

Rules that keep it true: search has focus at launch; every step works by keyboard alone; shelves, feed, animations, the connection card and drag and drop are extra routes, never the only one; nothing waits on an image or an animation; if the catalog is not built yet, live search still completes the gate.

## 2. Facts the design rests on

Measured against the WordPress.com API on 2026-11-30:

| Finding | Consequence |
|---|---|
| `search=snowboarding` returns 0 posts; `snow` 100, `winter` 116 | Collections and search need expansion and typo correction (already in `Fxw/`) |
| The catalog build scanned 1,961 Fuji X Weekly posts and kept 362 sims, each with up to 12 photos | The local catalog is the store's stock: a few hundred sims, a few thousand photos, growing with each refresh |
| One live request of 100 posts takes about 4.5 s and 2.5 MB | Browsing and search-as-you-type run on the local catalog; live search is the fallback |
| Photo URLs on `i0.wp.com` accept `w=640` (68 KB instead of 150 KB) | Tiles use sized thumbs through `/api/img` |
| Older posts have no `Film Simulation:` prefix | Parser fallback (covered by `SelfTest`) |

## 3. Fujifilm world

Surveyed, then chosen deliberately. Boldness is spent in one place: **film-stock colour and edge print.** Everything else is quiet.

| Source in Fujifilm's world | What FujiLit takes | Why |
|---|---|---|
| Film box end flaps (the tab slid into a camera's memo holder); the colour families of Velvia, Provia, Superia, Acros, Pro 400H | **Stock tab:** every film simulation has a two-colour tab and a short code (7.3). It is the product "brand chip" on every sim | Lets a normal person recognise a family of looks by colour, as on a shop shelf |
| The film rebate and its edge print | **Rebate strip:** a black strip under product photos, printed in amber with the stock tab and film-simulation name | Frames photos in their own medium; it is the store's shelf label |
| Machined top plate: engraved numerals, the red index dot | The engraved **scale** inside Recipe details; a **red index dot** that marks where the camera is set (slot in use, slot being loaded) | Literal mapping to how the camera shows a setting |
| Camera menus: the C1 to C7 bank, film-sim icon codes, condensed capitals | The edge voice (condensed capitals) for codes; slots in camera order | He recognises his camera's vocabulary, as a secondary label |
| Aluminium and leatherette | Two grounds: "plate" for window chrome, "body" for content; flat colour with a machined edge line, no textures | Material by colour and edge, not imitation |
| Knurling | One use: a fine diagonal hatch on things you can grab (drag handles, sheet grabber) | A texture that means something |
| Slides on a lightbox | The light theme's content ground | Photos judged against neutral |
| Fuji X Weekly's recipe posts | Only the settings, the photos and the credit. Settings listed in the order the posts use | Familiar, and respectful of the source |
| Contact-sheet frame numbers, sprocket holes, slide mounts, canisters, instax frames | Not used (instax frames are in section 12) | They would be decoration, or a second bold idea |

Not chosen as the bold place: "the slot bank as a camera dial". A tool costume on a working screen makes controls stranger and slower.

Guardrails: no Fujifilm logo, wordmark or packaging artwork. Stock tabs are original colour pairs that evoke a family. Every sim page is FujiLit's own layout; no article text is reproduced, only settings, photos, our own one-line look description, and a quiet credit with a link.

## 4. Structure

| Place | What it is | Was |
|---|---|---|
| **Browse Sims** (home) | The store: search on top, a featured sim, shelves, then an endless photo feed | Discover |
| **Sim page** | The product page | inspector |
| **Camera bag** | The cart: up to 7 sims, each against a slot; "Load onto camera" is the checkout | Send sheet |
| **My Sims** | The one library, one nav item. Tabs: **Favorites** (the default; keeps its "On your camera" strip at the top), **From my camera**, **Backups**. No "All" (review round 2, P1-2) | Library + Favorites |
| **My Camera** | Your camera's slots (1 to 4, 6 or 7 by body: `slotCount`) as a shelf of what is loaded now | Camera |

Navigation is three items (Browse Sims, My Sims, My Camera) plus the Bag button. **My Sims always opens on its Favorites tab** (`#/my-sims?show=favorites`); its count is the number of favorites and its accessible name says so ("My Sims, 8 favorites"). There is no separate Favorites nav item: the Favorites tab, labelled as such, is the way in. **One "keep" idea (review P1-3):** the heart is the only way to keep a sim. There is no separate Save button anywhere (tiles, cards, sim page, menus, import footer); the old `saved` tag is migrated to favorites once, on first launch after the change. Search's "My Sims" group lists the same set the Favorites filter shows.

Words: "sim" not "recipe" in headings and buttons; "Slot 3" first with "C3" as the secondary label; "Load onto camera", "Add to Camera", the heart ("Add to Favorites" / "In Favorites" as its accessible name). One wording for the keep action everywhere: the toasts are "Added to Favorites" and "Removed from Favorites", both with **Undo**. Before any camera has connected, copy says "your camera" and names no slot count. Technical words (dynamic range, X-Trans, clarity) live only inside "Recipe details".

Browse Sims has two modes, switched by a segmented control at the top right of the content: **Store** (featured sim, shelves, then the feed) and **Feed** (nothing but the endless photo grid).

Routes (hash, state preserved): `#/browse`, `#/feed`, `#/browse?q=moody+forest`, `#/shelf/snow-mountains`, `#/sim/<id>`, `#/my-sims` (with `?show=favorites|camera|backups`; the parameter is `show`), `#/my-camera`, `#/bag`. `#/favorites` redirects to `#/my-sims?show=favorites`. The search field shows the query only on `#/browse?q=`. (Route and tag names here are the proposal from the review; packages A, B and D confirm them before building.)

### 4.1 Desktop window, 1280×820 (minimum 960×640)

```
+--------------------------------------------------------------------------------------+
| [#] FUJILIT        [  Search sims: try "snowboarding"        Ctrl K ]  [Bag 2] _ [] X |  title bar 40
+-------------+------------------------------------------------------------------------+
|             | +--------------------------------------------------------------------+ |
| > Browse    | |                                                                    | |
|   Sims      | |        featured photo (never wider than its pixels, <= 420 tall)    | |
|   My Sims 12| |  Snow & Mountains                                                  | |
|   My Camera | |  Vintage Bronze                    [ Add to Camera ]  (heart)      | |
|             | +--------------------------------------------------------------------+ |
|             | Snow & Mountains                                        See all  <  >  |
|             | +--------+ +--------+ +--------+ +--------+ +--------+ +----           |
|             | | photo  | | photo  | | photo  | | photo  | | photo  | | pho           |
|             | +--------+ +--------+ +--------+ +--------+ +--------+ +----           |
|             | |[NC] CLASSIC NEG.  | |[CC] CLASSIC CHROME| ...   rebate strips        |
|             | Vintage    Thommy's   Kodak      ...                                   |
|             | Bronze     Ektachrome Vericolor                                        |
|             | Warm, deep shadows    Cool, clean colour                               |
|             | Made for your X-E5                                      See all  <  >  |
|             | ...                                                                    |
|             | Keep browsing                                                          |
|             | +-----+ +-------+ +-----+ +-------+     masonry feed, 4 columns,       |
|             | |     | |       | |     | |       |     loads forever                  |
| . X-E5      | |     | +-------+ |     | |       |                                    |
+-------------+------------------------------------------------------------------------+
```

- Title bar and sidebar are one continuous plate colour, an L around the content. One hairline separates plate from content. No separate toolbar row.
- Search lives in the title bar and is the only search field on desktop. Typing replaces the store with results in the same feed grid; clearing it brings the store back.
- **Bag** button sits left of the window buttons with a count; it opens the Camera bag as a 400px drawer from the right.

### 4.2 Sim page and Camera bag (desktop)

```
+- < Back ------------------------------------------------------- Sim page -----------+
| +------------------------------------------+   Thommy's Ektachrome                  |
| |                                          |   Cool, clean colour with crisp        |
| |          large photo                     |   contrast.                            |
| |                                          |   [CC] CLASSIC CHROME                  |
| +------------------------------------------+   (check) Works on your X-E5           |
| [ph] [ph] [ph] [ph] [ph] [ph]  >               [   Add to Camera   ]  (heart)       |
|                                                Recipe by Ritchie Roesch ·           |
| v Recipe details                               Fuji X Weekly      View original     |
|   Highlight  ..|.:..  +1    Grain  Weak, Small                                      |
|   Shadow     ...:|.   -1    White balance 3200K  R+7 B-8                            |
| More like this                                                                      |
| +-----+ +-------+ +-----+ +-------+    (the feed, filtered to similar looks)        |
+-------------------------------------------------------------------------------------+

+---------------- Camera bag ---------------+
| 3 sims to load                            |
| ::  Slot 3  C3   [ph] Thommy's Ektachrome |
|     replaces [ph] Kodak ultramax 400    x |
| ::  Slot 5  C5   [ph] Vintage Bronze      |
|     replaces [ph] Warm Film             x |
| ::  Slot 6  C6   [ph] Kentmere Pan 400    |
|     replaces [ph] Rainny Day            x |
| Slots 1, 2, 4 and 7 stay as they are.     |
|                                           |
| [          Load onto camera             ] |
+-------------------------------------------+
```

### 4.3 Window chrome (WebView2 host)

- **The app draws its own title bar**, 40px, plate colour, with a 1px lighter line on its top edge and a hairline below. The system title bar is hidden; the host keeps Windows 11 rounded corners, shadow, 6px resize borders and Snap.
- Left: 16px app mark and "FUJILIT" in the edge voice. Centre: the search field, 360 to 520px wide, 28px tall. Right: Bag button, then minimise, maximise or restore, close.
- Window buttons behave natively: 46×40 each, 10px glyphs with 1px strokes, hover `--fill`, close hovers `#c42b1c` with a white glyph. Double-click on the bar maximises. Hovering maximise shows Snap Layouts (host returns `HTMAXBUTTON` for that rectangle).
- Drag region: the bar except the field and buttons (`app-region: drag` with WebView2 non-client region support; the host verifies it and otherwise handles a `mousedown` message with `ReleaseCapture` and `WM_NCLBUTTONDOWN`).
- Inactive window: bar text and glyphs drop to `--label-3`.
- In a plain browser the window buttons are hidden (`window.chrome?.webview` is absent).
- No web tells: no text cursor on labels, no browser context menu, no overscroll bounce, no dragging of images except sim drag; "View original" opens the default browser.

**App icon:** one 35mm frame seen flat: a black rebate rectangle with 2px corners, the frame window split on the diagonal into deep green and orange (the Classic Neg. stock pair), and a red index dot centred above. At 16px: black frame, two-colour window, dot. Never Fujifilm's logo or lettering.

**First launch:** the window opens on Browse Sims with the caret in search: plate and body painted within 300ms, no splash, no sign-in, no tour. If the catalog is still being built, the top of the store shows "Stocking the shelves… 120 sims so far" with a thin progress line, shelves fill as they become available, and search works live meanwhile. If the camera is connected, the connection card rises (8.1).

### 4.4 Phone, about 430

```
+--------------------------+  +--------------------------+  +--------------------------+
| Browse Sims        Bag 2 |  | <               (heart)  |  | Camera bag               |
| [ Search sims          ] |  | +----------------------+ |  | 3 sims to load           |
| +----------------------+ |  | |     large photo      | |  | :: Slot 3 C3             |
| |   featured photo     | |  | |     (swipe)          | |  |    [ph] Thommy's Ekta..  |
| |   Vintage Bronze     | |  | +----------------------+ |  |    replaces Kodak ult..  |
| +----------------------+ |  |  o o o o o               |  | :: Slot 5 C5             |
| Snow & Mountains  See all|  | Thommy's Ektachrome      |  |    [ph] Vintage Bronze   |
| +------+ +------+ +---   |  | Cool, clean colour with  |  |    replaces Warm Film    |
| | ph   | | ph   | | p    |  | crisp contrast.          |  |                          |
| +------+ +------+ +---   |  | [CC] CLASSIC CHROME      |  | Slots 1, 2, 4, 6 and 7   |
| Keep browsing            |  | Works on your X-E5       |  | stay as they are.        |
| +---------+ +---------+  |  | v Recipe details         |  |                          |
| |  photo  | |  photo  |  |  | More like this           |  +--------------------------+
| | name    | |         |  |  +--------------------------+  | [  Load onto camera   ]  |
+--------------------------+  | [    Add to Camera     ] |  +--------------------------+
| Browse  My Sims  Camera  |  +--------------------------+
+--------------------------+
```

Below 720px: large title in content; search field under it; plate-coloured tab bar; shelves scroll by touch; the feed is 2 columns with the sim name always visible at the bottom of each tile; the sim page is a pushed screen with a swipeable gallery and a pinned **Add to Camera**; the bag is its own screen; sheets rise from the bottom.

## 5. Key flows

### A. Browse or search, open, add, load (the gate)
1. Scroll the store, or type "snowboarding". Click a photo.
2. The sim page zooms open from the tile. **Add to Camera**. A "+1" flies to the Bag button; HUD "Added to Camera bag". Whenever the bag was empty before the add, the drawer opens by itself to show where it went.
3. In the bag, **Load onto camera**. The review sheet opens.
4. **Load 1 sim**. Progress, then "Loaded".

From a feed tile the hover "+" does step 2 without opening the page: with an empty bag that is three clicks from photo to loaded ("+", Load onto camera, Load 1 sim).

### B. The bag and the load (checkout)
- **Adding.** A sim takes the lowest-numbered slot not already in the bag and not the slot currently in use on the camera; if all are taken, HUD "Your Camera bag is full. Remove a sim to add another." The bag holds at most 7 and survives restarts.
- **Arranging.** Drag rows by the knurled handle to change which slot each sim takes; or click the slot label for the slot picker. Each row shows what it replaces: the slot's current name (verbatim) and its photo when the slot matches a catalog sim.
- **Review sheet** ("Load onto camera"): one row per slot, "Slot 3: Kodak ultramax 400 becomes Thommy's Ektachrome", each expandable to the setting-by-setting diff (scales). Above the button: "Your current slots are backed up to My Sims first, so you can put them back."
- **By hand.** Settings FujiLit cannot write are skipped and listed: "2 settings to set on the camera yourself after loading" with the slot, setting and value.
- **Commit.** **Load 3 sims** is the only filled red button in the app, never default-focused; Enter does not trigger it. Every write to the camera is named and confirmed by a click: new sims through this review sheet, and restores (Undo, Put back) through a small confirm popover that names the slot, "Put "Warm Film" back on Slot 5?" with **Put back** and **Cancel**. Nothing writes automatically. If the camera is not connected the button reads "Connect your X-E5 to load" and is disabled; the bag keeps its contents.
- **Progress.** The slot strip shows; the red index dot steps to each slot as it is written and read back: "Loading Slot 3…".
- **Loaded.** Each written tile turns over to show its new photo, in order. "Loaded. 3 sims are on your X-E5." **Done**, **See My Camera**, **Undo**. The bag empties. If anything was skipped the by-hand checklist follows.
- **Problems.** A slot that reads back differently: "Slot 3 was loaded, but 2 settings read back differently." with expected and actual, **Keep it**, **Put back "Kodak ultramax 400"**. Unplugged mid-load: "The camera disconnected while loading Slot 5. Slot 3 is done; Slot 5 may be partly changed. Reconnect to check. Your previous slots are safe in My Sims under Backups." Refused: "The camera didn't accept Slot 5. Nothing in that slot changed." plus the backend `error`.

### C. Keep for later (one library)
The **heart** on a tile, shelf card or sim page adds the sim to Favorites in My Sims at once; the heart fills; HUD "Added to Favorites" with **Undo**. Tapping it again removes it. That is the only keep action (no Save button).

### C2. Swap one slot (review P1-4)
"Swap into…" on a favorite picks one slot and opens a review that lists **only that slot**. If other sims are waiting in the Camera bag, a quiet line says "1 other sim is waiting in your Camera bag" and they are not written. Cancel removes what the swap staged. "Swap all" is replaced by **Plan all 7 slots** (the body's `slotCount`), which opens the Bag drawer with one row per slot; there is no separate planning mode, and no "Assign to…", "Review swap" or "Done planning" words: the bag is the one place to choose a slot for a sim.

### D. Plug in the camera
The connection card rises (8.1). **Read my camera** fills My Camera: the body's slots (`slotCount`) as a shelf, each with its name as the tile's large text, the film name on the rebate strip and, when its settings match a catalog sim exactly, that sim's photo and a link to its page. A slot with no exact match shows the **nearest** catalog sim's photo (`nearestSimId` / `nearest` from `/api/camera/slots`) captioned "Close to Kodak Ultramax 400" when `nearestScore` ≥ 0.5, else "Nearest in the catalog: …"; a slot with nothing close (`nearestSimId` null) shows the stock-colour tile. Backups collapse to one row per set with a single **Put back…** that opens a chooser.

### Copy for states

| State | Copy |
|---|---|
| Search placeholder | "Search sims: try "snowboarding"" |
| Searching live | "Searching Fuji X Weekly…" with skeleton tiles |
| Corrected | "Showing sims for snowboarding." |
| Closest matches | "No exact match for "moody green forest". Here are the closest sims." |
| Nothing at all | "Nothing came back for "xqzv". Try a film name like "Portra", or a scene like "night"." plus example chips, then the feed continues below |
| Fuji X Weekly unreachable, catalog present | nothing shown; the store works from the catalog |
| Unreachable, no catalog | "Can't reach Fuji X Weekly. Check your internet connection, then try again." **Try again** |
| End of feed | "That's the whole catalog: 362 sims." (the number is `total` from the API) **Back to top** **Shuffle** |
| No photo for a sim | Stock-colour tile with the code large and the sim name; on the sim page: "No sample photos for this sim yet." |
| Photo fails to load | Same stock-colour tile; no error text |
| Bag empty | "Your Camera bag is empty. Add up to 7 sims, then load them onto your X-E5 in one go." **Browse Sims** |
| My Sims empty | "Nothing here yet. Tap the heart on any sim to keep it here." **Browse Sims** |
| Camera without slots over USB (`state: "unsupported"`) | "Your X-T3 is connected, but it doesn't support custom slots over USB." (uses `displayName`) then "You can still browse sims and set them on the camera by hand." No Load button |
| My Camera, no camera | "Connect your X-E5 to see what's on it." then the steps from `CameraMessages.NotFound`; the last read stays visible, labelled "As of 28 Nov" |
| Service not running | "FujiLit's service isn't running. Close FujiLit and open it again." |
| Sim with missing settings | Tag "Some settings missing". In details: "FujiLit couldn't read 3 settings for this sim: White Balance, Grain, Clarity. Check them in the original." Add to Camera is disabled with that reason; the heart works |
| Made for another camera | "Made for older cameras. It may not look the same on your X-E5." Add to Camera still works |

## 6. Browsing and search

### 6.1 The store

- **Featured sim:** the collection name, sim name, **Add to Camera** and the heart, over or beside one photo. Chosen from the season's collection, rotating daily and deterministically. The backend sends the sim's **widest landscape photo** and rotates only among sims whose photo is 1600 px or wider when there are 3 or more, else 1200 px or wider (review P1-5); `w`/`h` are that photo's pixels. The UI never draws the hero wider than `w`: at most 420px tall, and when `w` < 1200 it uses a two-column hero (photo at natural size beside the name and actions).
- **Shelves** (horizontal, in this order; a shelf with fewer than 4 sims is hidden):

| Shelf | Source |
|---|---|
| On your camera now | slots from the last read (only when read); built by the UI |
| The season's shelf first: Snow & Mountains (Dec to Mar), Summer & Beach (Jun to Aug) | `fxw-collections.json` |
| Made for X-E5 | the `x-e5` collection (X-Trans V, newest first) |
| New this week | the `new` collection |
| Night & Neon, Warm Kodak looks, Black & White, Moody & Cinematic, Vintage & Faded, Portraits, and the rest | every other collection, in file order |

Shelf ids, titles and subtitles come from `tools/fxw-catalog/collections.mjs`; the subtitle shows under the title in caption size. New shelves are added there, not in the UI.

- Each shelf: title (UI 20/600) with **See all** and two chevron buttons at the right; cards scroll with snap; mouse wheel scrolls the page, not the shelf; Shift+wheel and trackpad scroll the shelf; chevrons page by the visible width (320ms `--spring`).
- **Keep browsing:** the endless feed (6.2) starts under the last shelf.

### 6.2 The feed (endless grid)

Used for Keep browsing, search results, **See all** for a shelf, My Sims, and More like this.

- **Layout:** masonry, as many columns of at least 240px as fit: 4 at 1280, 2 or 3 at 960, always 2 on phone (minimum 160px); gap 12 (8 on phone). Each tile's box is sized from `w` and `h` before the image loads, so nothing jumps.
- **Paging:** 30 items per page from `/api/feed`; the next page is requested when the viewport is within 1.5 screens of the end; one request at a time; 8 skeleton tiles show at the end while loading; on failure a quiet row "Couldn't load more. **Try again**".
- **Two kinds of grid.** Keep browsing, Feed mode and More like this are **per photo**: many photos of the catalog, interleaved so that no sim repeats within any 30 consecutive tiles (when the pool has fewer than 30 sims, as evenly spaced as possible) and neighbours differ in film simulation where possible. Search results, See all for a shelf, and My Sims are **per sim**: one tile per sim, showing its best-matching or first photo, in rank order. Order is fixed by `seed` so going back shows the same grid. **Shuffle** makes a new seed.
- **Item source.** The feed component takes a source function `next(cursor) -> { items, nextCursor }`. The default calls `/api/feed`; My Sims and My Camera pass a local source built from the library and slots, so camera saves and backups appear in the same grid.
- **Tile:** one photo, radius 2. Hover (desktop): a scrim over the bottom third with the sim name and stock tab at left and two 28px round buttons at right, the **heart** and **+** (Add to Camera). Phone: name and stock tab always shown on the scrim; actions are in the long-press menu and on the sim page. Favorited sims show a small filled heart at top right.
- **The "+"** adds to the bag: a 24px copy of the tile flies along an arc to the Bag button (420ms `--spring`), the count ticks, HUD "Added to Camera bag". With reduced motion the count simply changes.
- **Opening:** click or Enter opens the sim page as a zoom from the tile (View Transitions when available, otherwise the tile's rectangle scales to the page in 280ms `--spring`). The feed stays mounted underneath. Back, Esc or the Back button returns to the same scroll position and the same tile, focused.
- **Performance:** only tiles within 2 screens of the viewport stay in the DOM (positions are absolute and known, so recycling is exact); images use `loading="lazy"`, `decoding="async"`, and `/api/img` thumbs at the column width times device pixel ratio; scrolling never waits for an image; item metadata for everything loaded stays in memory (it is small; the whole catalog is a few thousand photos) and only the DOM is recycled, so scrolling back up needs no request.
- **Placeholders:** each tile paints its `color` (the photo's average) at once, then a 32px-wide copy from `/api/img` scaled up with a 12px CSS blur, then the real thumb fading in over 200ms. If the tiny copy has not arrived when the thumb has, it is skipped.
- **End:** the end-of-catalog line, then nothing more is requested.

### 6.3 Search

An open field: any words, any order, typos allowed ("moody green forest", "kodak gold", "classic chrome dr400", "snowbording").

- **As you type:** debounce 250ms; minimum 2 characters; each request aborts the previous one; results replace the store in the same feed grid, and the old content dims to 60% if a request runs longer than 150ms. Enter searches at once. Esc clears and returns to the store at its old scroll position.
- **Dropdown under the field** (Spotlight-style, while focused): Recent searches (last 8 that led to an opened or saved sim, each removable, plus Clear); matching My Sims; matching camera slots; Try (snowboarding, night, beach, portrait, b&w, warm, kodak gold, moody forest); actions ("Open Camera bag", "Read my camera"). Arrows and Enter work; the first row is always "Search sims for "…"".
- **Why it matched:** shown under the sim name on result tiles (always visible in search results), at most two hints from `matchedOn`:

| `matchedOn` | Shown as |
|---|---|
| `name`, `name:partial` | Name matches |
| `word:kodak` | Mentions "kodak" |
| `caption:snow` | Photo caption mentions "snow" |
| `filmSim:Classic Chrome` | Classic Chrome look |
| a recognised setting | Uses DR400 |
| `synonym:snow` | Related to "snow" |
| `fuzzy:a→b` | Read "snowbording" as "snowboarding" |
| `closest:…` | Closest match |
| anything else | not shown |

- **Never a dead end:** closest matches when `closestMatches` is true; otherwise the "Nothing came back" line, the examples, and the ordinary feed below.
- **Filters** (one quiet row above results): "Works on my X-E5" (on by default), film-simulation stock tabs with counts, sort by Best match or Newest.

### 6.4 Keyboard

| Key | Action |
|---|---|
| Ctrl+K or `/` | Focus search |
| Down from search, then arrows | Move through tiles |
| Enter | Open the sim page |
| A | Add the focused or open sim to the Camera bag |
| F | Add it to Favorites (heart); S is retired (proposal, package A confirms) |
| B | Open the Camera bag |
| O | View the original post |
| Left, Right (sim page) | Previous, next photo |
| Esc, Alt+Left | Back: close sheet, drawer, sim page, then clear search |

Letter keys are inactive while typing in a field. The final Load button needs a click, or Tab then Space.

## 7. Visual design system

### 7.1 Direction and check

Fujifilm's world on every surface; Apple's interaction model (section 8); a shop's clarity. Photos are the hero and the only large colour. Operate mode: controls are standard and the brand lives in the stock and edge-print system plus precise details.

| First plan | Check | Revision |
|---|---|---|
| Keep the Apple shell (blue, vibrancy) and add film colours | The Mac default for any app; the brief pins Fujifilm | Plate and body grounds; green and red from the camera and film world; no translucency |
| Camera-body costume: leather, brushed metal, dial controls | Tool costume slows a working screen | Flat material colours, a machined edge line, dial language only for measurements |
| Cream "film nostalgia" ground with a serif | The generic warm template; nothing in Fujifilm's world is cream | Neutral grounds so photo colour reads true |
| Monospace edge print | Mono as costume | A condensed DIN-style sans, the lineage of dial engraving |
| Store as rows of rounded product cards with prices-style badges | The e-commerce template | Square-cornered photos on rebate strips for shelves; a bare masonry of photos for the feed |

Theme scene: The owner at his desk the evening before a trip, judging the colour of sample photos. Both themes are untinted neutrals. The app follows the Windows setting: **Black body** (dark) and **Silver body** (light).

### 7.2 Colour tokens

Existing token names are kept so shell CSS keeps working; values change, new tokens are added.

| Token | Black body | Silver body | Use |
|---|---|---|---|
| `--plate` (new) | `#232524` | `#d9dbd9` | title bar, sidebar, tab bar, slot tiles |
| `--plate-edge` (new) | `rgba(255,255,255,.08)` | `rgba(255,255,255,.7)` | 1px top edge of plate surfaces |
| `--window` | `#161716` | `#f3f4f3` | content ground |
| `--grouped` | `#1d1f1e` | `#e9ebe9` | drawers, grouped lists |
| `--cell` | `#272928` | `#ffffff` | inputs, popovers, sheets, cards that float |
| `--label` | `#ecece8` | `#1a1b1a` | text |
| `--label-2` | `#a9aba6` | `#5c5f5b` | secondary text |
| `--label-3` | `#7f827d` | `#6b6e69` | hints; never under 12px |
| `--hairline` | `rgba(255,255,255,.10)` | `rgba(0,0,0,.14)` | 1px rules |
| `--fill`, `--fill-2` | `rgba(255,255,255,.07)`, `.12` | `rgba(0,0,0,.06)`, `.10` | fields, hovers |
| `--accent` | `#35c27a` | `#0a7d45` | "yes, keep": Add to Camera, the filled heart, selection, focus, links, connected |
| `--on-accent` | `#0b0b0a` | `#ffffff` | text on filled green |
| `--red` | fill `#d93a34`, text `#ff6b61` | `#c1272d` | the index dot; the Load commit; errors, remove |
| `--orange` | `#f2b33d` | `#9a5b00` | caution tags only |
| `--rebate` (new) | `#0b0b0a` | `#0b0b0a` | rebate strip, HUD; black in both themes |
| `--edgeprint` (new) | `#e8b04a` | `#e8b04a` | print on the rebate |
| `--engrave` (new) | `#8d908a` | `#7a7d78` | scale ticks, slot codes |
| `--scrim` (new) | `linear-gradient(to top, rgba(0,0,0,.6), transparent)` | same | bottom third of a photo carrying text |
| `--shadow-float` | `0 12px 32px rgba(0,0,0,.5), 0 2px 6px rgba(0,0,0,.3)` | `0 12px 32px rgba(0,0,0,.18), 0 2px 6px rgba(0,0,0,.08)` | things that float |

Remove: translucent `--sidebar` and `--toolbar`, every `backdrop-filter`, the radial gradients on `.app`, `--font-num`, the `--key-face` gradient, the blue accent.

Rules: green means yes or keep. Red means the camera's index or a commit to the camera (and failure). Amber means "do this by hand". Stock colours appear only on stock tabs and no-photo tiles. At most one filled green and one filled red button on a screen.

### 7.3 Stock tabs

A film is marked by its **film badge** (`FujiLit.components.stock.badge(filmSim, opts)`, or `FujiLit.filmBadge` with a plain fallback): a slim pill, 22px tall, fully rounded, holding an 8×12 two-colour swatch (main colour with the band as its right third, radius 2, hairline ring) and the short film name in the edge voice at 12/14, e.g. VELVIA, CLASSIC NEG., ACROS+R (the data's `label`: the camera menu's wording, trimmed of the alt name). On surfaces it takes `--cell` with a hairline; over photos it uses `overlay` (dark `rgba(11,11,10,.8)`, light ink); in dense rows (search, bag, lists) it is compact at 18px. Beside an already printed name, or on a rebate strip, the swatch alone (`stock.tab()`) is used. Large form (no-photo tile): the tile is the main colour, the band runs down the right 12%, the short name at 28/34. The letter codes below stay in the data for lookups but are never printed.

| Film simulation | Code | Main | Band |
|---|---|---|---|
| Provia/Standard | STD | `#1f5fae` | `#d9dde2` |
| Velvia/Vivid | V | `#7a1f6b` | `#1d8f4e` |
| Astia/Soft | S | `#b9677b` | `#9fb7c9` |
| Classic Chrome | CC | `#56666d` | `#b89a6a` |
| Reala Ace | RA | `#1f7f86` | `#e3c36b` |
| Pro Neg. Hi | NH | `#9b5a3c` | `#3f5f73` |
| Pro Neg. Std | NS | `#8f7a6b` | `#55707d` |
| Classic Neg. | NC | `#1f5c4f` | `#d9722e` |
| Nostalgic Neg. | NN | `#b87a1f` | `#5f3f2c` |
| Eterna/Cinema | E | `#3f5f66` | `#a79b7f` |
| Eterna Bleach Bypass | EB | `#6f7d7f` | `#c6c0b0` |
| Acros (+Ye, +R, +G) | A | `#1c1c1c` | `#d0d0cc`, or the filter colour `#d8c24a`, `#b8463c`, `#4f8a50` |
| Monochrome (+Ye, +R, +G) | M | `#3a3a3a` | `#bdbdb8`, or the filter colour |
| Sepia | SP | `#8a623c` | `#e0c79c` |

This table replaces `FILM_COLORS` in `app.js` and is exported on the bridge.

### 7.4 Type

| Voice | Stack | Used for |
|---|---|---|
| **UI** | `"Segoe UI Variable Text", "Segoe UI", -apple-system, "SF Pro Text", system-ui, sans-serif` (Display optical size at 20px and up) | everything a person reads or presses |
| **Edge** | `"Bahnschrift", "DIN Condensed", "Barlow Condensed", sans-serif`; `font-stretch: 75%`; weight 600; capitals; tracking 0.06em | marks only: stock codes, film-simulation names, slot codes (C3), the app name |

Bahnschrift ships with Windows and DIN Condensed with iOS; both descend from the DIN lettering of engraved dials, so no font download is needed. The edge voice is never a sentence, never a button, never longer than about 24 characters.

| Role | Voice | Token | Size / line | Weight |
|---|---|---|---|---|
| Sim name on the sim page, large titles | UI | `--text-large` | 28 / 34 | 700, −0.02em |
| Shelf title, sheet title | UI | `--text-title` | 20 / 24 | 600, −0.01em |
| Look description (sim page), 40px button labels | UI | `--text-lead` | 15 / 22 | 400 |
| Card and tile name | UI | `--text-name` | 14 / 20 | 600 |
| Body, values | UI | `--text-body` | 14 / 20 (phone 16 / 22) | 400; values 500, `tabular-nums`, true minus "−" |
| Caption, hints, credit | UI | `--text-caption` | 12 / 16 | 400 |
| Film-simulation name, slot code | Edge | `--text-edge` | 12 / 14 on strips and rows; `--text-lead` on the sim page; `--text-title` for the code on a slot tile | 600 |

Only these sizes, always through the tokens in `styles.css` (review round 3, P2-6). 13, 16 and 18 are off the scale: 13 becomes 12 (captions, codes) or 14 (body), 16 and 18 become 15 or 20. The one 16 is phone body, which `--text-body` sets. One set of font variables (`--font-ui`, `--font-display`, `--font-edge`), defined once in `styles.css`; packages never redefine them. UI voice is sentence case. Left-aligned; centred text only in whole-screen empty states, the connection card and the Loaded moment.

### 7.5 Space, radius, elevation, browser surfaces

- **Spacing:** 4, 8, 12, 16, 24, 32, 48. Content gutter 32 (20 under 1040, 16 phone). Shelf to shelf 40; shelf title to cards 12; more space above a title than below.
- **Radius by role:** photos, rebate strips, stock tabs 2; controls and chips 5; slot tiles 5; grouped lists and bag rows 8; popovers, sheets, drawers 12; connection card 16; round icon buttons on photos are circles.
- **Elevation:** flat; `--shadow-float` only on things that float. No hover lift or zoom on photos.
- **Edges:** plate surfaces carry `--plate-edge` on top and a hairline below. That is the only material effect.
- **Browser surfaces:** `::selection` is `--accent` at 30%; `caret-color: var(--accent)`; thin scrollbars with `scrollbar-color: var(--fill-2) transparent`, hidden on shelves; focus ring 2px `--accent` with 2px offset; chrome text is not selectable, sim names and values are.

### 7.6 Components and states

Every interactive component has default, hover, focus, active, disabled, loading and error; below is what is specific.

**Title bar.** 4.3. Search field: `--fill`, radius 5, 12px icon, "Ctrl K" hint at right in `--label-3`; focus widens it to 520px (200ms) with the accent ring and opens the dropdown (`--cell`, radius 12, `--shadow-float`, rows 34px, group captions in `--label-3`). Bag button: 30px, bag icon plus count in a 16px green circle; count ticks with a 1.15 scale pulse (180ms); empty bag shows no circle.

**Sidebar** (200px plate; 64px icon rail under 1040; tab bar under 720). Items 32px, radius 5, 18px icon, 13px label. Hover `--fill`. Current: `--fill-2`, weight 600, and a 6px red index dot at the row's left edge. Foot: camera status ("X-E5" with green dot, "No camera" in `--label-3`, "Reading…" with spinner, amber dot with "X-E5, wrong USB mode" (the remembered body's name, else "Camera") or "Camera in use", "X-T3, no USB slots" for a body without slots, amber "Demo mode" tag); clicking it reopens the connection card. Tab bar: 56px plus safe area, plate, 22px icon over a 12px label; the current tab has its label at 700 and a 28×3 `--label` bar on the bar's top edge (no dot: on a phone a dot reads as a notification). The phone demo strip is `--demo-strip-h` tall (24px in demo, else 0); anything pinned to the bottom pads by it.

**Featured sim.** Photo radius 2, drawn no wider than its `w` and at most 420px tall (6.1); when `w` < 1200 a two-column hero: photo at natural size, name and actions beside it on `--window`. Over a full-width photo, `--scrim` over the bottom 45% and on it, bottom left: collection name (UI 13/600, white at 80%), sim name (28/700, white), stock tab; bottom right: **Add to Camera** (filled green, 36px) and the heart (white round button). Whole photo opens the sim page. Loading: `color` placeholder. Phone: 4:3, buttons hidden (they are on the sim page).

**Shelf card** (the product card). 220px wide; photo 3:2 with radius 2 on top; rebate strip 22px beneath (stock tab at left, film-simulation name in `--edgeprint`); then at 8px the sim name (one line) and the look description (caption, `--label-2`, one line).
- Hover: two round 28px buttons appear at the photo's bottom right (the heart, **+**); 120ms. Focus: 2px accent outline around photo and strip. In Favorites: a filled heart at top right. In bag: the "+" becomes a check and the slot code shows beside it.
- Skeleton: `--fill` photo, black strip without print, two bars; opacity pulses 1 to .6 over 1.2s.

**Feed tile.** 6.2. Skeleton tiles use varied heights from a fixed list so the masonry looks real. No-photo tile: the large stock form with the sim name beneath the code.

**Sim page.** FujiLit's own layout; nothing resembles a blog post.
- Opens over the feed as a full-content page on `--window` with a 48px header: Back (chevron icon and "Back"), and on phone the heart at the right.
- Left column (58%): the gallery. Large photo, `object-fit: contain` on a `--rebate` black field with a fixed 3:2 box; rebate strip beneath it (stock tab, film-simulation name, and "3 of 8" at the right in edge print); thumbnails 72×48, radius 2, gap 8, current with a 2px `--label` outline; arrows and swipe change photo with a 160ms cross-fade. Up to 12 photos (what the catalog keeps).
- Right column (42%, sticky): sim name; the one-line look description; stock tab with the film-simulation name; "Works on your X-E5" with a green check (or the older-cameras line in `--label-2`); **Add to Camera** (filled green, 40px, full width of the column minus the heart) and the heart (40px round hairline button); then the credit row in caption size: "Recipe by Ritchie Roesch · Fuji X Weekly" and a **View original** link with an external-link icon that opens the browser. Quiet: `--label-2`, one line, no logo, no badge.
- **Recipe details:** collapsed by default, a disclosure row "Recipe details" with a chevron; open state is remembered. Inside, two grouped lists in the order the source lists settings: Look (Film simulation, Grain effect, Color chrome effect, Color chrome FX blue, White balance with red and blue shift scales, Dynamic range) and Tone (Highlight, Shadow, Color, Sharpness, High ISO NR, Clarity as scales), then Shooting (ISO, Exposure compensation). A "Copy settings" plain button.
- **More like this:** the feed with `filter=like:<id>`, starting under the details.
- States: loading (photo `color`, text as bars); in bag ("In Camera bag, Slot 3" with **Change** and **Remove**); saved; missing settings; no photos.
- Phone: gallery full width with page dots; **Add to Camera** pinned in a 64px plate bar at the bottom.

**The engraved scale** (inside Recipe details and the review diff).
- Track 132px (160px in the review), 16px tall. Ticks 1px, `--engrave`: whole steps 8px tall, half steps 5px, zero 12px tall and 1.5px wide. Marker 3×14 `--label`, radius 1. Value at right in a 36px column with explicit sign.
- Ranges: Highlight and Shadow −2 to +4 by 0.5; Color, Sharpness, High ISO NR −4 to +4; Clarity −5 to +5; WB shifts −9 to +9.
- Diff mode: hollow marker at the current value, filled `--red` marker at the new value with a 4px red dot above it, a 1px `--red` rule at 40% between.
- States: no value ("Not read yet"); unverified (dashed outline, amber tag); can't be written (hollow amber marker, "Set on camera" tag).
- `role="img"`, label such as "Highlight +1.5, range −2 to +4".

**Slot tile and slot strip.** Tile: 44×44 (40 in rows), radius 5, `--plate` with `--plate-edge`; shows the slot's photo when known, else the slot code engraved in `--engrave`. Label beneath: "Slot 3" (UI 12/600) and "C3" (edge, `--label-3`). Strip: seven tiles, gap 8. The red index dot sits above the tile in use; hovering or arrowing moves a second, hollow dot. Disabled at 45% with no camera.

**Camera bag** (drawer 400px on `--grouped`, hairline left; own screen on phone).
- Header "Camera bag" and "3 sims to load". Rows 76px, radius 8, `--cell`: knurled drag handle; "Slot 3" with "C3"; 48×32 photo and sim name; second line "replaces" with a 24×16 photo and the current slot name (verbatim); remove button (x) at right.
- Dragging a row: it lifts with `--shadow-float`, others slide (200ms `--ease`); on drop the slot labels renumber. Keyboard: focus the handle, Space to lift, arrows to move, Space to drop.
- Footer: the "stay as they are" line, then **Load onto camera** (filled green, 40px, full width). States: empty (copy in section 5), no camera (button disabled with the connect line), slot data stale ("Checking your camera…" then continues), full.

**Review sheet and Loaded moment.** 8.2 and flow B. The final button is the filled red one. Loaded: each slot tile turns over on its vertical axis (rotateY, 320ms `--spring`, 90ms apart) to show the new photo, then a green check draws beside "Loaded." (240ms). This is the app's one celebratory moment.

**My Camera.** Seven slots as one shelf of large cards in slot order: photo 3:2 (or the stock tile), rebate strip, then "Slot 3" with "C3", the slot name verbatim (`white-space: pre`: "Portra  800" keeps two spaces, "ALPINE NEGATIVE" keeps capitals), and one of: "Same as Kodak Ultramax 400 in the catalog" (link, `matchSimId`), "Close to Kodak Ultramax 400" (link, `nearestSimId`; say "Close to" only when `nearestScore` ≥ 0.5, otherwise "Nearest in the catalog: …"), the heart (Add to Favorites), or a filled heart. The slot in use carries the red index dot and "In use". Reading: tiles fill left to right with the dot stepping. Header: "X-E5", firmware, "read 2 min ago", **Read my camera**. Selecting a slot opens its page in the sim-page layout.

**My Sims.** The feed grid with a segmented control: Favorites (the default; its "On your camera" strip on top), From my camera, Backups. No "All". Backups are grouped by date ("Before loading, 30 Nov") with **Put back on camera**.

**Buttons.** 30px (36 featured, 40 sim page and bag, 44 phone), radius 5, UI `--text-body`/500 (`--text-lead` at 40px), sentence case. Filled green: Add to Camera, Load onto camera (opens the review). Filled red: the final Load only. Default: `--cell` with hairline. Plain: text in `--accent`. Round photo buttons: 28px, `rgba(0,0,0,.55)` with a white icon; the "+" turns green on hover. Disabled 45%. Loading: spinner replaces the label, width held.

**Tags.** 18px, radius 3, UI 12/500 (`--text-caption`); amber tint with a full hairline border for "Set on camera", "Unverified", "Some settings missing". No one-sided coloured bars anywhere, including the existing diff table.

**Empty and error states.** Inline and left-aligned where content would be; a centred block with a 48px line icon for whole-screen states. No illustrations except the camera drawing.

### 7.7 Icons and the camera drawing

Inline SVG, 18px (22 in the tab bar), 1.6 stroke, round joins, `currentColor`. Needed beyond the existing set: browse (frame with a magnifier), bag, plus, bookmark, bookmark-check, external-link, drag handle is the knurl pattern not an icon, shuffle, window minimise, maximise, restore, close.

Camera drawing (connection card, My Camera empty state): an authored line drawing, 168×96, of a generic body from the front, chosen by `bodyStyle` from `/api/camera`: **rangefinder** (flat top plate, viewfinder window at top left: X-E, X-Pro, X-M, GFX 50R; also the default when `bodyStyle` is null), **slr** (centre viewfinder hump over the lens: X-T, X-H, X-S, most GFX), **fixed-lens** (rangefinder plate with a short fixed lens and no mount ring: X100, GFX100RF). Top plate with two dials and a shutter button, lens ring. 1.5px lines in `--label`, plate filled `--plate`, body band one step darker, one red index dot on the front dial. No lettering, no logo, not a tracing of any one model.

### 7.8 Never

- No Fujifilm logo, wordmark or box artwork. No sprocket holes, leather or metal textures.
- No article text from the source; nothing that looks like an embedded post.
- No blue. No translucent or blurred chrome. The only blurs: the photo placeholder, and a backdrop blur behind modal surfaces at the user's request: the connection card's own backdrop (8.1; review P2-12), the Import chooser and review, and the scrim behind sheets. No gradients except `--scrim`.
- No rounded photo corners beyond 2px. No boxes or shadows around tiles or cards. No hover lift or zoom.
- No monospace. No edge voice on buttons or sentences. No label above a heading.
- No middle-dot meta strings, with one exception the user asked for: the credit row. No arrow or emoji characters as icons.
- No stock colour on chrome. No amber outside the three tags and edge print.
- No technical term outside Recipe details and the review diff.
- No fade-and-slide-up entrances, no bounce, no page-load choreography.
- No size, radius or colour that is not in this section.

### 7.9 Words (review round 3, P2-7)

Four words carry the product. Each keeps one name from the button, through the HUD, to the result.

| Word | Means | Say | Never |
|---|---|---|---|
| **Favorite** | A sim kept with the heart. It lives in My Sims, on the Favorites tab | "Add to Favorites", "Added to Favorites", "Removed from Favorites" | "Saved", "Saved to My Sims", "Removed from My Sims", "library", "recipe" (outside Recipe details) |
| **Camera bag** | The sims waiting to load, one per slot | Button "Add to Camera". HUD "Added to Camera bag, Slot 3" with **Open bag** (adding never opens the drawer). "Removed from Camera bag" with **Undo**. On the page: "In Camera bag, Slot 3" | "Add to Camera bag" on a button, "cart", "queue" |
| **Load** | Writing the bag onto the camera | "Load onto camera" (opens the review), "Load 2 sims" (the red button), "Loading Slot 2…", "Loaded", "Loaded 1 of 2" | "Write", "Send", "Apply", "Sync" |
| **Put back** | Returning slots to how they were, from a backup | Button, confirm title and result all say it: **Put back**, "Put back 2 slots?", "Put back". After a load the result's button is **Put back** for one slot, **Put back both** for two, **Put back all 3** for more (the HUD's own actions stay **Undo**) | "Restore", "Revert", "Roll back", "Undo" on a camera write |

Settled wording, used by every package:

- **A body with no USB slots:** "Your X-T3 can't load sims over USB. Set it by hand." Chip "X-T3, no USB slots" with a grey dot. "Doesn't support custom slots over USB" is the service's error text, shown only where that error is the message.
- **Made for another camera** (sim page, card hints, filter; packages C and D): when `fit(sim)` says it loads, the fit line is the only claim ("Works on your X-E5"). Under it, in `--label-2`: "Made for older cameras" only when the sim's sensor generation is older than the body's, otherwise "Made for other cameras" (a GFX sim on an X body, an X sim on a GFX). Generation names (X-Trans II, X-Trans V) never appear outside Recipe details. Shelf "Made for your X-E5" (the body's name) only when the body is known and takes loads, otherwise "Newest sims". The filter chip "Works on my X-E5" hides only what `fit` says cannot load.
- **Unavailable:** "<Thing> isn't available right now. <What to do>." One shape: never "is unavailable" or "not available".
- **Not found:** "That sim isn't in the catalog." and "That sim isn't in My Sims any more."
- **Voice:** FujiLit names itself; never "we". "Your camera" until a body has connected once, then "your X-E5".
- **Apostrophes:** straight (') in all UI copy, matching the service's own messages. Quotes around a search term are curly (“snow”).
- **Phone:** no drag hints where touch drag is off.

## 8. Interaction model

Apple's patterns in Fujifilm's materials. Motion tokens (review round 3, P2-4), the only ones: two easings, `--ease: cubic-bezier(.2,.8,.2,1)` for state changes and `--spring: cubic-bezier(.16,1,.3,1)` for things that arrive (fast start, long soft settle, no overshoot); three durations, `--dur-fast` 150ms (hover, press, anything leaving), `--dur-base` 220ms (state changes, HUD, popovers, list moves), `--dur-slow` 280ms (sheets, drawers, the sim-page zoom, shelf paging). The figures quoted elsewhere in this document round to these. No bezier with a value above 1, no bounce. Animate transform, opacity and clip-path, never width, height, top or bottom. Everything is interruptible and reverses from where it is.

**Pressed.** Everything that can be clicked answers the press: shared controls settle to `--press-scale` (.97) and darken a step (`--fill-2`, or `brightness(.9)` on filled buttons); window buttons and menu rows darken only. Packages get this by using the shared classes (`.btn`, `.icon-btn`, `.btn-round`, `.chip`, `.back-btn`, `.fl-seg-btn`, `.fl-popover-item`), not by restyling their own.

`prefers-reduced-motion`: opacity only. Every animation runs once and ends at once (spinners and skeletons hold still), transitions keep only opacity, and nothing scales on press.

### 8.1 Camera connection card

Modelled on the card that rises when AirPods are near an iPhone.

- **Detection.** The UI polls `GET /api/camera` every 2s while no camera is connected, every 10s while one is, and not while the window is hidden or a load is running (once immediately on focus). A failed camera call counts as an unplug.
- **Card.** At most 360×340, anchored bottom right, 24px from the window edges, `--cell` over a blurred backdrop of the card's own area (the one chrome blur, recorded in 7.8), radius 16, `--shadow-float`, no scrim; the app stays usable and the first shelf stays mostly visible at 1280. Rises 32px with opacity over 420ms `--spring`; leaves in 200ms `--ease`.
- **Connected.** Camera drawing for the body's `bodyStyle` (7.7); "`displayName` connected" (e.g. "X-T5 connected"); "Firmware 4.20" in `--label-2`; **Read my camera** (filled green, default focus), **Not now**. If the bag has sims: a third line "3 sims in your Camera bag" and the primary becomes **Open Camera bag**. When `support` is `"experimental"` or `"likely"`, one more line in `--label-2`: "First time with this camera in FujiLit. Your slots are backed up before every load."
- **No slots over USB** (`state: "unsupported"`). "`displayName` connected"; the `error` text ("This camera doesn't support custom slots over USB…"); **OK** only. No slot strip and no Read.
- **Reading.** Buttons are replaced by the slot strip (`slotCount` slots); the red dot steps Slot 1 to the last; "Reading Slot 3…". Then "7 slots read" (the real count) and **See My Camera**; the card leaves after 4s.
- **Wrong mode** (`state: "wrongMode"`). Dot in amber; "Camera found, wrong USB mode"; "On the camera set CONNECTION SETTING > PC CONNECTION MODE to USB RAW CONV./BACKUP RESTORE. Turn the camera off, plug it in, then turn it on."; **Check again**, **Not now**.
- **In use** (`state: "inUse"`). "Another program is using the camera"; "Close X RAW STUDIO or the Windows Photos import, then unplug and plug in again."; **Check again**.
- **Dismissal.** Not now, Esc, or 12s without interaction; it shrinks toward the sidebar's camera status, which reopens it. Clicking outside does not dismiss it.
- **Don't nag.** One card per plug-in. After Not now, that connection never shows it again. A reconnect within 10 minutes shows only the HUD "X-E5 connected". From the second successful read, the card offers "Read my camera every time it connects"; once ticked, connecting shows only the HUD "X-E5 connected. Reading…". The card never opens over a sheet.
- **Unplug.** HUD "Camera disconnected", 2.5s. During a load, the load's own unplugged state shows instead.

### 8.2 Patterns

| Pattern | Trigger | Spec |
|---|---|---|
| **Sim page transition** | Click or Enter on any tile or card | Zoom from the tile (View Transitions; fallback: rectangle scale, 280ms `--spring`); feed stays mounted; Back reverses to the tile |
| **Fly to bag** | Add to Camera, or "+" | 24px copy of the photo travels an arc to the Bag button, 420ms `--spring`; count pulses; HUD |
| **Bag drawer** | Bag button, B, the HUD's **Open bag** (never on add, review round 3 P2-1; hidden with the Bag button when `takesLoads()` is false) | Slides in from the right 280ms `--spring` with a 30% scrim on the content only; Esc or scrim click closes |
| **Slot picker popover** | Click a row's slot label | Anchored popover, `--cell`, radius 12, slot strip plus "Which slot?"; 180ms `--spring` from 96% scale; keys 1 to 7 |
| **Review sheet** | Load onto camera | Centred 600px dialog, radius 12, 40% scrim, rises 16px in 280ms `--spring`; phone: bottom sheet with a knurled 36×5 grabber. Diff markers animate once: 300ms, 30ms stagger |
| **HUD** | After an action | Bottom centre, 32px, `--rebate` black in both themes, white UI 13/500, radius 6, optional action in `--edgeprint`; in 220ms, holds 2.5s (5s with an action), out 160ms; a new one replaces the old. Copy: "Added to Favorites" with **Undo**, "Added to Camera bag, Slot 3" with **Open bag**, "Loaded onto camera", "Removed from Camera bag" with **Undo**, "X-E5 connected", "Camera disconnected" |
| **Search dropdown** | Ctrl+K, `/`, click | 6.3; opens 160ms; this is the command palette |
| **Context menu** | Right-click a tile, card, bag row or slot; long-press on touch | App-drawn, `--cell`, radius 8, rows 28px with shortcut hints; 120ms at the pointer. Tile: Add to Camera (A), Add to Favorites (F), View original (O), Copy settings. Slot: Add to Favorites, Rename…, Put a sim here… (adds the sim to the bag against that slot) |
| **Drag a sim** | Drag a tile or card | Preview: 96px mini photo with rebate strip and knurled edge, 4° tilt, `--shadow-float`. After 150ms the Bag button grows into a drop zone showing the slot strip (280ms `--spring`); the tile under the pointer takes the hollow dot. Drop adds the sim to the bag against that slot; it never writes to the camera. Esc or dropping elsewhere returns the preview in 200ms |
| **List transitions** | Filter, sort, reorder, remove | FLIP over 220ms `--ease`; enters fade 200ms; leaves fade 120ms; no stagger; skipped when more than 60 items change |
| **Shelf paging** | Chevrons | Scroll by the visible width, 320ms `--spring`, snap to card edges |

### 8.3 iPhone equivalents

| FujiLit on Windows | SwiftUI on iPhone |
|---|---|
| Connection card | A bottom card via `.sheet` with `.presentationDetents([.height(320)])`, triggered by ImageCaptureCore device discovery |
| Sim page zoom | `NavigationStack` push with `.navigationTransition(.zoom)` and a matched source |
| Feed | `LazyVGrid` or a custom masonry `Layout` in a `ScrollView`, paging on `.onAppear` of trailing items |
| Shelves | Horizontal `ScrollView` with `.scrollTargetBehavior(.viewAligned)` |
| Bag drawer and review | `.sheet` with `.large` detent; `interactiveDismissDisabled` while loading |
| Bag reordering | `List` with `.onMove` |
| Slot picker | `.popover` on iPad, `.sheet` with `.medium` detent on iPhone |
| HUD | A transient overlay with `.sensoryFeedback(.success)` |
| Search dropdown | `.searchable` with search suggestions |
| Context menu | `.contextMenu` |
| Tab bar, large title | `TabView`, `.navigationBarTitleDisplayMode(.large)` |

## 9. API additions

Used as is: `/api/fxw/search` (`matchedOn`, `score`, `closestMatches`, `corrections`, `source`, `terms`); `/api/codec` (`writable`, `likely`, `maxNameLength`); slots (`unknown`, `likely`); camera (`busy`, `mock`); write (`mismatches`); `Recipe.sourceUrl`, `image`, `sensor`, `iso`, `exposureCompensation`.

A **sim** is a catalog record served as `tools/fxw-catalog` stores it (`id`, `name`, `url`, `date`, `sensor`, `cameras`, `images: [{ src, thumb, width, height, alt }]`, `tags`, the look summary from `looks.mjs`, and the recipe settings), plus `worksOnXe5` and a `color` per image. The UI reads those names as they are. Feed items use the short names in the coordinator's contract (`photo`, `thumb`, `w`, `h`), mapped from `src`, `thumb`, `width`, `height`.

**Live-only results.** When the catalog is missing or has no hit, search falls back to the live API. Those results carry `simId: "live:<post id>"`, and `GET /api/sims/live:<post id>` answers from the search cache in the same shape (image sizes may be absent; the UI then uses a 3:2 box). Add to Camera and the heart work the same for them.

| Endpoint | Contract | For |
|---|---|---|
| `GET /api/feed?cursor=&seed=&filter=` | `{ items: [{ simId, photo, thumb, w, h, name, filmSim, color, matchedOn? }], nextCursor }`; 30 items; `nextCursor: null` at the end; `total` on the first page (`color`, `total` and `matchedOn` are additions to the coordinator's contract). `seed` fixes the order. `filter`: empty or `like:<simId>` gives the per-photo interleaved feed; `shelf:<id>`, `q:<text>` and `sim:<film simulation>` give one item per sim in rank order; `xe5` can be added with a comma. The response for `q:` also carries `closestMatches`, `corrections` and `terms` | the feed, search, See all, More like this |
| `GET /api/shelves` | built from `fxw-collections.json`: `{ featured: { collection, sim }, shelves: [{ id, title, subtitle, total, filter, sims: [first 12 as cards: { simId, name, look, filmSim, photo, thumb, w, h, color }] }], catalog: { ready, count, building: { done, total } } }` | the store |
| `GET /api/sims/{id}` | the sim object above | sim page |
| `GET /api/img?u=<source url>&w=<px>` | proxies and disk-caches a resized photo; only `fujixweekly.com` and its `wp.com` image hosts; long cache headers; 404 gives the client the no-photo tile | every image; never blocks |
| `look` | **Cards** (shelves, featured): 3–4 words on what sets the sim apart, strongest trait first, made by rule from the settings: "Cool, soft, fine grain", "B&W, punchy, strong grain" (review P2-8); the full sentence is the card's `lookSummary`. **Sim page and feed:** the catalog's one-line look summary (`looks.mjs`): "Warm, faded tones with soft highlights." Never from the article | cards and sim page |
| `GET /api/camera` adds | `state` (`"ready"`, `"unsupported"`, `"absent"`, `"wrongMode"`, `"inUse"`, `"busy"`); `displayName`, `generation`, `slotCount`, `bodyStyle`, `support`, `capabilities { settings, filmSims, wbModes, toneStep, filmSimDial, unavailable }` | connection card, drawing, "Works on your …" badge, editors |
| `GET /api/camera/slots` adds | `readAt`; `?cached=true`; `slotCount`, `displayName`; per slot `matchSimId` when every decoded setting equals a catalog sim, else `nearest { simId, name, filmSim, photo, thumb, w, h, color, differs, distance, sameFilmSim }` (review P1-6) | bag, My Camera |
| `GET /api/codec?model=` | model-aware writable values; empty list = the body doesn't have the setting | editors grey out values |
| q: feed and search add `livePending` | true when only catalog results came back within ~0.9 s; ask for the first page again ~1.5 s later for the merged list | search |
| `POST /api/camera/backup` | reads every slot and saves them to the library as one dated set (`tags: ["backup"]`, with `raw`); returns `{ setId, ids }` | before every load |
| Write adds | `skipped: [{ field, reason }]` (unwritable values: set by hand); `unsupported: [{ field, reason }]` (values this body can't take, not written) | by-hand list, review sheet |
| `POST /api/camera/slots/{n}/restore` | `{ backupId }` + `X-Confirm: write` | Undo, Put back |
| `POST /api/recipes` upsert | same non-null `sourceUrl` updates instead of duplicating | Favorites state |

The bag is client state (local storage); loading calls backup once, then the existing write endpoint per slot in slot order.

## 10. Build plan

Rules for all: edit only files you own; do not commit to git; do not write to the real camera.

### Phase 0: the gate, plain and working

No new visual work. Owners: the plain UI for all four steps is built by U1 inside `app.js` (a plain results list on Enter, a plain sim view, a plain bag list, and the existing confirm sheet run once per slot); U3, U5 and U6 replace those pieces later and U1 deletes the plain ones as each lands. Search on Enter and the `?q=` route belong to U1 and U3, so removing U8 never breaks search. Until the camera owner ships `POST /api/camera/backup`, the plain load backs up by reading the slots and saving them with `POST /api/recipes`. Passing proof:

| Step | Proof |
|---|---|
| Find | Typing "snowboarding" shows at least 8 sims with photos (catalog or live); "snowbording" does too |
| Open | Clicking one shows its photos, name and settings |
| Add | "Add to Camera" puts it in a bag list against a slot; the list survives a reload |
| Load | "Load onto camera" shows the changes per slot; with `--mock` it backs up, writes, reads back and reports loaded; on the real camera slots read with exact names and the final button is not pressed without the owner's OK |

### Phase 1: nine UI packages, no shared files

**Bridge** (U1 adds to the existing IIFE in `app.js` before `boot()`):

```js
window.FujiLit = {
  h, icon, toast, openSheet, closeSheet,              // existing functions, same signatures
  api,                                                // existing object, plus api.get(path, {signal}) and api.post(path, body, confirm)
  state,                                              // existing state
  route: { go(hash), back(), current(), on(fn) },     // hash router; keeps views mounted
  registerView(pattern, { render(el, params), show?(), hide?() }),
  stock(filmSim),                                     // -> { code, main, band, ink } from 7.3
  bag: { items(), add(sim, slot?), remove(simId), move(simId, slot), clear(), on(fn) },
  saved: { has(sourceUrl), toggle(sim), on(fn) },
  on(event, fn), emit(event, data),                   // 'camera', 'slots'
  components: {}                                      // each component file registers itself
};
```

**Round 2 additions (package A, Dec 2026; signatures stable).** Every "works on" and "load" statement comes from these, never from the sim's sensor generation or `worksOnXe5`:

| Bridge | Returns | Use |
|---|---|---|
| `fit(sim)` | `{ status, line, byHand, missing, known, camera, checked }`, synchronous, never throws. `status`: `"loads"` (every setting loads), `"partly"` (loads; `byHand` settings must be set on the camera, `missing` ones this body doesn't have and are left out), `"byHand"` (the body has no USB slots: `byHand` is the full checklist), `"unknown"` (no body has ever connected, the codec hasn't answered yet, or the sim has no settings: make no claim, filters let it through). Entries are `{ field, label, value, reason }`. `line` is the sentence to show ("Works on your X-S20", "Loads on your X-S20, 1 setting left out", "Your X-T3 can't load sims over USB. Set it by hand.") or null. Accepts a full sim or a feed item/card; with no recipe it checks the film simulation alone (`checked: "filmSim"`). Neutral values (Off, 0) for a setting the body lacks are dropped, as the write path does | sim page fit line and checklist, shelf title, "Works on my camera" filter, bag |
| `canLoad()` | `{ ok, state, label, reason }`: can a load start **now**. `state` is `ready`, `noLoader`, `service`, `unsupported`, `absent`, `wrongMode`, `inUse` or `busy`; `label` is the Load button's text in that state | bag footer, result sheet's "Load Slot N" |
| `takesLoads()` | `false` only for a known body with no USB slots | hide the bag, Add to Camera and "+" |
| `dismissed.has(key)`, `.set(key, { days? })`, `.clear(key)` | remembered dismissals in local storage (separate store in demo) | connection card "Not now" |
| `popover(anchor, build(close), { label, role, align, onClose })` | `{ el, close() }`: the one `.fl-popover`, fixed-positioned, Esc/outside click/scroll closes, focus returns to the anchor, arrow keys move between `.fl-popover-item`s | every popover |
| event `fit` | fires when the codec, the body or its connection state changes | re-render anything that called `fit`, `canLoad` or `takesLoads` |
| `cameraName()` | now `"camera"` until a body has connected once, so `your ${cameraName()}` reads "your camera" | all copy |

CSS: `.btn-round` (the round button on a photo), `--demo-strip-h`, and `html.bag-open` while the bag is open.

**Round 3 additions (package A, Dec 2026).**

| Bridge or CSS | What | Use |
|---|---|---|
| `demoCamera.get()`, `.set(x)`, `.on(fn)` | The one demo camera (P1-3). `set` takes a state (`ready`, `absent`, `wrongMode`, `inUse`, `busy`, `unsupported`) or a body (`X-S20`), the same words as `connection.simulate()`; demo `GET /api/camera`, slot reads, writes and the codec all answer from it. A change emits `demo:camera` and runs one camera check. No-op outside demo | The connection card's `simulate()` and Ctrl+Alt+U call `set`, and follow `on` |
| `?unplugAfter=N` | In demo, the camera goes `absent` after the Nth successful slot write, so the load's check before its next slot sees an unplug | Walk the "Camera unplugged after Slot N" card |
| `addToBag(sim)` | Adds, then HUD "Added to Camera bag, Slot N" with **Open bag**. Neither it nor `bag.add` opens the drawer | Every Add to Camera |
| Bag button | Hidden while `takesLoads()` is false | |
| `--dur-fast`, `--dur-base`, `--dur-slow`, `--press-scale` | Motion tokens (section 8) | Every transition and animation |
| `--text-edge`, `--lh-edge` | The edge voice size (7.4) | Strips, slot codes |
| `.fl-seg` with `.fl-seg-btn` | The one segmented control; the chosen button has `aria-pressed="true"` (or `aria-selected` / `aria-current`) | Every segmented control |
| Pressed and disabled | On `.btn`, `.icon-btn`, `.btn-round`, `.chip`, `.back-btn`, `.fl-seg-btn`, `.fl-popover-item`, nav and tab items | Use the classes; don't restyle |
| `.fl-hud-action`, `.toast-action` | Keep their 24px look with a 44px tap target | |

Retired: the `bag:change-slot` event (nothing sent it) and the My Sims count in the sidebar.

`index.html` (U1) loads `app.js`, then `components/*.js`, then `views/*.js`, each with its `.css`. In demo mode `api.get` serves `mock/<path with dashes>.json`. A missing component degrades to the Phase 0 behaviour.

| # | Package | Owns | Acceptance |
|---|---|---|---|
| U1 | Shell | `wwwroot/index.html`, `styles.css`, `app.js` | Tokens 7.2 to 7.5; title bar with search field and Bag button; sidebar and tab bar with the new names; hash router that keeps the feed mounted; bridge including `bag` and `saved`; no `backdrop-filter`, `monospace`, blue or decorative gradient left; Phase 0 still passes with `?mock=1` |
| U2 | World kit | `components/stock.*`, `photo.*` (aspect box, `color` placeholder, no-photo tile), `card.*` (shelf card with rebate strip), `scale.*`, `slot.*` (tile and strip), `camera-drawing.js` | Every state in 7.6 for these; stock tab for all 20 film simulations; scale tick for tick with diff mode |
| U3 | Store | `views/browse.{js,css}`, `mock/shelves.json` | Store and Feed modes; featured sim; shelves with paging and See all; catalog-building line; search results for `?q=` in the U4 grid with the states in section 5; matches 4.1 and 4.4 |
| U4 | Feed | `components/feed.{js,css}`, `mock/feed.json` | 6.2 in full: masonry from `w`/`h` with no layout shift, pluggable item source, per-photo and per-sim grids, blurred placeholders, 30 per page, prefetch at 1.5 screens, recycling, hover actions, end state; 60 fps scrolling with 3,000 items on the mock; scroll position restored on Back |
| U5 | Sim page | `views/sim.{js,css}`, `mock/sim.json` | 7.6 sim page: gallery, look line, badge, two actions, the credit row with View original, collapsed Recipe details, More like this; zoom transition; all states; no source article text anywhere |
| U6 | Camera bag and load | `components/bag.{js,css}`, `components/load.{js,css}` | Flow B complete on `--mock`: add rules, drag and keyboard reorder, slot picker, review with per-slot diff, backup then writes, progress, Loaded moment, Undo and Put back through their confirm, every problem state with exact copy; Enter never loads |
| U7 | My Sims and My Camera | `views/my-sims.{js,css}`, `views/my-camera.{js,css}` | 7.6 for both; slot names verbatim; catalog match link; backups grouped with Put back; replaces the old views in `app.js` (U1 removes those once this lands) |
| U8 | Search, connection, HUD, menus, drag | `components/search.{js,css}`, `connection.{js,css}`, `hud.{js,css}`, `menu.{js,css}`, `drag.{js,css}` | 6.3 dropdown, debounce and hints; 8.1 in full; HUD through the existing `toast()` call; context menus; drag to bag. Removing any of these files leaves the gate working |
| U9 | Windows host | `FujiLit.Desktop/*` (new project beside `xe5-studio`), icon assets | A `.exe` opening a 1280×820 WebView2 window (min 960×640) on the local server; frameless with drag, Snap Layouts, resize, close; external links open in the browser; icon per 4.3 |

U2 has no dependencies and lands first; others stub its pieces with plain elements until then.

### Backend deltas (existing owners, their own files)

| Owner | Files | Work |
|---|---|---|
| Catalog | `Catalog/*` (new), `tools/fxw-catalog`, `data/*` | serve the existing catalog files: `/api/feed`, `/api/shelves`, `/api/sims/{id}` (including `live:` ids), `/api/img`; add a `color` per image; refresh on a schedule |
| Search | `Fxw/*`, `SelfTest/*` | `q:` filter backed by the catalog first and live second; `caption:` hints; keep self-tests for both recipe formats, both title shapes, "X-Trans IV & V", `&#038;` URLs |
| Camera | `Camera/*`, `Codec/*` | `state`, `readAt`, `?cached=true`, `matchSimId`, backup, `skipped`, restore |
| Host | `Program.cs`, `Library/*` | route wiring; `sourceUrl` upsert |

### Needs the owner's permission

- Any `write`, `rename`, `restore` or load on the real X-E5. The first real load is one spare slot he names in chat, with him present, followed by a read-back he can see. Until then the review sheet carries the line "Loading onto the camera is new. Your slots are backed up first."
- U9 adds the WebView2 NuGet package (a download); confirm before restoring it.

## 11. Design QA

After the build the coordinator runs the gstack skills: `plan-design-review` against this document and `design-review` against the running app (`--mock` and live), at 1280×820, 960×640 and 430×932, in both themes.

**`plan-design-review` should confirm**
- Gate 0 is first and nothing in sections 7 and 8 contradicts it.
- Every component in 7.6 has its states and every state in section 5 has copy.
- The language is a shop's: no technical term outside Recipe details and the review diff.
- Boldness sits in one place (stock tabs and edge print) and the guardrails in section 3 hold.
- The phone layout is specified for every screen and pattern.

**`design-review` should verify, and fix**

| Area | Check |
|---|---|
| Gate | The four steps pass by mouse and by keyboard alone; search focused at launch; nothing waits on an image or animation |
| Tokens | No hex colours outside `:root` and the stock table. Only the sizes in 7.4 and the radii and spacing in 7.5 appear in computed styles |
| Colour meaning | Green only for yes, keep, focus, connected. Red only for the index dot, the final Load, errors, remove. Amber only for the three tags and edge print. No blue |
| Type | Edge voice only on stock codes, film-simulation names, slot codes and the app name. Values tabular with true minus |
| Photos | Every image sits in a fixed aspect box with its `color` placeholder; zero layout shift while scrolling; corners 2px; no boxes, shadows, lifts or zooms; the no-photo tile renders for a sim without photos and for a failed image |
| Feed | Loads more before the end is reached; stays at 60 fps after 20 pages; Back returns to the same tile; no sim repeats within a page; end-of-catalog state appears |
| Sim page | Own layout throughout; gallery, one-line look, badge, two actions, the quiet credit row "Recipe by Ritchie Roesch · Fuji X Weekly" with a working View original; no source filters or multi-source badges; Recipe details collapsed by default; no article text |
| Bag and load | Add rules, reorder by drag and keyboard, "replaces" lines correct and verbatim, review diff per slot, backup precedes writes, Loaded moment plays once; Enter never loads; every load goes through the review sheet and every restore through the Put back confirm |
| Stock and scale | Tab colours and codes match 7.3; scale ticks, markers and half steps match 7.6; the red dot appears only on the slot in use, the slot being loaded and the value being written |
| Window | Custom bar drags, double-click maximises, Snap Layouts appear, close hovers red, inactive state dims; no browser context menu, chrome text selection or overscroll |
| Connection card | Rises within 2s of plugging in; correct copy for each state; one card per plug-in; never over a sheet; HUD on unplug |
| Search | Dropdown groups, 250ms debounce, hints match the `matchedOn` table, nonsense query never ends blank, recent searches persist |
| States | Screenshot every state in section 5 and every component state in 7.6; copy matches word for word |
| Accessibility | Text contrast at least 4.5:1 in both themes, including text on photos over `--scrim`, on green and red fills, and stock-tab codes. Focus ring on every control. Targets at least 44px on phone. Reduced motion honoured |
| Phone | No horizontal page scroll at 430; two-column feed; tab bar clears the safe area; sheets rise from the bottom |
| Never list | Every line of 7.8 holds |

A build passes when the Gate row passes and `design-review` finds nothing in the next four rows.

## 12. Other things worth building, ranked

Backing up all slots before a load and the local catalog were on this list; both are now core (flow B, section 9).

| Rank | Idea | Why this rank | Size |
|---|---|---|---|
| 1 | **Saved bags ("sets")** | Name a bag ("Snow day", "Summer trip") and reload all seven slots later in one step. Falls straight out of the bag and backup sets; high value for how he shoots | Small |
| 2 | **Match any slot to its nearest sim** | Today only exact matches get a photo. Nearest-by-settings gives every slot on My Camera a face and a "close to" link | Small |
| 3 | **Your own shelves** | Pin a search as a shelf ("moody forest"), reorder shelves | Small |
| 4 | **Offline photo pack** | Keep thumbs for saved sims and the top shelves on disk so the store works with no connection | Medium |
| 5 | **Recipe cards and frames** | An instax-style card with the photo, stock tab and scales, for sharing. Pleasant, but does nothing for browsing, the bag or the camera | Medium |

## 13. Phase 2: iPhone

The phone layout in 4.4 is the app, and 8.3 maps every pattern to SwiftUI. Build it natively in `FujiLit\ios` with the same tokens: plate and body colours, stock tabs, the edge voice in DIN Condensed (installed on iOS), the scale drawn with `Canvas`. Port the parser, look rules and camera codec from C# to Swift, reusing the self-test fixtures. Ship the catalog inside the app so browsing works on the mountain with no signal; photos load through the same sizing rules. Camera link: ImageCaptureCore over a USB-C cable, sending the PTP operations already proven on Windows; Wi-Fi after USB works. Free distribution: a GitHub Actions macOS runner builds an unsigned IPA, sideloaded with a free Apple ID and re-signed every 7 days.
