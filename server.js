import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { SiteError, createSource } from './showtimes.js';

const port = Number(process.env.PORT) || 4830;
const source = createSource();
const num = (v, min, max, fallback) => (v && v >= min && v <= max ? Number(v) : fallback);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  try {
    if (url.pathname === '/') {
      const page = await readFile(new URL('public/index.html', import.meta.url));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(page);
    }
    if (url.pathname !== '/api/soon') return json(404, { error: 'Not found' });
    const q = url.searchParams;
    json(200, await source.findSoon({
      town: (q.get('town') ?? '').slice(0, 80),
      maxMiles: num(q.get('miles'), 1, 50, 15),
      windowMin: num(q.get('window'), 1, 240, 30),
    }));
  } catch (err) {
    if (err instanceof SiteError) return json(502, { error: err.message });
    console.error(err);
    json(500, { error: 'Something went wrong. Details are in the server window.' });
  }
});

// Only this computer can open it.
server.listen(port, '127.0.0.1', () => console.log(`Next movie near me: http://localhost:${port}`));
