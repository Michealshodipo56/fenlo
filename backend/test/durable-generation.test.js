import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { createApp } from '../src/app.js';
import { getPool } from '../lib/db.js';
import { createGenerationService } from '../lib/generation.js';
import { generateContent, GenerationProviderError } from '../lib/ai.js';

test('durable HTTP requests enforce cross-request quotas and leave legacy data intact', async t => {
  const db = new PGlite();
  const socket = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0 });
  await db.exec(await readFile(new URL('../sql/schema.sql', import.meta.url), 'utf8'));
  await db.exec(`INSERT INTO usage(user_id,count,plan,reset_at)
    VALUES ('fixture-a',20,'pro','2001-01-01T00:00:00Z')`);
  await socket.start();
  const connection = new URL(socket.getServerConn().includes('://') ? socket.getServerConn() : 'postgres://' + socket.getServerConn());
  Object.assign(process.env, {
    DATABASE_URL: 'postgres://postgres@'+connection.host+'/postgres',
    FENLO_GENERATION_ENABLED: '1', FENLO_AI_PROVIDER: 'groq',
    GROQ_API_KEY: 'synthetic-only-never-sent', GROQ_MODEL: 'synthetic-only',
    FENLO_GENERATION_MONTHLY_CAP: '2', FENLO_GENERATION_GLOBAL_MONTHLY_CAP: '4',
  });
  // PGlite exposes one native Postgres connection; concurrent HTTP requests
  // still exercise the DB budget. Production SQL locks rows through ON CONFLICT.
  getPool().options.max = 1;
  let calls = 0;
  const generate = createGenerationService({ ask: async ({ text }) => {
    ++calls;
    if (text === 'provider-error') throw new GenerationProviderError('Synthetic failure.');
    return 'Synthetic test answer, never an actual provider response.';
  } });
  const app = createApp({ generate, verify: async token =>
    ({'a.b.c':'fixture-a','b.b.c':'fixture-b','c.b.c':'fixture-c'})[token] });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await getPool()?.end();
    await socket.stop();
    await db.close();
  });
  const url = 'http://127.0.0.1:'+server.address().port;
  async function request(path, token, body) {
    const res = await fetch(url+path,{headers:{...(token ? {Authorization:'Bearer '+token}:{}),
      'Content-Type':'application/json'},...(body ? {method:'POST',body:JSON.stringify(body)} : {})});
    return { status:res.status, body:await res.json() };
  }
  assert.equal((await request('/api/generate',null,{text:'not allowed'})).status,401);
  const results = await Promise.all(Array.from({length:6},() => request('/api/generate','a.b.c',{text:'fixture question'})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,200,429,429,429,429]);
  assert.equal(calls,2);
  const success = results.find(r=>r.status===200);
  assert.equal((await request('/api/submissions/'+success.body.submission.id,'b.b.c')).status,404);
  assert.equal((await request('/api/submissions/'+success.body.submission.id+'/regenerate','b.b.c',{})).status,404);
  assert.equal((await request('/api/submissions/'+success.body.submission.id+'/regenerate','a.b.c',{})).status,429);
  assert.equal((await request('/api/generate','b.b.c',{text:'provider-error'})).status,502);
  assert.equal((await request('/api/usage','b.b.c')).body.count,0);
  const accepted = await request('/api/generate','b.b.c',{text:'valid'});
  assert.equal(accepted.status,200);
  assert.equal((await request('/api/generate','c.b.c',{text:'global limit'})).status,429);
  assert.equal((await request('/api/usage','c.b.c')).body.count,0);
  assert.equal(calls,4);
  assert.equal((await db.query("SELECT plan FROM usage WHERE user_id='fixture-a'")).rows[0].plan,'pro');
  assert.equal((await request('/api/usage/plan','a.b.c',{plan:'pro'})).status,403);
  process.env.FENLO_GENERATION_ENABLED = '0';
  assert.equal((await request('/api/generate','c.b.c',{text:'disabled'})).status,503);
  assert.equal(calls,4);
  // Demonstrate a configured broken database cannot become a fake empty account.
  await db.exec('ALTER TABLE submissions RENAME TO submissions_paused');
  assert.equal((await request('/api/submissions','a.b.c')).status,503);
});

test('provider error never produces fake content or discloses provider response', async t => {
  const provider = {name:'gemini',key:'test-key-never-send',model:'fixture'};
  let request;
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    request = { url, opts };
    return new Response('secret provider-side details',{status:503});
  });
  await assert.rejects(generateContent({text:'synthetic',mode:'direct',provider}), err =>
    err instanceof GenerationProviderError && !err.message.includes('secret provider-side details'));
  assert.ok(!request.url.includes(provider.key));
  assert.equal(request.opts.headers['x-goog-api-key'],provider.key);
  assert.equal(request.opts.redirect,'error');
});
