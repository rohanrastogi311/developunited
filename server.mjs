import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createClaudeAdvisor } from './claude.mjs';

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/decision.js': ['decision.js', 'text/javascript; charset=utf-8'],
  '/sample.json': ['sample.json', 'application/json; charset=utf-8'],
};

const sample = await readFile(new URL('./public/sample.json', import.meta.url));
const apiKey = process.env.ANTHROPIC_API_KEY;
const advise = createClaudeAdvisor(JSON.parse(sample), { apiKey, model: process.env.ANTHROPIC_MODEL });

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function recommend(request, response) {
  if (request.method !== 'POST' || request.headers['sec-fetch-site'] === 'cross-site'
    || request.headers['content-type'] !== 'application/json') {
    return json(response, 400, { source: 'rules', reason: 'invalid' });
  }

  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 512) return json(response, 413, { source: 'rules', reason: 'invalid' });
  }

  let input;
  try {
    input = JSON.parse(body);
  } catch {
    return json(response, 400, { source: 'rules', reason: 'invalid' });
  }
  const result = await advise(input);
  return json(response, result.reason === 'invalid' ? 400 : 200, result);
}

createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  try {
    if (path === '/api/assistant') return json(response, 200, { enabled: Boolean(apiKey) });
    if (path === '/api/recommendation') return await recommend(request, response);
    if (!Object.hasOwn(files, path)) return response.writeHead(404).end('Page not found');
    const [file, contentType] = files[path];
    const content = file === 'sample.json' ? sample : await readFile(new URL(`./public/${file}`, import.meta.url));
    response.writeHead(200, { 'Content-Type': contentType });
    response.end(content);
  } catch (error) {
    console.error('Rebooking server request failed:', error.message);
    response.writeHead(500).end('Could not load the app.');
  }
}).listen(Number(process.env.PORT ?? 3000), '0.0.0.0', function () {
  console.log(`Rebooking Desk is running on port ${this.address().port}`);
});
