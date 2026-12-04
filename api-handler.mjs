import sample from './public/sample.json' with { type: 'json' };
import { createClaudeAdvisor } from './claude.mjs';

const apiKey = process.env.Anthropic_API_Key?.trim() || process.env.ANTHROPIC_API_KEY?.trim();
const advise = createClaudeAdvisor(sample, { apiKey, model: process.env.ANTHROPIC_MODEL });

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

export function assistant(_request, response) {
  return json(response, 200, { enabled: Boolean(apiKey) });
}

export async function recommend(request, response) {
  const invalid = { source: 'rules', reason: 'invalid' };
  if (request.method !== 'POST' || request.headers['sec-fetch-site'] === 'cross-site'
    || request.headers['content-type']?.split(';')[0] !== 'application/json') {
    return json(response, 400, invalid);
  }

  let input;
  try {
    if (request.body !== undefined) {
      if (JSON.stringify(request.body).length > 3500) return json(response, 413, invalid);
      input = typeof request.body === 'string' ? JSON.parse(request.body) : request.body;
    } else {
      let body = '';
      for await (const chunk of request) {
        body += chunk;
        if (body.length > 3500) {
          json(response, 413, invalid);
          return;
        }
      }
      input = JSON.parse(body);
    }
  } catch {
    return json(response, 400, invalid);
  }
  const result = await advise(input);
  return json(response, result.reason === 'invalid' ? 400 : 200, result);
}
