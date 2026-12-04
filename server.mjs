import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/decision.js': ['decision.js', 'text/javascript; charset=utf-8'],
  '/sample.json': ['sample.json', 'application/json; charset=utf-8'],
};

createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  if (!Object.hasOwn(files, path)) {
    response.writeHead(404).end('Page not found');
    return;
  }

  const [file, contentType] = files[path];
  try {
    const content = await readFile(new URL(`./public/${file}`, import.meta.url));
    response.writeHead(200, { 'Content-Type': contentType });
    response.end(content);
  } catch (error) {
    console.error(error);
    response.writeHead(500).end('Could not load the app.');
  }
}).listen(Number(process.env.PORT ?? 3000), '0.0.0.0', function () {
  console.log(`Rebooking Desk is running on port ${this.address().port}`);
});
