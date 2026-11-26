import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface FixtureEvent { event: string; identifier: string; variant: string }

/** Serves the fixture page for every GET and records flushed events posted to /events. */
export async function startFixture(port = 4100): Promise<{ url: string; events: FixtureEvent[]; close: () => Promise<void> }> {
  const html = readFileSync(fileURLToPath(new URL('./fixture.html', import.meta.url)), 'utf8');
  const events: FixtureEvent[] = [];
  const server: Server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/events') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => { events.push(...(JSON.parse(body) as FixtureEvent[])); res.writeHead(204).end(); });
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' }).end(html);
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${port}/`, events, close: () => new Promise((r) => server.close(() => r())) };
}
