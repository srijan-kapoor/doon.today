// The page each category has at /category/<slug>/: somewhere to land from a search for that kind of event.
import { slug, feedDefinitions, eventsForFeed } from './feeds.mjs';
import { compareEventStarts, eventDisplayDay } from './dates.mjs';

// [title, introduction] per category, in the words people search with. "Other" says nothing, so it has no page.
const PAGES = {
  Comedy: ['Comedy shows in Dehradun', 'Stand-up shows and open mics in and around Dehradun.'],
  Music: ['Live music and gigs in Dehradun', 'Concerts, gigs, DJ nights and listening sessions in and around Dehradun.'],
  Books: ['Book events in Dehradun', 'Readings, book clubs, book fairs and poetry in Dehradun.'],
  Outdoors: ['Treks, walks and rides from Dehradun', 'Hikes, treks, trails, walks and rides in and from Dehradun.'],
  Fitness: ['Runs and fitness events in Dehradun', 'Runs, marathons, workouts and fitness sessions in Dehradun.'],
  Games: ['Game nights and quizzes in Dehradun', 'Board games, quizzes and other games to play together in Dehradun.'],
  Art: ['Art events in Dehradun', 'Painting, pottery, exhibitions and other art in Dehradun.'],
  Workshop: ['Workshops and classes in Dehradun', 'Workshops, masterclasses and trainings in Dehradun.'],
  Wellness: ['Yoga and wellness events in Dehradun', 'Yoga, meditation, retreats and other wellness sessions in Dehradun.'],
  Film: ['Film screenings in Dehradun', 'Film screenings and cinema events in Dehradun.'],
  Culture: ['Cultural events and festivals in Dehradun', 'Festivals, theatre, folk and heritage events in Dehradun.'],
  Food: ['Food events in Dehradun', 'Food festivals, tastings, brunches and special menus in Dehradun.'],
  Meetups: ['Meetups in Dehradun', 'Meetups, hangouts and community gatherings in Dehradun.'],
  Parties: ['Parties in Dehradun', 'Parties and club nights in Dehradun.'],
  'Live shows': ['Live shows in Dehradun', 'Live performances and tours coming to Dehradun.']
};

// With fewer events a page is too thin to offer a search engine. It still exists, so its address never breaks.
export const MIN_INDEXED_EVENTS = 3;

export const categoryPath = (name) => (PAGES[name] ? `/category/${slug(name)}/` : null);

/**
 * Every category page with what it lists: the events of the category's calendar feed that aren't over yet.
 *
 * @typedef {import('../types/event').EventRecord} EventRecord
 * @param {EventRecord[]} events
 * @param {string} today
 */
export function categoryPages(events, today) {
  return feedDefinitions().filter((feed) => feed.kind === 'category' && PAGES[feed.label]).map((feed) => {
    const [title, intro] = PAGES[feed.label];
    const list = /** @type {EventRecord[]} */ (eventsForFeed(feed, events)).filter((e) => eventDisplayDay(e, today) !== null).sort(compareEventStarts);
    return { name: feed.label, slug: slug(feed.label), path: categoryPath(feed.label), feedId: feed.id, title, intro, events: list, indexed: list.length >= MIN_INDEXED_EVENTS };
  });
}
