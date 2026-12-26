import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {sameEvent,istDay,mergeAndWrite,knownVenueFor} from '../ingest/merge.mjs';
import { inTempDir } from './helpers.mjs';

const ev=(over={})=>({
  id:'x',slug:'x',title:'Doon Music Night',description:'',startAt:'2030-01-10T18:00:00+05:30',
  venue:{name:'Rajpur Road Hall',address:'Rajpur Road',city:'Dehradun'},
  categories:['Music'],sources:[{provider:'district',url:'https://example.test/e'}],
  curation:{status:'published',score:8},firstSeenAt:'2030-01-01T00:00:00Z',lastSeenAt:'2030-01-01T00:00:00Z',lastCheckedAt:'2030-01-01T00:00:00Z',
  ...over
});

test('istDay reads the day in IST regardless of how the instant is written',()=>{
  assert.equal(istDay('2026-10-18T09:30:00.000Z'),'2026-10-18');
  assert.equal(istDay('2026-10-18T15:00:00+05:30'),'2026-10-18');
  assert.equal(istDay('2026-10-18T20:00:00.000Z'),'2026-10-19','20:00Z is 01:30 IST the next day');
  assert.equal(istDay('2026-10-18T23:30:00'),'2026-10-18','no offset means IST');
  assert.equal(istDay('2026-10-18'),'2026-10-18');
});

test('the same event with a shorter and a longer venue name is one event',()=>{
  const a=ev({title:'Sanjh-E-Rass',startAt:'2026-10-18T09:30:00.000Z',venue:{name:'J P Plaza & Garden wedding point and party lawn',city:'Dehradun'}});
  const b=ev({title:'Sanjh-E-Rass',startAt:'2026-10-18T15:00:00+05:30',venue:{name:'J P Plaza & Garden',city:'Dehradun'}});
  assert.equal(sameEvent(a,b),true);
});

test('two posts about one event, titled differently, are one event when they start together at the same venue',()=>{
  const venue={name:'Maldevta',city:'Dehradun'};
  const submitted=ev({title:'Melophile - Daft Punk "Random Access Memories" Album Listening Meet',startAt:'2026-11-01T16:30:00+05:30',venue});
  const posted=ev({title:"Melophile Session 02: Daft Punk's Random Access Memories",startAt:'2026-11-01T16:30:00+05:30',venue});
  assert.equal(sameEvent(submitted,posted),true);
  assert.equal(sameEvent(submitted,{...posted,startAt:'2026-11-01T18:00:00+05:30'}),false,'a different time on the same day needs the closer title match');
  assert.equal(sameEvent(submitted,{...posted,venue:{name:'Rajpur Road Hall',city:'Dehradun'}}),false,'a different venue');
  const session=(title,stage)=>ev({title,startAt:'2026-10-31T19:00:00+05:30',venue:{name:`Himalayan Cultural Centre — ${stage}`,city:'Dehradun'}});
  assert.equal(sameEvent(session('Virasat 2026: Sitar recital by Dhruv Bedi','Auditorium'),session('Virasat 2026: Folk dance from Jaunsar','Lawn')),false,'two festival sessions at once share only the festival name');
  const course=(title,endAt)=>ev({title,startAt:'2026-11-02T07:00:00+05:30',endAt,venue:{name:'Kunwar Yoga Classes',city:'Dehradun'}});
  assert.equal(sameEvent(course('Begin Your Yoga Teaching Journey with Kunwar Yoga 100-Hour TTC in Dehradun','2026-11-13T20:00:00+05:30'),course('Advance Your Yoga Journey with Kunwar Yoga 200-Hour YTT in Dehradun','2026-11-26T20:00:00+05:30')),false,'a 100-hour and a 200-hour course');
  assert.equal(sameEvent(course('Kunwar Yoga 100-Hour course in Dehradun','2026-11-13T20:00:00+05:30'),course('Kunwar Yoga Hour course Dehradun intake','2026-11-26T20:00:00+05:30')),false,'ending on different days');
  assert.equal(sameEvent(ev({title:'Open mic night',startAt:'2026-11-01T19:00:00+05:30'}),ev({title:'Open mic poetry',startAt:'2026-11-01T19:00:00+05:30'})),false,'two words in common is not enough');
});

test('different venues or different days are still different events',()=>{
  const a=ev();
  assert.equal(sameEvent(a,ev({venue:{name:'Parade Ground',city:'Dehradun'}})),false);
  assert.equal(sameEvent(a,ev({startAt:'2030-01-11T18:00:00+05:30'})),false);
  assert.equal(sameEvent(a,ev({title:'Totally Different Show'})),false);
});


test('previously stored duplicates collapse on the next merge',async t=>{
  await inTempDir(t);
  const a=ev({id:'0f66584b14129c23',title:'Sanjh-E-Rass',startAt:'2030-10-18T09:30:00.000Z',venue:{name:'J P Plaza & Garden wedding point and party lawn',city:'Dehradun'}});
  const b=ev({id:'sanjh-e-rass-2030-10-18',title:'Sanjh-E-Rass',startAt:'2030-10-18T15:00:00+05:30',venue:{name:'J P Plaza & Garden',city:'Dehradun'}});
  await fs.writeFile('data/events.json',JSON.stringify([a,b]));
  const counts=await mergeAndWrite([]);
  const out=JSON.parse(await fs.readFile('data/events.json','utf8'));
  assert.equal(counts.published,1);
  assert.equal(out.length,1);
});

test('a run without Reddit leaves the Reddit review queue alone',async t=>{
  await inTempDir(t);
  await fs.writeFile('data/events.json','[]');
  await fs.writeFile('data/review/reddit.json',JSON.stringify([{title:'candidate'}]));
  const district={source:'district',events:[ev()]};
  const counts=await mergeAndWrite([district]);
  assert.equal(counts.review,1);
  assert.equal(JSON.parse(await fs.readFile('data/review/reddit.json','utf8')).length,1);
  const withReddit=await mergeAndWrite([district,{source:'reddit',events:[],reviewCandidates:[]}]);
  assert.equal(withReddit.review,0);
  assert.equal(JSON.parse(await fs.readFile('data/review/reddit.json','utf8')).length,0);
});

const read=async()=>JSON.parse(await fs.readFile('data/events.json','utf8'));
const src=(provider,url,extra={})=>({provider,url,checkedAt:'2030-01-01T00:00:00Z',confidence:.9,...extra});

test('an event moved to another day by its source is updated in place and keeps its id',async t=>{
  await inTempDir(t);
  const stored=ev({id:'keep-me',slug:'keep-me',startAt:'2030-01-10T18:00:00+05:30',sources:[src('district','https://example.test/events/doon-music-night')]});
  await fs.writeFile('data/events.json',JSON.stringify([stored]));
  const moved=ev({id:'new-hash',slug:'new-hash',startAt:'2030-01-17T18:00:00+05:30',lastCheckedAt:'2030-01-05T00:00:00Z',sources:[src('district','https://example.test/events/doon-music-night/?utm=x')]});
  await mergeAndWrite([{source:'district',events:[moved]}]);
  const out=await read();
  assert.equal(out.length,1,'no ghost copy on the old day');
  assert.equal(out[0].id,'keep-me','the calendar UID does not change');
  assert.equal(out[0].startAt,'2030-01-17T18:00:00+05:30');
});

test('a URL shared by several events does not match them to each other',async t=>{
  await inTempDir(t);
  const listing='https://example.test/events';
  const a=ev({id:'a',title:'Alpha Show',sources:[src('district',listing)]});
  const b=ev({id:'b',title:'Bravo Gig',startAt:'2030-01-11T18:00:00+05:30',sources:[src('district',listing)]});
  await fs.writeFile('data/events.json',JSON.stringify([a,b]));
  const incoming=ev({id:'c',title:'Charlie Night',startAt:'2030-01-12T18:00:00+05:30',sources:[src('district',listing)]});
  await mergeAndWrite([{source:'district',events:[incoming,{...incoming,id:'d',title:'Delta Fest',startAt:'2030-01-13T18:00:00+05:30'}]}]);
  const ids=(await read()).map(e=>e.id).sort();
  assert.deepEqual(ids,['a','b','c','d']);
});

test('an event its source stops listing is dropped after three successful runs',async t=>{
  await inTempDir(t);
  const gone=ev({id:'gone',title:'Cancelled Show',sources:[src('district','https://example.test/events/cancelled')]});
  const other=ev({id:'other',title:'Still On',startAt:'2030-01-12T18:00:00+05:30',sources:[src('district','https://example.test/events/still-on')]});
  await fs.writeFile('data/events.json',JSON.stringify([gone,other]));
  const run=()=>mergeAndWrite([{source:'district',events:[{...other}]}]);

  await run();
  let out=await read();
  assert.equal(out.find(e=>e.id==='gone').missedRuns,1);
  await run();
  assert.equal((await read()).find(e=>e.id==='gone').missedRuns,2);
  const counts=await run();
  out=await read();
  assert.equal(out.some(e=>e.id==='gone'),false,'dropped on the third miss');
  assert.equal(counts.dropped,1);
  assert.equal(out.some(e=>e.id==='other'),true);
  assert.equal(out.find(e=>e.id==='other').missedRuns,undefined);
});

test('misses are not counted when a source did not run, or returned nothing',async t=>{
  await inTempDir(t);
  const stored=ev({id:'dist',sources:[src('district','https://example.test/events/a')]});
  await fs.writeFile('data/events.json',JSON.stringify([stored]));
  for (let i=0;i<5;i++) await mergeAndWrite([{source:'allevents',events:[ev({id:'x',title:'Unrelated Show',startAt:'2030-02-01T18:00:00+05:30',sources:[src('allevents','https://example.test/x')]})]}]);
  assert.equal((await read()).find(e=>e.id==='dist').missedRuns,undefined,'District did not run');
  for (let i=0;i<5;i++) await mergeAndWrite([{source:'district',events:[]}]);
  assert.equal((await read()).find(e=>e.id==='dist').missedRuns,undefined,'an empty answer proves nothing');
});

test('an event seen again resets its miss count, and every source must run before it is counted',async t=>{
  await inTempDir(t);
  const shared=ev({id:'both',missedRuns:2,sources:[src('district','https://example.test/events/b'),src('allevents','https://example.test/b')]});
  const filler=(provider)=>({source:provider,events:[ev({id:`f-${provider}`,title:`Filler ${provider}`,startAt:'2030-03-01T18:00:00+05:30',sources:[src(provider,`https://example.test/${provider}`)]})]});
  await fs.writeFile('data/events.json',JSON.stringify([shared]));
  await mergeAndWrite([filler('allevents')]);
  assert.equal((await read()).find(e=>e.id==='both').missedRuns,2,'District did not run, so the count is unchanged');
  await mergeAndWrite([{source:'district',events:[{...shared,sources:[src('district','https://example.test/events/b')]}]}]);
  assert.equal((await read()).find(e=>e.id==='both').missedRuns,undefined,'listed again, so the count resets');
});

test('SEQUENCE and modifiedAt move only when an event really changes',async t=>{
  await inTempDir(t);
  const stored=ev({id:'seq',sources:[src('district','https://example.test/events/seq')],firstSeenAt:'2030-01-01T00:00:00Z'});
  await fs.writeFile('data/events.json',JSON.stringify([stored]));
  const incoming=(over={})=>({source:'district',events:[ev({id:'seq2',lastCheckedAt:'2030-01-02T00:00:00Z',sources:[src('district','https://example.test/events/seq')],...over})]});
  await mergeAndWrite([incoming()]);
  let e=(await read())[0];
  assert.equal(e.sequence,undefined,'a refresh with no change leaves SEQUENCE alone');
  assert.equal(e.modifiedAt,undefined);
  await mergeAndWrite([incoming({startAt:'2030-01-10T19:00:00+05:30'})]);
  e=(await read())[0];
  assert.equal(e.sequence,1);
  assert.ok(e.modifiedAt);
  await mergeAndWrite([incoming({startAt:'2030-01-10T19:00:00+05:30'})]);
  assert.equal((await read())[0].sequence,1,'unchanged again');
});

test('venue.area is filled from the address when a source gives none',async t=>{
  await inTempDir(t);
  await fs.writeFile('data/events.json','[]');
  const withAddress=ev({id:'a1',title:'Race Course Gig',venue:{name:'Parade Hall',address:'64/2, Race Course Road, Dehradun',city:'Dehradun'},sources:[src('district','https://example.test/a1')]});
  const given=ev({id:'a2',title:'Kept Area Show',startAt:'2030-01-12T18:00:00+05:30',venue:{name:'Hall',address:'Malsi, Dehradun',area:'Custom Area',city:'Dehradun'},sources:[src('district','https://example.test/a2')]});
  await mergeAndWrite([{source:'district',events:[withAddress,given]}]);
  const out=await read();
  assert.equal(out.find(e=>e.id==='a1').venue.area,'Race Course');
  assert.equal(out.find(e=>e.id==='a2').venue.area,'Custom Area');
});

test('date-only events survive afternoon refreshes through their last IST day',async t=>{
  await inTempDir(t);
  t.mock.timers.enable({apis:['Date'],now:new Date('2030-01-10T13:47:00+05:30')});
  const allDay=ev({startAt:'2030-01-10',endAt:'2030-01-10'});
  await mergeAndWrite([{source:'district',events:[allDay]}]);
  assert.equal((await read()).length,1,'a date-only evening listing must survive the afternoon refresh');
  await mergeAndWrite([]);
  assert.equal((await read()).length,1,'a partial or failed fetch must retain it too');
  t.mock.timers.setTime(new Date('2030-01-11T00:00:00+05:30').getTime());
  await mergeAndWrite([{source:'district',events:[allDay]}]);
  assert.equal((await read()).length,0,'it expires at midnight IST');

  const festival=ev({startAt:'2030-01-09',endAt:'2030-01-12'});
  await mergeAndWrite([{source:'district',events:[festival]}]);
  assert.equal((await read()).length,1,'a multi-day event is still running after its first day');
  t.mock.timers.setTime(new Date('2030-01-12T23:59:59+05:30').getTime());
  await mergeAndWrite([]);
  assert.equal((await read()).length,1,'the final date is inclusive');
  t.mock.timers.setTime(new Date('2030-01-13T00:00:00+05:30').getTime());
  await mergeAndWrite([]);
  assert.equal((await read()).length,0);
});

test('started timed events use the same expiry rules on successful and partial refreshes',async t=>{
  await inTempDir(t);
  t.mock.timers.enable({apis:['Date'],now:new Date('2030-01-10T13:00:00+05:30')});
  const running=ev({startAt:'2030-01-10T05:00:00+05:30',endAt:'2030-01-10T18:00:00+05:30'});
  await mergeAndWrite([{source:'district',events:[running]}]);
  assert.equal((await read()).length,1,'an event with a future end is still running');
  await mergeAndWrite([]);
  assert.equal((await read()).length,1,'a partial refresh must not remove a running event');
  t.mock.timers.setTime(new Date('2030-01-10T18:00:00+05:30').getTime());
  await mergeAndWrite([]);
  assert.equal((await read()).length,0);

  const noEnd=ev({startAt:'2030-01-10T15:00:00'});
  await mergeAndWrite([{source:'district',events:[noEnd]}]);
  await mergeAndWrite([]);
  assert.equal((await read()).length,1,'keep the existing six-hour grace for events without an end');
  t.mock.timers.setTime(new Date('2030-01-10T21:00:00+05:30').getTime());
  await mergeAndWrite([]);
  assert.equal((await read()).length,0);
});

test('a run that only knows the date keeps the stored time, and does not bump the calendar sequence',async t=>{
  await inTempDir(t);
  t.mock.timers.enable({apis:['Date'],now:new Date('2030-01-01T12:00:00+05:30')});
  const timed=ev({startAt:'2030-01-10T20:30:00+05:30',endAt:'2030-01-10T22:30:00+05:30',sources:[src('allevents','https://allevents.in/dehradun/x/1')]});
  await mergeAndWrite([{source:'allevents',events:[timed]}]);
  await mergeAndWrite([{source:'allevents',events:[{...timed,startAt:'2030-01-10',endAt:'2030-01-10'}]}]);
  const [e]=await read();
  assert.equal(e.startAt,'2030-01-10T20:30:00+05:30');
  assert.equal(e.endAt,'2030-01-10T22:30:00+05:30');
  assert.equal(e.sequence,undefined);
  await mergeAndWrite([{source:'allevents',events:[{...timed,startAt:'2030-01-10T21:00:00+05:30',endAt:undefined}]}]);
  assert.equal((await read())[0].startAt,'2030-01-10T21:00:00+05:30','a new time still replaces the old one');
});

test('venue coordinates survive a run or a source without them',async t=>{
  await inTempDir(t);
  const geo={lat:30.3431,lng:78.0482};
  const withGeo=ev({venue:{name:'Rajpur Road Hall',address:'Rajpur Road',city:'Dehradun',geo}});
  await mergeAndWrite([{source:'district',events:[withGeo]}]);
  await mergeAndWrite([{source:'district',events:[ev()]}]);
  assert.deepEqual((await read())[0].venue.geo,geo,'a later run without coordinates keeps the stored ones');
  await mergeAndWrite([{source:'district',events:[ev({venue:{...withGeo.venue,geo:{lat:30.3432,lng:78.0483}}})]}]);
  assert.deepEqual((await read())[0].venue.geo,{lat:30.3432,lng:78.0483},'new coordinates replace old ones');

  await fs.rm('data/events.json');
  await mergeAndWrite([
    {source:'district',events:[ev()]},
    {source:'allevents',events:[ev({id:'ae',sources:[src('allevents','https://allevents.in/dehradun/x/1')],venue:{name:'Rajpur Road Hall',city:'Dehradun',geo}})]}
  ]);
  const [e]=await read();
  assert.equal(e.sources[0].provider,'district','District still leads');
  assert.deepEqual(e.venue.geo,geo,'and takes the coordinates AllEvents gave for the same event');
  assert.equal(e.venue.address,'Rajpur Road',"District's own venue details stand");

  await fs.rm('data/events.json');
  await mergeAndWrite([{source:'district',events:[withGeo]}]);
  await mergeAndWrite([{source:'district',events:[ev({venue:{name:'Parade Ground',city:'Dehradun'}})]}]);
  const [moved]=await read();
  assert.equal(moved.venue.name,'Parade Ground','the same District listing moved venue');
  assert.equal(moved.venue.geo,undefined,"and doesn't keep the old venue's pin");
});

test('a community submission shows as community reported, unless a verified source lists it too',async t=>{
  await inTempDir(t);
  const manual=(community)=>({...src('manual','https://example.test/m'),...(community?{community:true}:{})});
  await fs.writeFile('data/curated-events.json',JSON.stringify([ev({id:'m',sources:[manual(true)]})]));
  await mergeAndWrite([]);
  assert.equal((await read())[0].verificationStatus,'community-reported');
  await mergeAndWrite([{source:'district',events:[ev()]}]);
  assert.equal((await read())[0].verificationStatus,'verified','District lists the same event');

  await fs.rm('data/events.json');
  await fs.writeFile('data/curated-events.json',JSON.stringify([ev({id:'m',sources:[manual(false)]})]));
  await mergeAndWrite([]);
  assert.equal((await read())[0].verificationStatus,'verified','an organizer submission, as before');
});

test('mixed UTC and IST timestamps are sorted by actual start time',async t=>{
  await inTempDir(t);
  const times=['2030-01-10T12:30:00.000Z','2030-01-10T14:30:00.000Z','2030-01-10T16:00:00+05:30'];
  await mergeAndWrite([{source:'district',events:times.map((startAt,i)=>ev({
    id:String(i),title:['Jalsa Festival','Live Music Night','Art Meet'][i],startAt,
    sources:[src('district',`https://example.test/${i}`)]
  }))}]);
  assert.deepEqual((await read()).map(e=>e.startAt),[times[2],times[0],times[1]]);
});

test('a placeholder venue or description never replaces a real one from another source',async t=>{
  await inTempDir(t);
  const thrillzone=ev({id:'tz',title:'Dehradun Ultra Run 2027 (4th Edition)',startAt:'2030-03-14T04:00:00+05:30',
    venue:{name:'Venue TBA',city:'Dehradun'},description:'Thrill Zone running event in Dehradun. Check the organizer for route, venue and registration details.',
    sources:[src('thrillzone','https://www.sportifiindia.com/events/ddn-ultra-run')]});
  const allevents=ev({id:'ae',title:'Dehradun Ultra Run 2027 (4th Edition)',startAt:'2030-03-14T05:00:00+05:30',
    venue:{name:'Hotel JSR INN.',address:'Near Bizapur Dam Galjwari, Garhi Cantt, Dehradun',city:'Dehradun'},description:'A 50 km trail ultra through the Doon valley.',
    sources:[src('allevents','https://allevents.in/dehradun/ultra/1')]});
  await mergeAndWrite([{source:'thrillzone',events:[thrillzone]},{source:'allevents',events:[allevents]}]);
  const [e]=await read();
  assert.equal(e.venue.name,'Hotel JSR INN.');
  assert.equal(e.venue.area,'Garhi Cantt');
  assert.equal(e.description,'A 50 km trail ultra through the Doon valley.');
  assert.equal(e.startAt,'2030-03-14T04:00:00+05:30','the higher-ranked source still decides everything else');
  assert.equal(e.sources[0].provider,'thrillzone');
});

test('a real venue from the preferred source is kept, and placeholders are recognised',async t=>{
  const { isPlaceholderVenue, isPlaceholderDescription } = await import('../ingest/lib/utils.mjs');
  for (const name of ['Venue TBA','Venue To Be Announced: Dehradun','TBA','To be decided','See community post','',undefined]) assert.equal(isPlaceholderVenue(name),true,String(name));
  for (const name of ['Hotel JSR INN.','The Tabla House','TBA Cafe','Rajpur Road Hall']) assert.equal(isPlaceholderVenue(name),false,name);
  assert.equal(isPlaceholderDescription('Check the organizer for route, venue and registration details.'),true);
  assert.equal(isPlaceholderDescription('Bring your own sketchbook.'),false);
  await inTempDir(t);
  const district=ev({id:'d',venue:{name:'Rajpur Road Hall',city:'Dehradun'},description:'From District.',sources:[src('district','https://example.test/d')]});
  const other=ev({id:'o',venue:{name:'Rajpur Road Hall annex',city:'Dehradun'},description:'From AllEvents.',sources:[src('allevents','https://example.test/o')]});
  await mergeAndWrite([{source:'district',events:[district]},{source:'allevents',events:[other]}]);
  const [e]=await read();
  assert.equal(e.venue.name,'Rajpur Road Hall');
  assert.equal(e.description,'From District.');
});

const sessions=['2030-01-10T18:00:00+05:30','2030-01-17T18:00:00+05:30','2030-01-24T18:00:00+05:30'];
const onDates=(over={})=>ev({endAt:'2030-01-24T20:00:00+05:30',occurrences:sessions,...over});
const withoutKey=(e,key)=>{const {[key]:_,...rest}=e;return rest};

test('an event on specific dates keeps its dates through a merge, and a source without them does not remove them',async t=>{
  await inTempDir(t);
  await fs.writeFile('data/events.json',JSON.stringify([onDates()]));
  await mergeAndWrite([{source:'district',events:[onDates()]}]);
  assert.deepEqual(JSON.parse(await fs.readFile('data/events.json','utf8'))[0].occurrences,sessions);
  // A run where the event's page could not be read gives the same span without the dates.
  await mergeAndWrite([{source:'district',events:[withoutKey(onDates(),'occurrences')]}]);
  assert.deepEqual(JSON.parse(await fs.readFile('data/events.json','utf8'))[0].occurrences,sessions);
});

test('stored dates are dropped when the source moves the span, and replaced when it sends new ones',async t=>{
  await inTempDir(t);
  await fs.writeFile('data/events.json',JSON.stringify([onDates()]));
  await mergeAndWrite([{source:'district',events:[withoutKey(onDates({endAt:'2030-01-31T20:00:00+05:30'}),'occurrences')]}]);
  const moved=JSON.parse(await fs.readFile('data/events.json','utf8'))[0];
  assert.equal(moved.occurrences,undefined,'stale dates must not outlive their span');
  assert.equal(moved.endAt,'2030-01-31T20:00:00+05:30');
  const next=[sessions[0],'2030-01-31T18:00:00+05:30'];
  await mergeAndWrite([{source:'district',events:[onDates({endAt:'2030-01-31T20:00:00+05:30',occurrences:next})]}]);
  assert.deepEqual(JSON.parse(await fs.readFile('data/events.json','utf8'))[0].occurrences,next);
});

test('a change to the dates bumps the calendar SEQUENCE',async t=>{
  await inTempDir(t);
  await fs.writeFile('data/events.json',JSON.stringify([onDates()]));
  await mergeAndWrite([{source:'district',events:[onDates({occurrences:[sessions[0],sessions[2]]})]}]);
  const e=JSON.parse(await fs.readFile('data/events.json','utf8'))[0];
  assert.equal(e.sequence,1);
  assert.deepEqual(e.occurrences,[sessions[0],sessions[2]]);
});

test('a District-only run and a full run write the same file when no event changed',async t=>{
  await inTempDir(t);
  await fs.writeFile('data/venues.json',JSON.stringify([{name:'Himalayan Cultural Centre',match:['himalayan cultural centre'],geo:{lat:30.35473,lng:78.01122},area:'Garhi Cantt'}]));
  // A Virasat session with no coordinates of its own, and a District event at the same time.
  const virasat=()=>ev({id:'v',slug:'v',title:'Virasat evening',startAt:'2030-01-10T19:00:00+05:30',venue:{name:'Himalayan Cultural Centre — Auditorium',address:'Garhi Cantt',city:'Dehradun'},
    categories:['Culture'],pricing:{type:'unknown'},sources:[{provider:'virasat',url:'https://example.test/v'}]});
  const district=()=>ev({id:'d',slug:'d',title:'Comedy night',startAt:'2030-01-10T19:00:00+05:30',pricing:{type:'unknown'},sources:[{provider:'district',url:'https://example.test/d'}]});
  const full=()=>mergeAndWrite([{source:'virasat',events:[virasat()]},{source:'district',events:[district()]}]);
  const districtOnly=()=>mergeAndWrite([{source:'district',events:[district()]}]);
  const file=()=>fs.readFile('data/events.json','utf8');
  await full();
  const afterFull=await file();
  await districtOnly();
  assert.equal(await file(),afterFull,'the District-only run keeps the stored Virasat session byte for byte');
  await full();
  assert.equal(await file(),afterFull,'and the next full run changes nothing either');
  const [first,second]=JSON.parse(afterFull);
  assert.equal(first.id,'d','events at the same time are ordered by id');
  assert.deepEqual(Object.keys(second.venue),['name','address','city','area','areaFrom','geo','geoFrom']);
});

test('two hand-written copies of one event match on exact times and a shared word in title and venue', async () => {
  const { sameEvent } = await import('../ingest/merge.mjs');
  const form = { title: 'Kukur diwas', startAt: '2026-11-07T11:30:00+05:30', endAt: '2026-11-07T14:00:00+05:30', venue: { name: 'Samarth NGO' }, sources: [{ provider: 'manual', url: 'https://forms.gle/x' }] };
  const post = { title: 'Celebrate Kukur Tihar With Us', startAt: '2026-11-07T11:30:00+05:30', endAt: '2026-11-07T14:00:00+05:30', venue: { name: 'Samarth India dog home, Phulsaini' },
    sources: [{ provider: 'manual', url: 'https://www.instagram.com/p/x' }, { provider: 'instagram', url: 'https://www.instagram.com/p/x' }] };
  assert.equal(sameEvent(form, post), true);
  assert.equal(sameEvent(form, { ...post, endAt: '2026-11-07T15:00:00+05:30' }), false, 'a different end time');
  assert.equal(sameEvent(form, { ...post, title: 'Dog adoption camp' }), false, 'no word in common');
  assert.equal(sameEvent(form, { ...post, sources: [{ provider: 'allevents', url: 'https://allevents.in/x' }] }), false, 'a listing site names events its own way');
});

test('events sharing a slug each get their own, and keep it', async () => {
  const { withUniqueSlugs } = await import('../ingest/merge.mjs');
  const show = (id, startAt, firstSeenAt) => ({ id, slug: 'daru-badnaam', startAt, firstSeenAt });
  const list = withUniqueSlugs([show('b', '2026-12-06T18:00:00+05:30', '2026-11-02'), show('a', '2026-11-15T16:00:00+05:30', '2026-10-20'), show('c', '2026-11-15', '2026-11-05')]);
  assert.deepEqual(list.map((e) => e.slug), ['daru-badnaam-2026-12-06', 'daru-badnaam', 'daru-badnaam-2026-11-15'], 'the first seen keeps the plain slug');
  assert.deepEqual(withUniqueSlugs(list).map((e) => e.slug), list.map((e) => e.slug), 'stable on the next run');
  const [unseen] = withUniqueSlugs([{ id: 'n', slug: 'quiz', startAt: '2026-12-01' }, { id: 'o', slug: 'quiz', startAt: '2026-11-20', firstSeenAt: '2026-11-01' }]);
  assert.equal(unseen.slug, 'quiz-2026-12-01', 'an event with no first-seen time never takes a stored slug');
  const [reused] = withUniqueSlugs([{ id: 'new', slug: 'quiz', startAt: '2026-12-01', firstSeenAt: '2026-11-09' }], [{ id: 'old', slug: 'quiz' }]);
  assert.equal(reused.slug, 'quiz-2026-12-01', 'an ended event keeps its page address');
});

test('common words alone never make two hand-written events one', async () => {
  const { sameEvent } = await import('../ingest/merge.mjs');
  const post = (title, venue) => ({ title, startAt: '2026-11-21T18:00:00+05:30', endAt: '2026-11-21T20:00:00+05:30', venue: { name: venue }, sources: [{ provider: 'instagram', url: `https://www.instagram.com/p/${title}` }] });
  assert.equal(sameEvent(post('Poetry night at the club', 'Cafe Ivy, Dehradun'), post('Sunday community session: board games', 'Tapri Cafe, Dehradun')), false);
});

test('two incoming events that both match one stored event do not share its id', async t => {
  await inTempDir(t);
  // Stored as one event from two sources. Since then the sources disagree on the day, so this run's copies are
  // not the same event as each other, but each still shares a source link with the stored one.
  const stored=ev({id:'4e90e288934b77c1',slug:'wadali-tour',title:'Wadali Tour',startAt:'2030-01-16T19:00:00+05:30',venue:{name:'Venue To Be Announced',city:'Dehradun'},
    sources:[{provider:'bookmyshow',url:'https://example.test/bms/1'},{provider:'allevents',url:'https://example.test/ae/1'}]});
  await fs.writeFile('data/events.json',JSON.stringify([stored]));
  const fromBms=ev({id:'bms-id',slug:'wadali-tour',title:'Wadali Tour',startAt:'2030-01-16T19:00:00+05:30',venue:{name:'Venue To Be Announced',city:'Dehradun'},sources:[{provider:'bookmyshow',url:'https://example.test/bms/1'}]});
  const fromAe=ev({id:'ae-id',slug:'wadali-tour',title:'Wadali Tour',startAt:'2030-01-17T19:00:00+05:30',venue:{name:'Venue To Be Announced',city:'Dehradun'},sources:[{provider:'allevents',url:'https://example.test/ae/1'}]});
  await mergeAndWrite([{source:'bookmyshow',events:[fromBms]},{source:'allevents',events:[fromAe]}]);
  const out=JSON.parse(await fs.readFile('data/events.json','utf8'));
  assert.equal(out.length,2);
  assert.equal(new Set(out.map(e=>e.id)).size,2,'every event has its own id');
  assert.equal(new Set(out.map(e=>e.slug)).size,2,'and its own slug');
});

test('one event with no shared title words, copied description and starts an hour apart is one event', async () => {
  const { sameEvent } = await import('../ingest/merge.mjs');
  const text = 'Say goodbye to 2026 in style SS Entertainment presents the New Years Eve Gala 2027 a night of great food music and celebration at the open air Maya Farm GMS Road Dehradun. Enjoy an all inclusive evening';
  const district = ev({ title: 'New Year Eve', startAt: '2026-12-31T14:00:00.000Z', endAt: '2026-12-31T18:15:00.000Z', description: text, venue: { name: 'Maya Farm', address: 'Dehradun', city: 'Dehradun' } });
  const bms = ev({ title: 'New Year Party 2027 Dehradun - NYE EVE MAYA FARM', startAt: '2026-12-31T20:30:00+05:30', endAt: '2027-01-01T00:30:00+05:30', description: text.replace('Dehradun.', 'Dehradun'), venue: { name: 'Maya Farm', city: 'Dehradun' } });
  assert.equal(sameEvent(district, bms), true);
  assert.equal(sameEvent(district, { ...bms, startAt: '2026-12-31T22:00:00+05:30' }), false, 'two hours apart is a different session');
  assert.equal(sameEvent(district, { ...bms, description: 'A short blurb.' }), false, 'a short or different description proves nothing');
  assert.equal(sameEvent(district, { ...bms, venue: { name: 'Rumours', city: 'Dehradun' } }), false, 'another venue');
  assert.equal(sameEvent({ ...district, title: 'Gala 2026' }, { ...bms, title: 'Gala 2027' }), false, 'titles with different numbers');
  // Same-day workshops at one venue stay separate: their descriptions differ.
  const workshop = (title, description) => ev({ title, startAt: '2026-12-05T13:15:00+05:30', description, venue: { name: 'Third Wave Coffee, Rajpur Road', city: 'Dehradun' } });
  assert.equal(sameEvent(workshop('Pottery Workshop', 'Play With Clay: hands-on hand-building experience. This event offers a relaxed session for beginners and friends.'), workshop('Perfume Making Workshop', 'Perfume Making Workshop: craft your signature scent. Dive into the world of fragrance and blend a bottle to take home.')), false);
});

test('ends a minute either side of midnight do not count as different days', async () => {
  const { sameEvent } = await import('../ingest/merge.mjs');
  const mos = (title, endAt) => ev({ title, startAt: '2026-12-25T19:00:00+05:30', endAt, venue: { name: 'Ministry of Sound Dehradun', city: 'Dehradun' } });
  assert.equal(sameEvent(mos('Vandana Ki Sufi Baithak, Christmas Special at MOS', '2026-12-26T00:00:00+05:30'), mos('Vandana Ki Sufi Baithak – Christmas Special at Ministry of Sound', '2026-12-25T23:59:00+05:30')), true);
  const course = (title, endAt) => ev({ title, startAt: '2026-11-02T07:00:00+05:30', endAt, venue: { name: 'Kunwar Yoga Classes', city: 'Dehradun' } });
  assert.equal(sameEvent(course('Kunwar Yoga 100-Hour course in Dehradun', '2026-11-13T20:00:00+05:30'), course('Kunwar Yoga Hour course Dehradun intake', '2026-11-14T08:00:00+05:30')), false, 'ends twelve hours apart on different days');
});

test('two incoming listings that both match one stored event, and start together at one venue, join it as one event', async t => {
  await inTempDir(t);
  const venue = { name: 'Rumours', city: 'Dehradun' };
  const stored = ev({ id: 'ee11', slug: 'nye-rumours', title: "New Year's Eve | Rumours | Dehradun", startAt: '2030-12-31T19:00:00+05:30', venue,
    sources: [{ provider: 'allevents', url: 'https://example.test/ae/1' }, { provider: 'allevents', url: 'https://example.test/ae/2' }] });
  await fs.writeFile('data/events.json', JSON.stringify([stored]));
  const first = ev({ id: 'x1', slug: 'nye', title: "New Year's Eve", startAt: '2030-12-31T19:00:00+05:30', venue, sources: [{ provider: 'allevents', url: 'https://example.test/ae/1' }] });
  const second = ev({ id: 'x2', slug: 'nye-party', title: 'New Year Party in Dehradun', startAt: '2030-12-31T19:00:00+05:30', venue, sources: [{ provider: 'allevents', url: 'https://example.test/ae/2' }] });
  await mergeAndWrite([{ source: 'allevents', events: [first, second] }]);
  const out = JSON.parse(await fs.readFile('data/events.json', 'utf8'));
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'ee11', 'it keeps the stored id');
  assert.equal(out[0].sources.length, 2);
});

test('a listing with only a city for an address takes the address and area of another listing of the same venue', async t => {
  await inTempDir(t);
  const base = { title: 'New Year Gala', startAt: '2030-12-31T19:30:00+05:30', endAt: '2030-12-31T23:45:00+05:30' };
  const district = ev({ ...base, id: 'd1', slug: 'nye', venue: { name: 'Maya Farm', address: 'Dehradun', city: 'Dehradun' }, sources: [{ provider: 'district', url: 'https://example.test/d' }] });
  const bms = ev({ ...base, id: 'b1', slug: 'nye-2', venue: { name: 'Maya Farm', address: '701, W Canal Road, Gangotri Vihar, Majra, Dehradun, Uttarakhand 248002, India', area: 'Majra', city: 'Dehradun' }, sources: [{ provider: 'bookmyshow', url: 'https://example.test/b' }] });
  await mergeAndWrite([{ source: 'district', events: [district] }, { source: 'bookmyshow', events: [bms] }]);
  const out = JSON.parse(await fs.readFile('data/events.json', 'utf8'));
  assert.equal(out.length, 1);
  assert.equal(out[0].sources.length, 2);
  assert.equal(out[0].venue.area, 'Majra');
  assert.match(out[0].venue.address, /Gangotri Vihar, Majra/);
});

test('an address is not replaced by another listing\'s when it already says where, and a different venue lends nothing', async t => {
  await inTempDir(t);
  const base = { title: 'Open Mic', startAt: '2030-12-05T19:00:00+05:30' };
  const a = ev({ ...base, id: 'a1', slug: 'mic-a', venue: { name: 'Cafe Ivy', address: '12 Rajpur Road', city: 'Dehradun' }, sources: [{ provider: 'district', url: 'https://example.test/a' }] });
  const b = ev({ ...base, id: 'b2', slug: 'mic-b', venue: { name: 'Cafe Ivy', address: '99 Other Road, Malsi', area: 'Malsi', city: 'Dehradun' }, sources: [{ provider: 'allevents', url: 'https://example.test/b' }] });
  await mergeAndWrite([{ source: 'district', events: [a] }, { source: 'allevents', events: [b] }]);
  const [one] = JSON.parse(await fs.readFile('data/events.json', 'utf8'));
  assert.equal(one.venue.address, '12 Rajpur Road', 'an address that says where is kept');
  assert.equal(one.venue.area, 'Rajpur', 'and its own area is read from it, not borrowed');
});

test('an event no longer in the curated list stops counting as hand-checked, so a rejection can remove it', async t => {
  await inTempDir(t);
  const url = 'https://example.test/ae/1';
  const stored = ev({ id: 'st1', slug: 'thin', title: 'Thin Listing', startAt: '2030-12-05T19:00:00+05:30',
    sources: [{ provider: 'manual', url }, { provider: 'allevents', url }] });
  await fs.writeFile('data/events.json', JSON.stringify([stored]));
  await fs.mkdir('data/review', { recursive: true });
  await fs.writeFile('data/review/decisions.json', JSON.stringify({ lead1: { decision: 'rejected', title: 'Thin Listing', at: '2030-01-01T00:00:00Z', sourceUrl: url } }));
  await fs.writeFile('data/curated-events.json', '[]');
  const listing = ev({ id: 'in1', slug: 'thin', title: 'Thin Listing', startAt: '2030-12-05T19:00:00+05:30', sources: [{ provider: 'allevents', url }] });
  await mergeAndWrite([{ source: 'allevents', events: [listing] }]);
  assert.deepEqual(JSON.parse(await fs.readFile('data/events.json', 'utf8')), [], 'the rejected listing is gone');
});

test('an event still in the curated list keeps its manual source and stays, whatever is rejected', async t => {
  await inTempDir(t);
  const url = 'https://example.test/ae/2';
  const curated = ev({ id: 'cu1', slug: 'kept', title: 'Kept Event', startAt: '2030-12-05T19:00:00+05:30', sources: [{ provider: 'manual', url }] });
  const stored = ev({ id: 'st2', slug: 'kept', title: 'Kept Event', startAt: '2030-12-05T19:00:00+05:30', sources: [{ provider: 'manual', url }, { provider: 'allevents', url }] });
  await fs.writeFile('data/events.json', JSON.stringify([stored]));
  await fs.mkdir('data/review', { recursive: true });
  await fs.writeFile('data/review/decisions.json', JSON.stringify({ lead2: { decision: 'rejected', title: 'Kept Event', at: '2030-01-01T00:00:00Z', sourceUrl: url } }));
  await fs.writeFile('data/curated-events.json', JSON.stringify([curated]));
  const listing = ev({ id: 'in2', slug: 'kept', title: 'Kept Event', startAt: '2030-12-05T19:00:00+05:30', sources: [{ provider: 'allevents', url }] });
  await mergeAndWrite([{ source: 'allevents', events: [listing] }]);
  const out = JSON.parse(await fs.readFile('data/events.json', 'utf8'));
  assert.equal(out.length, 1);
  assert.ok(out[0].sources.some((s) => s.provider === 'manual'), 'a hand-checked event is never removed by a rejected link');
});

test('an area the ingest worked out is worked out again, so a corrected or removed venue row applies to stored events', async t => {
  await inTempDir(t);
  const incoming = () => ev({ id: 'g1', slug: 'g', title: 'NYE', startAt: '2030-12-31T19:00:00+05:30', venue: { name: 'goSTOPS Mussoorie, Clock Tower', address: 'Mussoorie', city: 'Dehradun', geo: { lat: 30.45, lng: 78.08 } }, sources: [{ provider: 'district', url: 'https://example.test/g' }] });
  const run = async (table) => {
    await fs.writeFile('data/venues.json', JSON.stringify(table));
    await mergeAndWrite([{ source: 'district', events: [incoming()] }]);
    return JSON.parse(await fs.readFile('data/events.json', 'utf8'))[0].venue;
  };
  const first = await run([]);
  assert.deepEqual([first.area, first.areaFrom], ['Clock Tower', 'text'], 'read from the name until a row says otherwise');
  const fixed = await run([{ name: 'goSTOPS Mussoorie', match: ['gostops mussoorie'], area: 'Mussoorie', source: 'https://example.test/' }]);
  assert.deepEqual([fixed.area, fixed.areaFrom], ['Mussoorie', 'table'], 'a new row corrects the stored area');
  const changed = await run([{ name: 'goSTOPS Mussoorie', match: ['gostops mussoorie'], area: 'Landour', source: 'https://example.test/' }]);
  assert.equal(changed.area, 'Landour', 'and a corrected row corrects it again');
  const removed = await run([]);
  assert.deepEqual([removed.area, removed.areaFrom], ['Clock Tower', 'text'], 'a removed row goes back to the rule');
});

test('an area a source gave stays, whatever the venue table says', async t => {
  await inTempDir(t);
  await fs.writeFile('data/venues.json', JSON.stringify([{ name: 'Maya Farm', match: ['maya farm'], area: 'Elsewhere', source: 'https://example.test/' }]));
  const incoming = ev({ id: 's1', slug: 's', title: 'Gala', startAt: '2030-12-31T19:00:00+05:30', venue: { name: 'Maya Farm', address: 'Canal Road, Majra', area: 'Majra', city: 'Dehradun', geo: { lat: 30.28, lng: 77.99 } }, sources: [{ provider: 'bookmyshow', url: 'https://example.test/s' }] });
  await mergeAndWrite([{ source: 'bookmyshow', events: [structuredClone(incoming)] }]);
  await mergeAndWrite([{ source: 'bookmyshow', events: [structuredClone(incoming)] }]);
  const [one] = JSON.parse(await fs.readFile('data/events.json', 'utf8'));
  assert.deepEqual([one.venue.area, one.venue.areaFrom], ['Majra', undefined]);
});

test('an area stored before the areaFrom mark that the rules would give again is worked out again', async t => {
  await inTempDir(t);
  await fs.writeFile('data/venues.json', JSON.stringify([{ name: 'goSTOPS Mussoorie', match: ['gostops mussoorie'], area: 'Mussoorie', source: 'https://example.test/' }]));
  const venue = { name: 'goSTOPS Mussoorie, Clock Tower', address: 'Mussoorie', area: 'Clock Tower', city: 'Dehradun', geo: { lat: 30.45, lng: 78.08 } };
  const stored = ev({ id: 'g2', slug: 'g2', title: 'NYE', startAt: '2030-12-31T19:00:00+05:30', venue, sources: [{ provider: 'district', url: 'https://example.test/g2' }] });
  await fs.writeFile('data/events.json', JSON.stringify([stored]));
  await mergeAndWrite([{ source: 'district', events: [{ ...stored, venue: { ...venue, area: undefined } }] }]);
  const [one] = JSON.parse(await fs.readFile('data/events.json', 'utf8'));
  assert.equal(one.venue.area, 'Mussoorie');
  // A stored area nothing in the rules explains (a source's own) is kept.
  const source = ev({ id: 'g3', slug: 'g3', title: 'Show', startAt: '2030-12-30T19:00:00+05:30', venue: { name: 'Hall Nine', address: 'Dehradun', area: 'Selaqui', city: 'Dehradun' }, sources: [{ provider: 'district', url: 'https://example.test/g3' }] });
  await fs.writeFile('data/events.json', JSON.stringify([source]));
  await mergeAndWrite([{ source: 'district', events: [{ ...source, venue: { ...source.venue, area: undefined } }] }]);
  const two = JSON.parse(await fs.readFile('data/events.json', 'utf8')).find((e) => e.id === 'g3');
  assert.equal(two.venue.area, 'Selaqui', 'kept: nothing derives it');
});

test('a saved SortMyScene /events/ link is replaced, not listed beside the new one, on upcoming and ended events',async t=>{
  await inTempDir(t);
  const old=(slug)=>({provider:'sortmyscene',url:`https://sortmyscene.com/events/${slug}`,externalId:slug});
  const stored=ev({id:'keep',slug:'keep',sources:[old('night')],sequence:2});
  const ended=ev({id:'gone',slug:'gone',startAt:new Date(Date.now()-3*86400_000).toISOString(),sources:[old('gone')]});
  const read=async (file)=>JSON.parse(await fs.readFile(`data/${file}.json`,'utf8'));
  await fs.writeFile('data/events.json',JSON.stringify([stored]));
  await fs.writeFile('data/past-events.json',JSON.stringify([ended]));
  await mergeAndWrite([]);
  assert.equal((await read('events'))[0].sources[0].url,'https://sortmyscene.com/event/night','corrected even when the source did not run');
  assert.equal((await read('past-events'))[0].sources[0].url,'https://sortmyscene.com/event/gone');
  await fs.writeFile('data/events.json',JSON.stringify([stored]));
  const listed=ev({id:'new',slug:'new',sources:[{...old('night'),url:'https://sortmyscene.com/event/night'}]});
  await mergeAndWrite([{source:'sortmyscene',events:[listed]}]);
  const out=await read('events');
  assert.equal(out.length,1);
  assert.deepEqual([out[0].id,out[0].slug,out[0].sequence,out[0].sources.map(s=>s.url)],['keep','keep',2,['https://sortmyscene.com/event/night']]);
});

test('every row in the venue table finds its own venue first, so no earlier phrase takes it over', async () => {
  const venues = JSON.parse(await fs.readFile(new URL('../data/venues.json', import.meta.url), 'utf8')).filter((v) => !v.unchecked);
  for (const row of venues) assert.equal(knownVenueFor({ name: row.name }, venues)?.name, row.name);
});
