// Dev-only bridge from our app to Snehal's voice backend (branch mvp_1, FastAPI).
// Runs inside the Vite dev server, never in the browser: it signs in the made-up demo
// patient on the server side, attaches the token, and forwards an allowlist of /api/v1 calls.
// Keys and the demo password come from the repo-root .env and never reach front-end code.
// Live voice therefore works only with `npm run dev`; built pages fall back to replay.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { Plugin } from 'vite';

/** Env names this bridge needs (values live in the repo-root .env). */
export const VOICE_ENV = [
  'HERCIRCLE_API_URL',
  'SUPABASE_URL',
  'SUPABASE_PUBLISHABLE_KEY',
  'HERCIRCLE_DEMO_EMAIL',
  'HERCIRCLE_DEMO_PASSWORD',
] as const;

const id = '[0-9a-fA-F-]{36}';
const allowed: Record<string, RegExp[]> = {
  GET: [/^\/api\/v1\/(health|ready)$/, new RegExp(`^/api/v1/(conversations|drafts)/${id}$`)],
  POST: [
    /^\/api\/v1\/voice\/transcriptions$/,
    /^\/api\/v1\/conversations$/,
    new RegExp(`^/api/v1/conversations/${id}/(turns|finish)$`),
    new RegExp(`^/api/v1/conversations/${id}/turns/${id}/speech$`),
    new RegExp(`^/api/v1/drafts/${id}/(confirm|discard)$`),
  ],
};
const MAX_BODY = 5 * 1024 * 1024 + 16384; // their audio cap plus form overhead
const CONSENTS = ['voice_processing', 'conversational_ai'];

export function voiceProxy(env: Record<string, string>): Plugin {
  const missing = VOICE_ENV.filter((name) => !env[name]);
  const api = env.HERCIRCLE_API_URL || 'http://127.0.0.1:8000';
  let token: { value: string; until: number } | null = null;
  let consented = false;

  async function signIn(): Promise<string> {
    if (token && Date.now() < token.until) return token.value;
    const { HERCIRCLE_DEMO_EMAIL: email, HERCIRCLE_DEMO_PASSWORD: pass } = env; // from .env only
    const res = await fetch(new URL('/auth/v1/token?grant_type=password', env.SUPABASE_URL), {
      method: 'POST',
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: pass }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Failure(502, 'sign_in_failed', `Demo sign-in failed (HTTP ${res.status}). Check the demo email and password in .env.`);
    const data = (await res.json()) as { access_token: string; expires_in: number };
    token = { value: data.access_token, until: Date.now() + (data.expires_in - 60) * 1000 };
    if (!consented) {
      // Her backend checks these before voice or AI calls (made-up demo account only)
      for (const purpose of CONSENTS) {
        const r = await fetch(`${api}/api/v1/me/consents/${purpose}`, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token.value}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ granted: true, policy_version: 'demo-v1' }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!r.ok) throw new Failure(502, 'consent_failed', `Couldn't turn on ${purpose} for the demo account (HTTP ${r.status}).`);
      }
      consented = true;
    }
    return token.value;
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = (req.url ?? '').split('?')[0];
    if (path === '/api/sol/status') {
      // Names only, never values
      let backend = false;
      try {
        backend = (await fetch(`${api}/api/v1/health`, { signal: AbortSignal.timeout(3000) })).ok;
      } catch {
        backend = false;
      }
      return send(res, 200, { configured: missing.length === 0, missing, backend });
    }
    const method = req.method ?? 'GET';
    if (!allowed[method]?.some((re) => re.test(path))) return send(res, 404, err('not_found', 'Not available.'));
    if (missing.length) return send(res, 503, err('not_configured', `Missing in .env: ${missing.join(', ')}`));

    const body = method === 'GET' ? undefined : await readBody(req);
    const forward = async () =>
      fetch(`${api}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${await signIn()}`,
          ...(req.headers['content-type'] ? { 'Content-Type': req.headers['content-type'] } : {}),
          // Lets her backend stream Sol's voice (audio/x-hercircle-pcm) instead of a WAV
          ...(req.headers.accept ? { Accept: req.headers.accept } : {}),
        },
        body,
        signal: AbortSignal.timeout(90_000),
      });
    let upstream = await forward();
    if (upstream.status === 401) {
      token = null; // expired or revoked: sign in again once
      upstream = await forward();
    }
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const timing = upstream.headers.get('server-timing'); // her backend's stt/llm/tts timings, no content
    if (timing) res.setHeader('Server-Timing', timing);
    if (!upstream.body || upstream.status === 204) return res.end();
    // Stream through (audio starts playing before the whole reply has arrived)
    const out = Readable.fromWeb(upstream.body as unknown as NodeReadableStream);
    req.on('close', () => out.destroy());
    out.on('error', () => res.destroy());
    out.pipe(res);
  }

  return {
    name: 'sol-voice-proxy',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        handle(req, res).catch((e: unknown) => {
          if (e instanceof Failure) return send(res, e.status, err(e.code, e.message));
          // No tokens or bodies in messages
          send(res, 503, err('backend_unreachable', `Couldn't reach the voice backend at ${api}. Is it running?`));
        });
      });
    },
  };
}

class Failure extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const err = (code: string, message: string) => ({ error: { code, message } });

function send(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Failure(413, 'too_large', 'The recording is too large.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
