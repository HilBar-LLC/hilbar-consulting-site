// Contact form endpoint. Sends each message through Microsoft Graph, from and to
// the same Microsoft 365 mailbox, so the mail never leaves the tenant.
const FIELDS = {
  name: { label: 'Name', max: 120, required: true },
  email: { label: 'Email', max: 200, required: true },
  company: { label: 'Company', max: 160, required: true },
  role: { label: 'Role', max: 120 },
  challenge: { label: 'Topic', max: 80, required: true },
  objectives: { label: 'Message', max: 5000, required: true },
  timeline: { label: 'Timeline', max: 80 },
  reference: { label: 'Reference', max: 40 },
};
const MAX_BODY = 32_000;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export function parse(input) {
  const values = {};
  const errors = [];
  for (const [key, rule] of Object.entries(FIELDS)) {
    const raw = typeof input[key] === 'string' ? input[key].trim() : '';
    // Single-line fields feed the subject and reply-to headers.
    const value = key === 'objectives' ? raw : raw.replace(/\s+/g, ' ');
    if (rule.required && !value) errors.push(key);
    else if (value.length > rule.max) errors.push(key);
    values[key] = value;
  }
  if (values.email && !EMAIL.test(values.email)) errors.push('email');
  return { values, errors: [...new Set(errors)] };
}

export function toMessage(values, mailbox) {
  const lines = Object.entries(FIELDS)
    .filter(([key]) => values[key] && key !== 'objectives')
    .map(([key, { label }]) => `${label}: ${values[key]}`);
  return {
    message: {
      subject: `Website inquiry: ${values.name}, ${values.company}`,
      body: { contentType: 'Text', content: `${lines.join('\n')}\n\n${values.objectives}\n` },
      toRecipients: [{ emailAddress: { address: mailbox } }],
      replyTo: [{ emailAddress: { address: values.email, name: values.name } }],
    },
    saveToSentItems: false,
  };
}

async function getToken(env) {
  const res = await fetch(`https://login.microsoftonline.com/${env.TENANT_ID}/oauth2/v2.0/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: env.CLIENT_ID,
      client_secret: env.CLIENT_SECRET,
      scope: 'https://graph.microsoft.com/.default',
    }),
  });
  if (!res.ok) throw new Error(`Token request failed: ${res.status}`);
  return (await res.json()).access_token;
}

async function sendMail(values, env) {
  const token = await getToken(env);
  const url = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(env.MAILBOX)}/sendMail`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(toMessage(values, env.MAILBOX)),
  });
  if (!res.ok) throw new Error(`Graph sendMail failed: ${res.status}`);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (origin !== env.ALLOWED_ORIGIN) return new Response('Forbidden', { status: 403 });

    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type',
      Vary: 'Origin',
    };
    const reply = (status, body) => Response.json(body, { status, headers });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return reply(405, { error: 'method' });

    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    if (env.LIMITER && !(await env.LIMITER.limit({ key: ip })).success) {
      return reply(429, { error: 'rate' });
    }

    const text = await request.text();
    if (text.length > MAX_BODY) return reply(413, { error: 'size' });

    let input;
    try {
      input = JSON.parse(text);
    } catch {
      return reply(400, { error: 'json' });
    }
    if (!input || typeof input !== 'object') return reply(400, { error: 'json' });
    if (input._gotcha) return reply(200, { ok: true });

    const { values, errors } = parse(input);
    if (errors.length) return reply(422, { error: 'fields', fields: errors });

    try {
      await sendMail(values, env);
    } catch (error) {
      console.error(error.message);
      return reply(502, { error: 'send' });
    }
    return reply(200, { ok: true });
  },
};
