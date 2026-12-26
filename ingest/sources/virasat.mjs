import {fetchText} from '../lib/http.mjs';
import {stableId,slugify,stripHtml,nowIso} from '../lib/utils.mjs';

const PROGRAMME='https://reachvirasat.org/programme';
// Ticketed performances are published whatever their category: the programme gives most headline acts
// (bands, fusion, tributes) no category at all, so a whitelist of categories silently dropped them.
// Non-performance categories (a vintage car rally, talks) are not ticketed, and ceremonies and
// ceremonies are skipped by title. A slot still marked "to be announced" is listed as such, so the time
// is on the site before the act is named.
const NOT_A_PERFORMANCE=/\binauguration\b/i;
const TO_BE_ANNOUNCED=/^(to be announced|tba)\b/i;
const DANCE=/\b(kathak|bharatnatyam|bharatanatyam|odissi|kuchipudi|dance|tridhara)\b/i;
const MONTHS={january:1,february:2,march:3,april:4,may:5,june:6,july:7,august:8,september:9,october:10,november:11,december:12};

// The festival runs for a few weeks a year. Outside it the programme page lists no days: after the last day, or
// before the line-up is published, when it says it is being finalised. Neither is a failure. The page seems to show
// that line whenever it has no days, so during the festival's own dates it doesn't count: a page with no days then,
// or one that changed, still fails and gets noticed.
const NOT_PUBLISHED=/programme is being finalised/i;
// "23 Oct – 6 Nov 2026", or "3 – 17 Oct 2027" within one month.
const DATE_RANGE=/\b(\d{1,2})(?:\s+([A-Za-z]{3,}))?\s*(?:-|–|—|to)\s*(\d{1,2})\s+([A-Za-z]{3,}),?\s+(20\d{2})\b/;

const monthNumber=(name)=>Object.entries(MONTHS).find(([full])=>full.startsWith(name.toLowerCase()))?.[1];

// The festival's first and last moments in India, from the dates the page shows; null when it shows none.
function festivalDates(text) {
  const [,firstDay,firstMonth,lastDay,lastMonth,year]=text.match(DATE_RANGE) ?? [];
  if(!year) return null;
  const at=(day,monthName,time)=>Date.parse(`${year}-${String(monthNumber(monthName)).padStart(2,'0')}-${day.padStart(2,'0')}T${time}+05:30`);
  const from=at(firstDay,firstMonth ?? lastMonth,'00:00:00');
  const until=at(lastDay,lastMonth,'23:59:59');
  return Number.isNaN(from) || Number.isNaN(until) ? null : {from,until};
}

function offSeason(programme,checkedAt) {
  const text=stripHtml(programme);
  const dates=festivalDates(text);
  const now=Date.parse(checkedAt);
  if(dates && now>dates.until) return 'festival over';
  if(NOT_PUBLISHED.test(text) && !(dates && now>=dates.from)) return 'programme not published';
  return null;
}

function localDateTime(year,month,day,time) {
  const match=time.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if(!match) return null;
  const hour=(Number(match[1])%12)+(match[3].toUpperCase()==='PM'?12:0);
  return `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}T${String(hour).padStart(2,'0')}:${match[2]}:00+05:30`;
}

export function parseVirasatProgramme(programme,checkedAt=nowIso()) {
  const year=Number(programme.match(/Virasat\s+(20\d{2})/i)?.[1]);
  const venue=programme.includes('Himalayan Cultural Centre') ? 'Himalayan Cultural Centre' : null;
  const closed=year && !/class=["'][^"']*day-block/i.test(programme) && offSeason(programme,checkedAt);
  if(closed) return {source:'virasat',events:[],diagnostics:{dayBlocks:0,headlineCandidates:0,offSeason:closed}};
  if(!year || !venue) throw new Error('Virasat year or official venue could not be verified');

  const events=[];
  let dayBlocks=0;
  let headlineCandidates=0;
  for(const block of programme.matchAll(/<section\b([^>]*class=["'][^"']*day-block[^"']*["'][^>]*)>([\s\S]*?)<\/section>/gi)) {
    dayBlocks++;
    const dayNumber=Number(block[1].match(/\bid=["']day-(\d+)["']/i)?.[1]);
    const dateText=stripHtml(block[2].match(/<span\s+class=["']ddate["']>([\s\S]*?)<\/span>/i)?.[1]||'');
    const dateMatch=dateText.match(/^(\d{1,2})\s+([A-Za-z]+)$/);
    const day=Number(dateMatch?.[1]);
    const month=MONTHS[dateMatch?.[2]?.toLowerCase()];
    if(!dayNumber || !day || !month) continue;

    for(const article of block[2].matchAll(/<article\b([^>]*)>([\s\S]*?)<\/article>/gi)) {
      const category=article[1].match(/\bdata-cat=["']([^"']*)["']/i)?.[1]?.toLowerCase();
      const ticketed=article[1].match(/\bdata-tix=["']([^"']*)["']/i)?.[1]==='1';
      if(!ticketed) continue;
      const rawTitle=stripHtml(article[2].match(/<div\s+class=["']sx-title["']>([\s\S]*?)<\/div>/i)?.[1]||'');
      if(NOT_A_PERFORMANCE.test(rawTitle)) continue;
      const title=TO_BE_ANNOUNCED.test(rawTitle) ? 'To be announced' : rawTitle;
      headlineCandidates++;
      const timeText=stripHtml(article[2].match(/<div\s+class=["']sx-time["']>([\s\S]*?)<\/div>/i)?.[1]||'');
      const startTime=timeText.match(/\b\d{1,2}:\d{2}\s*[AP]M\b/i)?.[0];
      const endTime=timeText.match(/\bto\s+(\d{1,2}:\d{2}\s*[AP]M)\b/i)?.[1];
      if(!title || !startTime) continue;
      const startAt=localDateTime(year,month,day,startTime);
      const parsedEnd=endTime ? localDateTime(year,month,day,endTime) : null;
      const endAt=parsedEnd && new Date(parsedEnd)>new Date(startAt) ? parsedEnd : undefined;
      if(!startAt) continue;
      const fullTitle=`Virasat ${year}: ${title}`;
      const sourceUrl=`${PROGRAMME}#day-${dayNumber}`;
      const categories=category==='dance'||category==='folk'||DANCE.test(title) ? ['Culture'] : ['Music','Culture'];
      const kind=category ? `${category} performance` : 'performance';
      events.push({
        id:stableId('virasat',year,day,title),
        slug:slugify(fullTitle),
        title:fullTitle,
        description:`Ticketed ${kind} at Virasat ${year}. Check the official programme and ticket page for details.`,
        startAt,...(endAt ? {endAt} : {}),
        venue:{name:`${venue} — Auditorium`,address:'Garhi Cantt',city:'Dehradun'},
        categories,
        pricing:{type:'paid',currency:'INR'},
        sources:[{provider:'virasat',url:sourceUrl,externalId:`${year}-${dayNumber}-${slugify(title)}`,checkedAt,confidence:.95}],
        verificationStatus:'verified',
        curation:{status:'published',score:7},
        firstSeenAt:checkedAt,lastSeenAt:checkedAt,lastCheckedAt:checkedAt
      });
    }
  }
  if(events.length===0) {
    const error=new Error('Virasat programme yielded no dated headline performances');
    error.diagnostics={dayBlocks,headlineCandidates};
    throw error;
  }
  return {source:'virasat',events,diagnostics:{dayBlocks,headlineCandidates,eventsParsed:events.length}};
}

export async function fetchVirasat() {
  return parseVirasatProgramme(await fetchText(PROGRAMME));
}
