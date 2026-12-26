// An event can move to a new address, for example when two listings of it turn out to be one. The old address
// is remembered in data/redirects.json and the build turns it into a redirect.

/**
 * The redirects to keep: those kept before plus this run's `moved` ([from, to] slugs). An older redirect
 * follows its target when that moves too. One whose old address has a page again, or whose target no longer
 * has one, drops out.
 */
export function updateRedirects({ kept = {}, moved = [], pages }) {
  const map = new Map(Object.entries(kept));
  for (const [from, to] of moved) {
    for (const [older, target] of map) if (target === from) map.set(older, to);
    map.set(from, to);
  }
  return Object.fromEntries([...map].filter(([from, to]) => !pages.has(from) && pages.has(to)).sort(([a], [b]) => a.localeCompare(b)));
}

/** The redirects as lines for Netlify's `_redirects` file. */
export const redirectLines = (map) => Object.entries(map).map(([from, to]) => `/events/${from}/ /events/${to}/ 301`);
