import { appendFile } from 'node:fs/promises';
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import events from './data/events.json' with { type: 'json' };
import pastEvents from './data/past-events.json' with { type: 'json' };
import { newYearsEveEvents } from './src/lib/newyear.mjs';
import { istDay } from './src/lib/dates.mjs';
import { categoryPages } from './src/lib/categories.mjs';
import redirects from './data/redirects.json' with { type: 'json' };
import { redirectLines } from './src/lib/moves.mjs';

// Ended events keep their page (marked noindex), but don't belong in the sitemap.
const pastPages = new Set(pastEvents.map((e) => `https://doon.today/events/${e.slug}/`));
// An event page's lastmod is when its details last changed, so search engines know which pages to re-read.
const eventChanged = new Map(events.map((e) => [`https://doon.today/events/${e.slug}/`, e.modifiedAt || e.firstSeenAt]));

// The New Year's Eve page is empty, and marked noindex, outside its season.
const newYearListed = newYearsEveEvents(events, istDay(new Date().toISOString()).slice(0, 4)).length > 0;

// Category pages with only a few events are marked noindex, so they stay out too.
const thinPages = new Set(categoryPages(events, istDay(new Date().toISOString())).filter((page) => !page.indexed).map((page) => `https://doon.today${page.path}`));

// Events that changed address get a redirect, added after the hand-written ones from public/_redirects.
const movedEvents = {
  name: 'moved-events',
  hooks: {
    'astro:build:done': async ({ dir }) => appendFile(new URL('_redirects', dir), `\n${redirectLines(redirects).join('\n')}\n`)
  }
};

export default defineConfig({
  site: 'https://doon.today',
  output: 'static',
  // Generates sitemap-index.xml, which public/robots.txt points at.
  // The feedback form, and the thank-you pages after it and the submit form, are not worth indexing.
  integrations: [movedEvents, sitemap({
    filter: (page) => !/\/(submit\/thanks|feedback(\/thanks)?)\/$/.test(page) && !pastPages.has(page) && !thinPages.has(page) && (newYearListed || !page.endsWith('/new-years-eve/')),
    serialize: (item) => (eventChanged.get(item.url) ? { ...item, lastmod: eventChanged.get(item.url) } : item)
  })]
});
