import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createApp } from '../src/app.js';
import { createNeonVerifier } from '../lib/user.js';
import { memoryCreateSubmission } from '../lib/memory-store.js';

const issuer = 'https://fenlo-auth.example.test';
const accountA = 'ae2a26f1-bb48-4ab6-aae9-0a88acb937d3';
const accountB = 'af0ad027-a54d-406b-bc75-7b3c0b2d46ce';
const submission = '6496b538-e21b-4c53-88ee-fdcd8f19b66d';
const { publicKey, privateKey } = await generateKeyPair('EdDSA', { extractable: true });
const jwk = await exportJWK(publicKey);
const verify = createNeonVerifier(issuer + '/neondb/auth',
  createLocalJWKSet({ keys: [{ ...jwk, kid: 'fixture' }] }));
const token = ({
  sub = accountA, aud = issuer, iss = issuer, exp = '15m', role = 'authenticated', signer = privateKey,
} = {}) => new SignJWT({ role }).setProtectedHeader({ alg: 'EdDSA', kid: 'fixture' })
  .setIssuedAt().setSubject(sub).setIssuer(iss).setAudience(aud).setExpirationTime(exp).sign(signer);

async function appUrl(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
  return `http://127.0.0.1:${server.address().port}`;
}

test('only signed, current managed tokens for the configured auth host and role are accepted', async () => {
  assert.equal(await verify(await token()), accountA);
  const wrongKey = (await generateKeyPair('EdDSA')).privateKey;
  for (const opts of [
    { signer: wrongKey }, { aud: 'https://different-api.test' }, { iss: 'https://different-branch.test' },
    { exp: '1m ago' }, { role: 'anonymous' }, { sub: 'guest_fixture' }, { sub: ' ' },
  ]) await assert.rejects(async () => verify(await token(opts)));
});

test('revision denies unsigned identity, isolates two accounts, and rejects plan self-upgrade', async t => {
  const old = process.env.MEMORY_MODE;
  process.env.MEMORY_MODE = '1';
  t.after(() => { if (old === undefined) delete process.env.MEMORY_MODE; else process.env.MEMORY_MODE = old; });
  memoryCreateSubmission({ id: submission, userId: accountA, title: 'Synthetic dataset',
    input: 'Synthetic input', output: 'Synthetic output', mode: 'direct' });
  const url = await appUrl(t, createApp({ verify }));
  const headersA = { Authorization: `Bearer ${await token()}` };
  const headersB = { Authorization: `Bearer ${await token({ sub: accountB })}`, 'X-Fenlo-User-Id': accountA };
  const denied = await fetch(url + '/api/submissions', { headers: { 'X-Fenlo-User-Id': accountA } });
  assert.equal(denied.status, 401);
  await denied.text();
  const owned = await fetch(url + '/api/submissions', { headers: headersA });
  assert.equal(owned.status, 200);
  assert.match(owned.headers.get('cache-control'), /no-store/);
  assert.equal((await owned.json()).submissions[0].id, submission);
  const other = await fetch(url + '/api/submissions', { headers: headersB });
  assert.deepEqual(await other.json(), { submissions: [] });
  for (const [path, method] of [['/' + submission, 'GET'], ['/' + submission + '/regenerate', 'POST']]) {
    const target = await fetch(url + '/api/submissions' + path, { headers: headersB, method });
    assert.equal(target.status, 404);
    await target.text();
  }
  const plan = await fetch(url + '/api/usage/plan', {
    headers: { ...headersA, 'Content-Type': 'application/json' }, method: 'POST', body: '{"plan":"pro"}',
  });
  assert.equal(plan.status, 403);
  await plan.text();
  const usage = await fetch(url + '/api/usage', { headers: headersA });
  assert.equal((await usage.json()).plan, 'free');
});
