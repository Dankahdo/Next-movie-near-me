// Reads AMC showtimes from the public pages of CinemaClock.
// AMC's own site blocks automated requests; CinemaClock accepts them and its robots.txt allows these pages.
const SITE = 'https://www.cinemaclock.com';
const USER_AGENT = 'personal-showtimes-reader/1.0';
const THEATRE_TTL_MS = 15 * 60_000; // schedules rarely change during the day
const TOWN_TTL_MS = 24 * 3600_000;
export const MAX_THEATRES = 8;

// Problems worth showing to the user as they are.
export class SiteError extends Error {}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', bull: '•', eacute: 'é' };
const text = (html) =>
  html
    .replace(/<!--[\s\S]*?-->|<[^>]*>/g, ' ')
    .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
      hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : (NAMED[name] ?? all))
    .replace(/\s+/g, ' ')
    .trim();

// "St. Louis, MO" -> "st-louis-mo"
export function townSlug(town) {
  const m = town.trim().toLowerCase().match(/^(.+?)[\s,]+([a-z]{2})$/);
  const city = m?.[1].normalize('NFD').replace(/[\u0300-\u036f.']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return city ? `${city}-${m[2]}` : null;
}

// AMCs around a town, nearest first. Places with no movies listed are closed.
export function parseTown(html) {
  const blocks = html.split('<div class="cinemablock ').slice(1);
  if (!blocks.length) throw new SiteError("CinemaClock's theatre list couldn't be read. Its layout may have changed.");
  return blocks
    .filter((b) => /\bamc\b/.test(b.slice(0, b.indexOf('"'))) && /data-mids="\[\d/.test(b))
    .map((b) => ({
      id: b.match(/href="\/movie-theaters\/([\w-]+)"/)?.[1],
      name: text(b.match(/<h3>([\s\S]*?)<\/h3>/)?.[1] ?? ''),
      miles: Number(b.match(/data-distance="([\d.]+)"/)?.[1]),
    }))
    .filter((t) => t.id && t.name && Number.isFinite(t.miles))
    .sort((a, b) => a.miles - b.miles);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// "Dec 13" has no year, so use whichever year lands closest to now.
function dayFrom(label, now) {
  const m = label.match(/([a-z]{3})[a-z]* (\d{1,2})/i);
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  if (month < 0) return null;
  const year = new Date(now).getFullYear();
  return [year - 1, year, year + 1]
    .map((y) => new Date(y, month, Number(m[2])))
    .sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
}

// Each theatre page links to that theatre on AMC's site, e.g.
// https://www.amctheatres.com/movie-theatres/los-angeles/amc-burbank-16/
export function amcLink(html) {
  const m = html.match(/https?:\/\/(?:www\.)?amctheatres\.com\/movie-theatres\/([\w-]+\/[\w-]+)/i);
  return m ? `https://www.amctheatres.com/movie-theatres/${m[1]}/showtimes` : null;
}

const ORDINARY = /standard auditorium|reserved seating|laser at amc/gi;

// Times are read in this computer's time zone, which matches theatres near you.
export function parseTheatre(html, now) {
  if (!html.includes('id="timesBlock"')) throw new SiteError("couldn't be read");
  const blocks = html.split(/<div id="moviecin[^"]*" class="showtimeblock/).slice(1);
  if (blocks.length && !html.includes('data-time="')) throw new SiteError("couldn't be read");

  const showings = [];
  for (const block of blocks) {
    const poster = block.match(/data-src='(\/images\/posters\/[^']+)'/)?.[1];
    const about = block.match(/<p class='moviegenre'>([\s\S]*?)<\/p>/)?.[1] ?? '';
    const movie = {
      name: text(block.match(/<h3 class='movietitle[^>]*>([\s\S]*?)<\/h3>/)?.[1] ?? ''),
      facts: [text(about.match(/<span class='rtUS'>([^<]*)/)?.[1] ?? ''), about.match(/\b\d+h(?:\d+m)?/)?.[0]]
        .filter(Boolean).join(' · '),
      poster: poster ? SITE + poster : null,
    };
    if (!movie.name) continue;

    for (const part of block.split('class="filall').slice(1)) {
      const format = text(part.match(/<p class="timesalso">([\s\S]*?)<\/p>/)?.[1] ?? '')
        .replace(ORDINARY, '').split('•').map((f) => f.trim()).filter(Boolean).join(' · ');

      for (const [, label, times] of part.matchAll(/class="timesdate">([^<]*)<\/span><\/u><i>([\s\S]*?)<\/i>/g)) {
        const day = dayFrom(label, now);
        if (!day) continue;
        let previous = -1;
        let nextDay = 0;
        for (const [, hhmm, ticket] of times.matchAll(/data-time="(\d{3,4})"(?: id="(tix\d+)")?/g)) {
          // 12:15am listed after evening times belongs to the next calendar day.
          if (Number(hhmm) < previous) nextDay = 1;
          previous = Number(hhmm);
          const start = new Date(day.getFullYear(), day.getMonth(), day.getDate() + nextDay,
            Number(hhmm.slice(0, -2)), Number(hhmm.slice(-2))).getTime();
          // This address forwards to AMC's page for this exact showing.
          showings.push({ movie, format, start, seats: ticket ? `${SITE}/buy-tickets/${ticket}` : null });
        }
      }
    }
  }
  return showings;
}

export function createSource({ fetch = globalThis.fetch } = {}) {
  const cache = new Map();

  async function get(path, ttl) {
    for (const [k, v] of cache) if (Date.now() > v.until) cache.delete(k);
    if (cache.has(path)) return cache.get(path);
    let res;
    let html;
    try {
      res = await fetch(SITE + path, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(20_000),
      });
      html = await res.text();
    } catch {
      throw new SiteError("couldn't be reached");
    }
    if (res.status !== 200) throw new SiteError(`returned an error (${res.status})`);
    const page = { html, url: res.url, until: Date.now() + ttl };
    cache.set(path, page);
    return page;
  }

  async function amcsNear(town) {
    const slug = townSlug(town);
    if (!slug) throw new SiteError('Enter your town with its state, like "Burbank, CA".');
    const path = `/${slug}/movie-theaters`;
    let page;
    try {
      page = await get(path, TOWN_TTL_MS);
    } catch (err) {
      throw err instanceof SiteError ? new SiteError(`CinemaClock ${err.message}.`) : err;
    }
    // Unknown towns get redirected to the general theatre page.
    if (page.url && !page.url.includes(slug)) {
      throw new SiteError(`CinemaClock doesn't know "${town}". Check the spelling or try a bigger town nearby.`);
    }
    return parseTown(page.html);
  }

  async function findSoon({ town, maxMiles, windowMin, now = Date.now() }) {
    const inRange = (await amcsNear(town)).filter((t) => t.miles <= maxMiles);
    const theatres = inRange.slice(0, MAX_THEATRES);
    const notes = [];
    if (!theatres.length) notes.push(`No AMC within ${maxMiles} miles of ${town}.`);
    if (inRange.length > theatres.length) notes.push(`Checked the ${MAX_THEATRES} nearest of ${inRange.length} AMCs in range.`);

    const found = [];
    let area = ''; // AMC's name for this area, e.g. /los-angeles, from the nearest theatre that has it
    for (const t of theatres) { // one at a time, to go easy on the site
      const path = `/movie-theaters/${t.id}`;
      try {
        const { html } = await get(path, THEATRE_TTL_MS);
        const amc = amcLink(html);
        area ||= amc ? `/${amc.split('/')[4]}` : '';
        for (const s of parseTheatre(html, now)) {
          found.push({ ...s, theatre: t.name, miles: t.miles, amc });
        }
      } catch (err) {
        if (!(err instanceof SiteError)) throw err;
        notes.push(`${t.name} ${err.message}, so it's missing here.`);
      }
    }

    const movies = new Map();
    found
      .filter((s) => s.start >= now && s.start <= now + windowMin * 60_000)
      .sort((a, b) => a.start - b.start || a.miles - b.miles)
      .forEach(({ movie, seats, amc, ...showing }) => {
        // Best link available: this showing, else the theatre, else AMC's page for the area.
        if (seats) Object.assign(showing, { url: seats, linkText: 'Pick seats' });
        else if (amc) Object.assign(showing, { url: amc, linkText: 'AMC showtimes' });
        else Object.assign(showing, { url: `https://www.amctheatres.com/movie-theatres${area}`, linkText: 'Find on AMC' });
        if (!movies.has(movie.name)) movies.set(movie.name, { ...movie, showings: [] });
        movies.get(movie.name).showings.push(showing);
      });
    return { now, movies: [...movies.values()], notes };
  }

  return { findSoon };
}
