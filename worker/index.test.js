import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import worker, { parse, toMessage } from './index.js';

const env = {
  ALLOWED_ORIGIN: 'https://hilbar.llc',
  MAILBOX: 'info@hilbar.llc',
  TENANT_ID: 't',
  CLIENT_ID: 'c',
  CLIENT_SECRET: 's',
};
const valid = {
  name: 'Sam Lee',
  email: 'sam@example.com',
  company: 'Example Co',
  challenge: 'ai-strategy',
  objectives: 'Line one\nLine two',
};
const post = (body, origin = 'https://hilbar.llc') =>
  new Request('https://worker.test/', {
    method: 'POST',
    headers: { Origin: origin },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubGraph(sendStatus = 202) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('login.microsoftonline.com')) return Response.json({ access_token: 'tok' });
    return new Response(null, { status: sendStatus });
  };
  return calls;
}

test('sends a valid message to the mailbox with the visitor as reply-to', async () => {
  const calls = stubGraph();
  const res = await worker.fetch(post(valid), env);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
  const { message } = JSON.parse(calls[1].init.body);
  assert.equal(message.toRecipients[0].emailAddress.address, 'info@hilbar.llc');
  assert.equal(message.replyTo[0].emailAddress.address, 'sam@example.com');
  assert.match(message.body.content, /Line one\nLine two/);
});

test('reports a send failure so the form can use its fallback', async () => {
  stubGraph(500);
  assert.equal((await worker.fetch(post(valid), env)).status, 502);
});

test('rejects other origins, bad JSON, and missing fields', async () => {
  const calls = stubGraph();
  assert.equal((await worker.fetch(post(valid, 'https://evil.test'), env)).status, 403);
  assert.equal((await worker.fetch(post('{'), env)).status, 400);
  assert.equal((await worker.fetch(post('null'), env)).status, 400);
  const res = await worker.fetch(post({ ...valid, email: 'nope', company: '' }), env);
  assert.equal(res.status, 422);
  assert.deepEqual((await res.json()).fields.sort(), ['company', 'email']);
  assert.equal(calls.length, 0);
});

test('drops honeypot submissions without sending', async () => {
  const calls = stubGraph();
  assert.equal((await worker.fetch(post({ ...valid, _gotcha: 'x' }), env)).status, 200);
  assert.equal(calls.length, 0);
});

test('applies the rate limit', async () => {
  const limited = { ...env, LIMITER: { limit: async () => ({ success: false }) } };
  assert.equal((await worker.fetch(post(valid), limited)).status, 429);
});

test('keeps line breaks out of the subject', () => {
  const { values } = parse({ ...valid, name: 'Sam\r\nBcc: a@b.co' });
  assert.doesNotMatch(toMessage(values, env.MAILBOX).message.subject, /[\r\n]/);
});
