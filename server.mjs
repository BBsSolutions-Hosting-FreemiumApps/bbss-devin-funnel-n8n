import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { loadEnvFile } from 'node:process';
import { pathToFileURL } from 'node:url';

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/intake.js': ['intake.js', 'text/javascript; charset=utf-8'],
  '/signaal.svg': ['signaal.svg', 'image/svg+xml'],
};
const fields = {
  name: [2, 100], company: [2, 150], email: [3, 254], website: [8, 500], challenge: [15, 2000],
};
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
const publicHost = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

function validate(body) {
  const lead = {};
  const errors = {};
  for (const [field, [min, max]] of Object.entries(fields)) {
    const value = typeof body?.[field] === 'string' ? body[field] : '';
    if (value.trim().length < min || value.length > max || (field !== 'challenge' && /[\x00-\x1f\x7f]/.test(value))) {
      errors[field] = 'Controleer dit veld.';
    } else {
      lead[field] = value.trim();
    }
  }
  if (!errors.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) {
    errors.email = 'Vul een geldig zakelijk e-mailadres in.';
  }
  if (!errors.website) {
    try {
      const site = new URL(lead.website);
      if (!/^https?:\/\//i.test(lead.website) || !['http:', 'https:'].includes(site.protocol) ||
          !publicHost.test(site.hostname) || site.username || site.password || site.href.length > fields.website[1]) throw new Error();
      lead.website = site.href;
    } catch {
      errors.website = 'Vul een geldig websiteadres in, bijvoorbeeld https://jouwbedrijf.nl.';
    }
  }
  return { lead, errors };
}

function json(res, status, data) {
  res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= 24_576) chunks.push(chunk);
      else reject(Object.assign(new Error('Body too large'), { status: 413 }));
    });
    req.on('error', reject);
    req.on('end', () => {
      if (size > 24_576) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
    });
  });
}

export function createApp({ upstream, webhookToken, trustedProxyHops = 0, fetcher = fetch } = {}) {
  const limits = new Map();
  const global = { used: 0, reset: 0 };
  const windowMs = 10 * 60_000;

  function clientAddress(req) {
    const peer = req.socket.remoteAddress;
    if (!trustedProxyHops) return peer;
    const chain = (req.headers['x-forwarded-for'] ?? '').split(',').map((part) => part.trim());
    const client = chain.at(-trustedProxyHops);
    return client && isIP(client) ? client : peer;
  }

  function rateLimited(ip) {
    const now = Date.now();
    if (global.reset <= now) {
      global.used = 0;
      global.reset = now + windowMs;
      limits.clear();
    }
    const used = limits.get(ip) ?? 0;
    if (global.used >= 60 || used >= 8) return true;
    global.used++;
    limits.set(ip, used + 1);
    return false;
  }

  return createServer({ requestTimeout: 20_000, headersTimeout: 15_000 }, async (req, res) => {
    const path = req.url?.split('?')[0];
    if (req.method === 'GET' && path === '/healthz') return json(res, 200, { ok: true });

    if (path === '/api/intake' && req.method === 'POST') {
      if (req.headers['sec-fetch-site'] === 'cross-site') return json(res, 403, { accepted: false });
      if (!/^application\/json\s*(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
        return json(res, 415, { accepted: false });
      }
      let body;
      try { body = await readJson(req); }
      catch (error) { return json(res, error.status ?? 400, { accepted: false }); }
      if (body?.reference) return json(res, 400, { accepted: false });
      const { lead, errors } = validate(body);
      if (Object.keys(errors).length) return json(res, 400, { accepted: false, errors });
      if (rateLimited(clientAddress(req))) return json(res, 429, { accepted: false });
      if (!upstream) return json(res, 503, { accepted: false });
      try {
        const result = await fetcher(upstream, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(webhookToken ? { 'X-Signaal-Webhook-Token': webhookToken } : {}),
          },
          body: JSON.stringify(lead),
          redirect: 'error',
          signal: AbortSignal.timeout(12_000),
        });
        if (result.status === 202 && (await result.json()).accepted === true) {
          return json(res, 202, { accepted: true });
        }
        await result.body?.cancel();
      } catch {
        // Do not expose the upstream address or intake payload.
      }
      return json(res, 502, { accepted: false });
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && Object.hasOwn(files, path)) {
      const [file, type] = files[path];
      try {
        const content = await readFile(new URL(`./public/${file}`, import.meta.url));
        res.writeHead(200, { ...headers, 'Content-Type': type });
        return res.end(req.method === 'HEAD' ? undefined : content);
      } catch {
        return json(res, 500, { error: 'Pagina niet beschikbaar.' });
      }
    }
    return json(res, 404, { error: 'Niet gevonden.' });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { loadEnvFile(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const webhookToken = process.env.N8N_WEBHOOK_AUTH_TOKEN;
  let upstream;
  try { upstream = new URL(process.env.N8N_WEBHOOK_URL); }
  catch { throw new Error('Stel N8N_WEBHOOK_URL in op een geldige HTTPS-webhook.'); }
  if (upstream.protocol !== 'https:' || upstream.username || upstream.password) {
    throw new Error('Gebruik een HTTPS-webhook zonder inloggegevens in de URL.');
  }
  const trustedProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
  if (!Number.isInteger(trustedProxyHops) || trustedProxyHops < 0) {
    throw new Error('TRUST_PROXY_HOPS moet een geheel getal van nul of hoger zijn.');
  }
  const port = Number(process.env.PORT ?? 4173);
  createApp({ upstream, webhookToken, trustedProxyHops }).listen(port, '0.0.0.0', () => console.log(`Signaal luistert op poort ${port}.`));
}
