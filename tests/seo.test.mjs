import test from 'node:test';
import assert from 'node:assert/strict';
import {eventJsonLd,eventTitleTag,eventSummary} from '../src/lib/seo.mjs';
import {sourceLabel} from '../src/lib/sources.mjs';

const ev=(over={})=>({
  title:'Doon Music Night',startAt:'2026-10-18T09:30:00.000Z',venue:{name:'Rajpur Road Hall',address:'12 Rajpur Road',area:'Rajpur',city:'Dehradun'},
  pricing:{type:'paid',minPrice:800,currency:'INR'},sources:[{provider:'district',url:'https://example.test/e'}],...over
});
const opts={pageUrl:'https://doon.today/events/doon-music-night/',imageUrl:'https://doon.today/og-default.png'};

test('Event JSON-LD has what Google needs for a rich result',()=>{
  const ld=eventJsonLd(ev(),opts);
  assert.equal(ld['@type'],'Event');
  assert.equal(ld.name,'Doon Music Night');
  assert.equal(ld.startDate,'2026-10-18T15:00:00+05:30','an instant is written as Dehradun time, with its offset');
  assert.equal(ld.location.name,'Rajpur Road Hall');
  assert.equal(ld.location.address.addressLocality,'Dehradun');
  assert.equal(ld.location.address.addressCountry,'IN');
  assert.deepEqual(ld.image,[opts.imageUrl]);
  assert.deepEqual(ld.offers,{'@type':'Offer',price:800,priceCurrency:'INR',url:'https://example.test/e'});
});

test('dates: offset-less times become IST, date-only stays a date',()=>{
  assert.equal(eventJsonLd(ev({startAt:'2026-10-18T15:00:00'}),opts).startDate,'2026-10-18T15:00:00+05:30');
  assert.equal(eventJsonLd(ev({startAt:'2026-10-21'}),opts).startDate,'2026-10-21');
  assert.equal(eventJsonLd(ev({endAt:'2026-10-18T12:00:00+05:30'}),opts).endDate,'2026-10-18T12:00:00+05:30');
  assert.equal(eventJsonLd(ev({endAt:'2026-10-18T18:15:00.000Z'}),opts).endDate,'2026-10-18T23:45:00+05:30','the end too');
  assert.equal(eventJsonLd(ev({startAt:'2026-12-31T20:30:00.000Z'}),opts).startDate,'2027-01-01T02:00:00+05:30','across midnight');
});

test('an unreadable date is passed through, not thrown on',()=>{
  assert.equal(eventJsonLd(ev({endAt:'2026-13-40T10:00:00Z'}),opts).endDate,'2026-13-40T10:00:00Z');
});

test('free and unknown prices',()=>{
  const free=eventJsonLd(ev({pricing:{type:'free',currency:'INR'}}),opts);
  assert.equal(free.isAccessibleForFree,true);
  assert.equal(free.offers.price,0);
  assert.equal(eventJsonLd(ev({pricing:{type:'unknown',currency:'INR'}}),opts).offers,undefined);
});

test('the summary reads as one line with place, price and a trimmed description',()=>{
  assert.equal(eventSummary(ev()),'Sun, 18 Oct, 3:00 pm at Rajpur Road Hall, Rajpur, Dehradun. From ₹800.');
  const long=eventSummary(ev({description:'word '.repeat(100)}));
  assert.ok(long.length<=200);
  assert.ok(long.endsWith('…'),'with no sentence to stop at, it cuts at a word');
  const sentences=eventSummary(ev({description:'First sentence here. '.repeat(3)+'Second part runs on and on '.repeat(10)}));
  assert.ok(sentences.length<=200);
  assert.ok(sentences.endsWith('here.'),'it stops at the end of a whole sentence');
  assert.match(eventSummary(ev({startAt:'2026-10-21'})),/^Wed, 21 Oct at /,'date-only events show no time');
});

test('source names are readable',()=>{
  assert.equal(sourceLabel('district'),'District');
  assert.equal(sourceLabel('literaturefestival'),'Dehradun Literature Festival');
  assert.equal(sourceLabel('unknown-source'),'unknown-source');
});

test('the place carries the venue coordinates when the event has them',()=>{
  const ld=eventJsonLd(ev({venue:{name:'Rajpur Road Hall',city:'Dehradun',geo:{lat:30.3431,lng:78.0482}}}),opts);
  assert.deepEqual(ld.location.geo,{'@type':'GeoCoordinates',latitude:30.3431,longitude:78.0482});
  assert.equal('geo' in eventJsonLd(ev(),opts).location,false,'none without coordinates');
});

test('an address that is only the city is not a street address',()=>{
  assert.equal(eventJsonLd(ev({venue:{name:'Hall',address:'Dehradun',city:'Dehradun'}}),opts).location.address.streetAddress,undefined);
});

test('a price range becomes an AggregateOffer, and the summary shows the range',()=>{
  const e=ev({pricing:{type:'paid',minPrice:1500,maxPrice:4000,currency:'INR'}});
  assert.deepEqual(eventJsonLd(e,opts).offers,{'@type':'AggregateOffer',lowPrice:1500,highPrice:4000,priceCurrency:'INR',url:'https://example.test/e'});
  assert.match(eventSummary(e),/₹1,500–4,000\./);
});

test('an event on specific dates offers its next session, not the span as one run',()=>{
  const gharEv=ev({startAt:'2026-10-31T10:30:00.000Z',endAt:'2026-12-20T12:30:00.000Z',occurrences:['2026-10-31T10:30:00.000Z','2026-11-22T10:30:00.000Z']});
  const ld=eventJsonLd(gharEv,opts);
  assert.equal(ld.endDate,undefined);
  assert.ok(ld.startDate);
  assert.equal(eventJsonLd(ev({endAt:'2026-10-18T12:00:00+05:30'}),opts).endDate,'2026-10-18T12:00:00+05:30');
});

test('the title tag has the day and the city, and always fits in 60 characters',()=>{
  assert.equal(eventTitleTag(ev({title:'New Year Eve',startAt:'2026-12-31T14:00:00.000Z'})),'New Year Eve in Dehradun · 31 Dec — doon.today');
  assert.equal(eventTitleTag(ev({title:'Doon Music Night'})),'Doon Music Night · 18 Oct — doon.today','the name already says Doon');
  assert.equal(eventTitleTag(ev({title:'Rajpur Nature Festival Dehradun'})),'Rajpur Nature Festival Dehradun · 18 Oct — doon.today','no second city');
  assert.equal(eventTitleTag(ev({title:'Open Mic',startAt:'2026-10-21'})),'Open Mic in Dehradun · 21 Oct — doon.today','a date-only event');
  assert.equal(eventTitleTag(ev({title:'Open Mic',startAt:'2026-12-31T20:30:00.000Z'})),'Open Mic in Dehradun · 1 Jan — doon.today','the day in Dehradun, not in UTC');
  const long=eventTitleTag(ev({title:'Virasat 2026: A very long programme title that goes on and on and on for far too long'}));
  assert.ok(long.length<=60);
  assert.match(long,/… · 18 Oct$/,'the name is cut, the day stays, and the site name makes room');
  const near=eventTitleTag(ev({title:'A title of exactly the right length for it'}));
  assert.ok(near.length<=60&&near.includes(' · 18 Oct')&&!near.includes('in Dehradun'),'the city is left out when it does not fit');
  assert.equal(eventTitleTag(ev({title:'NYE Edit at goSTOPS',venue:{name:'goSTOPS Mussoorie, Clock Tower',address:'Mussoorie',city:'Dehradun'}})),'NYE Edit at goSTOPS · 18 Oct — doon.today','an event in Mussoorie is not placed in Dehradun');
  assert.equal(eventTitleTag(ev({title:'Trail walk',venue:{name:'Trail',area:'Matogi',city:'Dehradun'}})),'Trail walk · 18 Oct — doon.today');
  const series=eventTitleTag(ev({title:'Quiz Night',startAt:'2026-10-01T09:30:00.000Z',endAt:'2026-12-20T12:30:00.000Z',occurrences:['2026-10-01T09:30:00.000Z','2099-11-22T10:30:00.000Z']}),60);
  assert.match(series,/ · 22 Nov — doon\.today$/,'a multi-session event shows its next session');
});

test('the structured data names the organizer, the right town and only real venue names',()=>{
  assert.deepEqual(eventJsonLd(ev({organizer:'Doon Runners'}),opts).organizer,{'@type':'Organization',name:'Doon Runners'});
  assert.equal('organizer' in eventJsonLd(ev(),opts),false);
  const at=(venue)=>eventJsonLd(ev({venue:{city:'Dehradun',...venue}}),opts).location;
  assert.equal(at({name:'goSTOPS Mussoorie'}).address.addressLocality,'Mussoorie');
  assert.equal(at({name:'Char Dukan',area:'Landour'}).address.addressLocality,'Mussoorie');
  assert.equal(at({name:'Studio XO',address:'Mussoorie Diversion, Rajpur Road'}).address.addressLocality,'Dehradun');
  assert.equal(at({name:'Cafe',address:'12 Mussoorie Road, Dehradun'}).address.addressLocality,'Dehradun');
  assert.equal(at({name:'Regal Manor: Dehradun',address:'Diversion Road, Malsi, Mussoorie, Dehradun',area:'Malsi'}).address.addressLocality,'Dehradun');
  assert.equal(at({name:'Dehradun to Mussoorie'}).address.addressLocality,'Dehradun');
  assert.equal(at({name:'Gateway, Haridwar Bypass'}).address.addressLocality,'Dehradun');
  assert.match(eventSummary(ev({venue:{name:'goSTOPS',area:'Mussoorie',city:'Dehradun'}})),/at goSTOPS, Mussoorie\. /,'the description names the same town');
  for(const name of ['Dehradun','Venue To Be Announced: Dehradun','TBA']) assert.equal('name' in at({name}),false,name);
});

test('a long name drops the site suffix before it is cut',()=>{
  const title=eventTitleTag(ev({title:'An Evening of Ghazals and Old Film Songs by Candlelight'}));
  assert.equal(title,'An Evening of Ghazals and Old Film Songs by… · 18 Oct');
  assert.ok(title.length<=60);
  assert.ok(!title.includes('doon.today'));
  assert.ok(eventTitleTag(ev({title:'Sunday Social Run Club Meet at the Park'})).startsWith('Sunday Social Run Club Meet at the Park'),'not cut when it fits without the suffix');
});
