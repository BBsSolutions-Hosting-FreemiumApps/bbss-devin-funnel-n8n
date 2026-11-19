import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createApp } from './server.mjs';

const sample = {
  name: ' Sam de Vries ', company: 'Voorbeeld Advies', email: 'sam@example.com',
  website: 'https://example.com', challenge: 'We zoeken meer bereik onder inkopers.',
};

async function listen(t, options) {
  const server = createApp(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function submit(base, body = sample, headers = {}) {
  return fetch(base + '/api/intake', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
}

test('serves only public assets and serves all five required form controls', async (t) => {
  const base = await listen(t);
  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  const html = await page.text();
  for (const field of Object.keys(sample)) assert.match(html, new RegExp(`name="${field}"[^>]+required`));
  assert.equal((await fetch(base + '/.env')).status, 404);
  assert.equal((await fetch(base + '/n8n/ai-pr-lead-funnel.json')).status, 404);
  assert.equal((await fetch(base + '/api/mode')).status, 404);
  assert.deepEqual(await (await fetch(base + '/healthz')).json(), { ok: true });
  assert.equal((await fetch(base + '/intake.js')).status, 200);
  assert.equal((await fetch(base + '/styles.css')).status, 200);
});

test('posts validated JSON and acknowledges only a confirmed n8n acceptance', async (t) => {
  const destination = new URL('https://n8n.example.com/webhook/intake');
  const base = await listen(t, { upstream: destination, fetcher: async (url, options) => {
    assert.equal(url, destination);
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body), { ...sample, name: 'Sam de Vries', website: 'https://example.com/' });
    return Response.json({ accepted: true }, { status: 202 });
  } });
  const response = await submit(base);
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { accepted: true });
});

test('invalid, oversized, and cross-site requests never reach the webhook', async (t) => {
  let calls = 0;
  const base = await listen(t, { upstream: 'https://n8n.example.com', fetcher: async () => { calls++; } });
  const invalid = await submit(base, { ...sample, email: 'not-email', website: 'https://account:pass@example.com' });
  assert.equal(invalid.status, 400);
  assert.deepEqual(Object.keys((await invalid.json()).errors), ['email', 'website']);
  assert.equal((await submit(base, { ...sample, reference: 'bot' })).status, 400);
  assert.equal((await submit(base, sample, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await submit(base, { ...sample, challenge: 'x'.repeat(30_000) })).status, 413);
  assert.equal(calls, 0);
});

test('rejects unavailable draft webhooks and unrelated success responses', async (t) => {
  const base = await listen(t, { upstream: 'https://n8n.example.com', fetcher: async () => new Response('not found', { status: 404 }) });
  assert.equal((await submit(base)).status, 502);
  const other = await listen(t, { upstream: 'https://n8n.example.com', fetcher: async () => Response.json({ accepted: false }, { status: 202 }) });
  assert.equal((await submit(other)).status, 502);
});

test('rate limits submissions and ignores untrusted forwarded addresses', async (t) => {
  let calls = 0;
  const base = await listen(t, { upstream: 'https://n8n.example.com', fetcher: async () => {
    calls++;
    return Response.json({ accepted: true }, { status: 202 });
  } });
  for (let i = 0; i < 8; i++) assert.equal((await submit(base)).status, 202);
  assert.equal((await submit(base, sample, { 'X-Forwarded-For': '198.51.100.15' })).status, 429);
  assert.equal(calls, 8);
});

test('uses configured ingress proxy hops and sends optional authentication only upstream', async (t) => {
  const base = await listen(t, { upstream: 'https://n8n.example.com', trustedProxyHops: 1, webhookToken: 'example-test-value',
    fetcher: async (_url, { headers }) => {
      assert.equal(headers['X-Signaal-Webhook-Token'], 'example-test-value');
      return Response.json({ accepted: true }, { status: 202 });
    },
  });
  for (let i = 0; i < 8; i++) {
    assert.equal((await submit(base, sample, { 'X-Forwarded-For': `192.0.2.${i}, 198.51.100.15` })).status, 202);
  }
  assert.equal((await submit(base, sample, { 'X-Forwarded-For': '192.0.2.20, 198.51.100.15' })).status, 429);
  const response = await submit(base, sample, { 'X-Forwarded-For': '198.51.100.16' });
  assert.deepEqual(await response.json(), { accepted: true });
  assert.equal(response.headers.has('X-Signaal-Webhook-Token'), false);
});

test('the browser script confirms only verified intake and keeps input on failure', async () => {
  const script = await readFile(new URL('./public/intake.js', import.meta.url), 'utf8');
  for (const accepted of [true, false]) {
    const handlers = {};
    const form = { addEventListener: (event, handler) => { handlers[event] = handler; }, querySelectorAll: () => [],
      reset() { this.resetCalled = true; }, hidden: false };
    const status = { dataset: {}, focus() { this.focusCalled = true; } };
    const button = { firstChild: {} };
    const elements = { '#lead-form': form, '#submit': button, '#status': status, '.intake-copy': {} };
    runInNewContext(script, {
      document: { querySelector: (selector) => elements[selector] },
      FormData: class { [Symbol.iterator]() { return Object.entries(sample)[Symbol.iterator](); } },
      fetch: async (url, { method, body }) => {
        assert.equal(url, '/api/intake');
        assert.equal(method, 'POST');
        assert.equal(JSON.parse(body).email, sample.email);
        return Response.json({ accepted }, { status: accepted ? 202 : 502 });
      },
    });
    await handlers.submit({ preventDefault() {} });
    assert.equal(form.hidden, accepted);
    assert.equal(Boolean(form.resetCalled), accepted);
    assert.equal(status.dataset.kind, accepted ? 'success' : 'error');
    assert.equal(Boolean(status.focusCalled), accepted);
    assert.match(status.textContent, accepted ? /^Bedankt!/ : /niet bevestigen/);
  }
});

test('the n8n backup is an inactive workflow without instance-specific routing or credentials', async () => {
  const workflow = JSON.parse(await readFile(new URL('./n8n/ai-pr-lead-funnel.json', import.meta.url), 'utf8'));
  assert.equal(workflow.name, 'AI PR & Lead Funnel');
  assert.equal(workflow.active, false);
  assert.equal(Object.keys(workflow.pinData).length, 0);
  const nodes = new Map(workflow.nodes.map((node) => [node.name, node]));
  assert.equal(nodes.get('Intake POST').parameters.path, 'replace-with-your-unique-intake-path');
  assert.equal(nodes.get('Bewaar intake').parameters.dataTableId.value, '');
  assert.equal(nodes.get('Stuur Telegram-bericht').parameters.chatId, '');
  assert.ok([...nodes.values()].every((node) => !node.credentials && !node.webhookId));
  for (const [source, connections] of Object.entries(workflow.connections)) {
    assert.ok(nodes.has(source));
    for (const ports of Object.values(connections)) {
      for (const edge of ports.flat()) assert.ok(nodes.has(edge.node));
    }
  }
});
