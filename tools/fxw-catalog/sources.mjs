// Recipe sources, read through the WordPress.com public REST API.
// Only Fuji X Weekly is used. (film.recipes was tried and dropped by the user;
// filmsimrecipes.com is excluded because its terms forbid it without permission.)
//
// Optional per-source hooks understood by parse.mjs (unused by Fuji X Weekly):
//   preprocess(html)  rewrite post HTML before parsing
//   requireTable      regex the raw HTML must match, else the post is skipped
//   photon(url, w)    build a resized image URL
//   rankImage(img)    sort key for sample photos (lower first)

export const SOURCES = {
  fxw: {
    key: "fxw",
    name: "Fuji X Weekly",
    author: "Ritchie Roesch",
    site: "fujixweekly.com",
    host: "https://fujixweekly.com",
    sourceUrl: "https://fujixweekly.com",
    fields: "ID,title,URL,date,content,tags",
  },
};

export const sourceList = () => Object.values(SOURCES);
