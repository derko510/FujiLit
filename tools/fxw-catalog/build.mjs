#!/usr/bin/env node
// Build / update the local film-simulation recipe catalog.
//
//   node tools/fxw-catalog/build.mjs              incremental update (full crawl if no catalog yet)
//   node tools/fxw-catalog/build.mjs --full       re-crawl everything and rebuild from scratch
//   node tools/fxw-catalog/build.mjs --limit 20   stop after 20 new recipes (for testing)
//   node tools/fxw-catalog/build.mjs --source fr  only crawl these sources (comma list; currently just fxw)
//   node tools/fxw-catalog/build.mjs --out DIR    write somewhere other than <repo>/data
//
// Source (see sources.mjs): Fuji X Weekly via the WordPress.com public REST API
// (fujixweekly.com's own wp-json returns 401). Polite: one request at a time, ~1 s apart, plain User-Agent.
//
// Writes fxw-catalog.json, fxw-catalog.meta.json and fxw-collections.json.
// Incremental runs never re-parse recipes already in the catalog, so after changing
// parse.mjs / tags.mjs / looks.mjs / dedupe.mjs, run with --full.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePost, decodeEntities } from "./parse.mjs";
import { SOURCES } from "./sources.mjs";
import { dedupe } from "./dedupe.mjs";
import { writeCollections } from "./collections.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PER_PAGE = 100;
const DELAY_MS = 1100;
const USER_AGENT = "FujiLit-catalog/1.0";

function parseArgs(argv) {
  const a = { full: false, limit: Infinity, out: path.resolve(HERE, "../../data"), sources: Object.keys(SOURCES) };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--full") a.full = true;
    else if (argv[i] === "--limit") a.limit = Number(argv[++i]);
    else if (argv[i] === "--out") a.out = path.resolve(argv[++i]);
    else if (argv[i] === "--source") a.sources = argv[++i].split(",");
    else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 9).join("\n"));
      process.exit(0);
    }
  }
  if (!(a.limit > 0)) throw new Error("--limit needs a positive number");
  for (const s of a.sources) if (!SOURCES[s]) throw new Error(`unknown source "${s}" (use ${Object.keys(SOURCES).join(", ")})`);
  return a;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastRequest = 0;

async function fetchPage(source, page) {
  const url = `https://public-api.wordpress.com/rest/v1.1/sites/${source.site}/posts/?number=${PER_PAGE}&page=${page}` +
    `&order_by=date&order=DESC&fields=${source.fields}`;
  for (let attempt = 1; ; attempt++) {
    const wait = lastRequest + DELAY_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();
    try {
      const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } });
      if (res.ok) return await res.json();
      if (attempt >= 4 || (res.status < 500 && res.status !== 429)) throw new Error(`HTTP ${res.status} for ${source.site} page ${page}`);
      console.warn(`  page ${page}: HTTP ${res.status}, retrying…`);
    } catch (e) {
      if (attempt >= 4) throw e;
      console.warn(`  page ${page}: ${e.message}, retrying…`);
    }
    await sleep(2000 * attempt);
  }
}

const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };

async function crawlSource(source, { known, prev, limit }) {
  const stopDate = prev.complete && prev.newestPostDate ? prev.newestPostDate : null;
  console.log(`${source.name}: ${stopDate ? `incremental, stop at ${stopDate}` : "full crawl"}`);
  const added = [];
  const failures = new Map((prev.failures || []).map((f) => [f.id, f]));
  const skipped = {};
  let scanned = 0, newestPostDate = prev.newestPostDate || null, reachedEnd = false, hitLimit = false, found = null;

  outer: for (let page = 1; ; page++) {
    const data = await fetchPage(source, page);
    found ??= data.found;
    const posts = data.posts || [];
    console.log(`  page ${page}: ${posts.length} posts (found ${data.found})`);
    if (!posts.length) { reachedEnd = true; break; }
    for (const post of posts) {
      if (!newestPostDate || post.date > newestPostDate) newestPostDate = post.date;
      if (stopDate && post.date <= stopDate) { reachedEnd = true; break outer; }
      scanned++;
      const id = `${source.key}-${post.ID}`;
      if (known.has(id)) continue;
      let r;
      try { r = parsePost(post, source); } catch (e) { r = { fail: `parser error: ${e.message}` }; }
      if (r.entry) {
        added.push(r.entry);
        known.add(id);
        failures.delete(id);
        if (added.length >= limit) { hitLimit = true; break outer; }
      } else if (r.fail) {
        failures.set(id, { id, source: source.name, title: decodeEntities(post.title), url: post.URL, reason: r.fail });
      } else {
        const key = r.skip.replace(/\(\d+ blocks\)/, "").trim();
        skipped[key] = (skipped[key] || 0) + 1;
      }
    }
    if (posts.length < PER_PAGE) { reachedEnd = true; break; }
  }
  const failureList = [...failures.values()].filter((f) => !known.has(f.id));
  return {
    added,
    meta: {
      postsFound: found,
      postsScanned: scanned,
      parsed: (prev.parsed || 0) + added.length,
      complete: (prev.complete || reachedEnd) && !hitLimit,
      newestPostDate: hitLimit ? prev.newestPostDate ?? null : newestPostDate,
      skipped,
      failures: failureList,
    },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const catalogFile = path.join(args.out, "fxw-catalog.json");
  const metaFile = path.join(args.out, "fxw-catalog.meta.json");
  fs.mkdirSync(args.out, { recursive: true });

  let oldCatalog = args.full ? [] : readJson(catalogFile, []);
  const oldMeta = args.full ? {} : readJson(metaFile, {});
  // Catalogs from before multi-source support used numeric ids: rebuild those from scratch.
  if (oldCatalog.some((e) => typeof e.id !== "string")) { console.log("Old-format catalog found: doing a full rebuild."); oldCatalog = []; }
  const known = new Set(oldCatalog.flatMap((e) => [e.id, ...(e.duplicateIds || [])]));

  const bySource = { ...(oldCatalog.length ? oldMeta.bySource || {} : {}) };
  const added = [];
  for (const key of args.sources) {
    const source = SOURCES[key];
    const { added: a, meta } = await crawlSource(source, { known, prev: bySource[key] || {}, limit: args.limit });
    added.push(...a);
    bySource[key] = { name: source.name, ...meta };
  }

  const { catalog, merged, review } = dedupe([...oldCatalog, ...added]);
  const failures = Object.values(bySource).flatMap((s) => s.failures || []);
  const parsedTotal = Object.values(bySource).reduce((n, s) => n + (s.parsed || 0), 0);
  const candidates = parsedTotal + failures.length;
  const countsBySource = {};
  for (const e of catalog) for (const s of new Set((e.sources || []).map((x) => x.name))) countsBySource[s] = (countsBySource[s] || 0) + 1;
  const duplicatesMerged = catalog.reduce((n, e) => n + (e.duplicateIds?.length || 0), 0);
  const imgs = catalog.reduce((n, e) => n + (e.images?.length || 0), 0);

  const meta = {
    builtAt: new Date().toISOString(),
    count: catalog.length,
    countsBySource,
    added: added.length,
    duplicatesMerged,         // posts folded into another record (same settings, or a v2/v3 repost)
    merges: catalog.filter((e) => e.duplicateIds?.length).map((e) => ({ keptId: e.id, name: e.name, mergedIds: e.duplicateIds, urls: e.sources.map((x) => x.url) })),
    mergedThisRun: merged,
    avgImages: Number((imgs / (catalog.length || 1)).toFixed(2)),
    candidates,
    failureRate: candidates ? Number((failures.length / candidates).toFixed(4)) : 0,
    reviewDuplicates: review,  // names one letter apart, same film sim + sensor, different settings: not merged
    bySource,
    failures,
  };
  fs.writeFileSync(catalogFile, JSON.stringify(catalog, null, 1) + "\n");
  fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2) + "\n");
  const shelves = writeCollections(catalog, path.join(args.out, "fxw-collections.json"));

  console.log(`Done: ${catalog.length} recipes (+${added.length} parsed this run), ${duplicatesMerged} duplicates merged, ` +
    `${failures.length} parse failures of ${candidates} candidates (${(meta.failureRate * 100).toFixed(1)}%).`);
  console.log(`By source: ${JSON.stringify(countsBySource)}`);
  console.log(`Images: ${meta.avgImages} per recipe. Review pairs: ${review.length}.`);
  console.log(`Shelves: ${shelves.map((s) => `${s.id}=${s.recipeIds.length}/${s.total}`).join(", ")}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
