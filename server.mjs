import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { assistant, recommend } from './api-handler.mjs';

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/decision.js': ['decision.js', 'text/javascript; charset=utf-8'],
  '/workflow.js': ['workflow.js', 'text/javascript; charset=utf-8'],
  '/sample.json': ['sample.json', 'application/json; charset=utf-8'],
};

const sample = await readFile(new URL('./public/sample.json', import.meta.url));
createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  try {
    if (path === '/api/assistant') return assistant(request, response);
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
