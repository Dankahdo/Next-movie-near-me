import test from 'node:test';
import assert from 'node:assert/strict';
import { amcLink, createSource, parseTheatre, parseTown, townSlug } from '../showtimes.js';

const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
// A time ending in # has a ticket link.
const slot = (t) => `<span class="tix" data-time="${t.replace("#", "")}"${t.endsWith("#") ? ` id="tix9${t.slice(0, -1)}"` : ""}>t </span>`;
const day = (label, ...times) =>
  `<u>Today <span class="timesdate">${label}</span></u><i>${times.map(slot).join(" ")}</i>`;
const movie = (name, format, ...days) => `<div id="moviecin1x" class="showtimeblock movie">
  <div data-src='/images/posters/140x210/1/a.jpg'></div><h3 class='movietitle short'><a href='/m'>${name}</a></h3>
  <p class='moviegenre'><span class='rtUS'>R</span><span class='rtQC'>G</span>1h47m &nbsp; Drama</p>
  <div class="filall x"><p class="timesalso"> ${format} <!-- X --> </p><p class="times">${days.join('')}</p></div></div>`;
const page = (...movies) => `<div id="timesBlock">${movies.join('')}</div>`;
const cinema = (id, name, miles, chain = 'amc', mids = '1,2') => `<div class="cinemablock allchains ${chain}" data-distance="${miles}" data-mids="[${mids}]">
  <a href="/movie-theaters/${id}" class="cinemaname"><h3>${name} </h3></a></div>`;

test('turns towns into page names', () => {
  assert.equal(townSlug('Burbank, CA'), 'burbank-ca');
  assert.equal(townSlug(' St. Louis mo '), 'st-louis-mo');
  assert.equal(townSlug('Burbank'), null);
  assert.equal(townSlug('../x, ca'), 'x-ca');
});

test('keeps open AMCs, nearest first', () => {
  const html = cinema('amc-b', 'AMC B &amp; IMAX', 8) + cinema('regal', 'Regal', 1, 'regal') + cinema('amc-a', 'AMC A', 0.3) + cinema('amc-shut', 'Shut', 2, 'amc', '');
  assert.deepEqual(parseTown(html), [{ id: 'amc-a', name: 'AMC A', miles: 0.3 }, { id: 'amc-b', name: 'AMC B & IMAX', miles: 8 }]);
  assert.throws(() => parseTown('<p>redesigned</p>'), /couldn't be read/);
});

test('reads movie details, formats and dates', () => {
  const got = parseTheatre(page(movie('Andr&#233;&#39;s Show', 'Laser at AMC IMAX&nbsp;Screen &nbsp;&bull;&nbsp; Reserved Seating',
    day('Dec 13', '945', '1930'), day('Dec 14', '1405'))), at(13, 9, 0));
  assert.deepEqual(got.map((s) => s.start), [at(13, 9, 45), at(13, 19, 30), at(14, 14, 5)]);
  assert.equal(got[0].format, 'IMAX Screen');
  assert.deepEqual(got[0].movie, { name: "André's Show", facts: 'R · 1h47m', poster: 'https://www.cinemaclock.com/images/posters/140x210/1/a.jpg' });
});

test("links to the theatre's AMC showtimes page", () => {
  const want = 'https://www.amctheatres.com/movie-theatres/los-angeles/amc-burbank-16/showtimes';
  for (const end of ['', '/', '/showtimes']) {
    assert.equal(amcLink(`<a href="https://www.amctheatres.com/contact"></a><a href='https://www.amctheatres.com/movie-theatres/los-angeles/amc-burbank-16${end}'>`), want);
  }
  assert.equal(amcLink('<a href="https://www.amctheatres.com/contact">'), null);
});

test('puts after-midnight shows on the next day and handles the year change', () => {
  assert.equal(parseTheatre(page(movie('A', '', day('Dec 13', '2225', '0015'))), at(13, 22, 0))[1].start, at(14, 0, 15));
  assert.equal(parseTheatre(page(movie('A', '', day('Jan 1', '1300'))), at(31, 23, 50))[0].start, new Date(2027, 0, 1, 13).getTime());
});

test('merges theatres, applies time and distance, and reports unreadable pages', async () => {
  const bodies = {
    '/burbank-ca/movie-theaters': cinema('amc-1', 'AMC 1', 1) + cinema('amc-2', 'AMC 2', 3) + cinema('amc-3', 'AMC 3', 4) + cinema('amc-far', 'Far', 40),
    '/movie-theaters/amc-1': page(movie('A', '', day('Dec 13', '1855', '1920', '1925#', '1931'))) + '<a href="https://www.amctheatres.com/movie-theatres/los-angeles/amc-1/">',
    '/movie-theaters/amc-2': page(movie('A', '', day('Dec 13', '1910'))),
    '/movie-theaters/amc-3': 'redesigned',
  };
  const asked = [];
  const fetch = async (u) => {
    const { pathname } = new URL(u);
    asked.push(pathname);
    return new Response(bodies[pathname]);
  };
  const { movies, notes } = await createSource({ fetch }).findSoon({ town: 'Burbank, CA', maxMiles: 15, windowMin: 30, now: at(13, 19, 0) });
  assert.deepEqual(movies.map((m) => m.showings.map((s) => [s.theatre, s.start])), [[['AMC 2', at(13, 19, 10)], ['AMC 1', at(13, 19, 20)], ['AMC 1', at(13, 19, 25)]]]);
  assert.deepEqual(movies[0].showings.map((s) => [s.url, s.linkText]), [
    ['https://www.amctheatres.com/movie-theatres/los-angeles', 'Find on AMC'],
    ['https://www.amctheatres.com/movie-theatres/los-angeles/amc-1/showtimes', 'AMC showtimes'],
    ['https://www.cinemaclock.com/buy-tickets/tix91925', 'Pick seats'],
  ]);
  assert.deepEqual(notes, ["AMC 3 couldn't be read, so it's missing here."]);
  assert.ok(!asked.includes('/movie-theaters/amc-far'));
});
