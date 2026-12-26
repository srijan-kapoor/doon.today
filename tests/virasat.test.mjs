import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseVirasatProgramme} from '../ingest/sources/virasat.mjs';

const fixture=(name)=>readFile(new URL(`./fixtures/${name}`,import.meta.url),'utf8');

test('Virasat imports only dated, ticketed headline performances',async()=>{
  const result=parseVirasatProgramme(
    await fixture('virasat-programme.html'),
    '2026-10-18T00:00:00.000Z'
  );
  assert.equal(result.events.length,4);
  assert.equal(result.diagnostics.dayBlocks,2);
  assert.equal(result.diagnostics.headlineCandidates,4,'the inauguration and the unticketed rally are not candidates');
  assert.deepEqual(result.events.map(event=>event.title),['Virasat 2026: Inaugural Concert','Virasat 2026: Doon Dance','Virasat 2026: Indian Ocean LIVE','Virasat 2026: To be announced']);
  assert.equal(result.events[0].startAt,'2026-10-23T21:00:00+05:30');
  assert.equal(result.events[0].endAt,'2026-10-23T23:00:00+05:30');
  assert.equal(result.events[1].startAt,'2026-10-24T19:30:00+05:30');
  assert.equal(result.events[1].endAt,undefined);
  const band=result.events[2];
  assert.equal(band.startAt,'2026-10-24T20:00:00+05:30','a ticketed act with no category is published');
  assert.equal(band.endAt,'2026-10-24T22:00:00+05:30');
  assert.deepEqual(band.categories,['Music','Culture']);
  const tba=result.events[3];
  assert.equal(tba.startAt,'2026-10-24T20:00:00+05:30','a slot to be announced is listed at its time');
  assert.equal(tba.endAt,undefined,'an end before the start is dropped');
  assert.equal(result.events[0].venue.city,'Dehradun');
  assert.equal(result.events[0].sources[0].url,'https://reachvirasat.org/programme#day-1');
  assert.equal(result.events[0].verificationStatus,'verified');
});

test('Virasat rejects an unverified venue or empty programme',async()=>{
  const programme=await fixture('virasat-programme.html');
  assert.throws(()=>parseVirasatProgramme(programme.replace('Himalayan Cultural Centre','Unconfirmed venue')),/venue could not be verified/);
  assert.throws(()=>parseVirasatProgramme('<h1>Virasat 2026</h1><p>Himalayan Cultural Centre</p>'),/no dated headline performances/);
});

// The page between festivals: the heading and dates stay, the days are gone.
const emptyProgramme=(body='')=>`<h1>Virasat 2026</h1><div class="dates">31st edition ·
  23 Oct – 6 Nov 2026 · Dehradun</div>${body}`;
const finalising='<div class="prog-tbd">The 2026 programme is being finalised. Please check back.</div>';

test('Virasat lists nothing, without failing, while the programme is not published',()=>{
  const result=parseVirasatProgramme(emptyProgramme(finalising),'2026-10-01T00:00:00.000Z');
  assert.deepEqual(result.events,[]);
  assert.equal(result.diagnostics.offSeason,'programme not published');
});

test('Virasat lists nothing, without failing, after the last day',()=>{
  const result=parseVirasatProgramme(emptyProgramme(),'2026-12-26T00:00:00.000Z');
  assert.deepEqual(result.events,[]);
  assert.equal(result.diagnostics.offSeason,'festival over');
});

test('Virasat still fails on a page without days up to the end of the last day',()=>{
  // 6 Nov, 23:00 in India.
  assert.throws(()=>parseVirasatProgramme(emptyProgramme(),'2026-11-06T17:30:00.000Z'),/venue could not be verified|no dated headline performances/);
});
