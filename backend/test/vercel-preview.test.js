import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import serverlessApp, { createApp } from '../src/app.js';

const testKey = 'preview-test-key-not-a-real-secret-012345';
async function appUrl(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
  return `http://127.0.0.1:${server.address().port}`;
}
function setEnv(t, overrides) {
  const names = ['VERCEL_ENV','FENLO_PREVIEW_SMOKE_TOKEN','DATABASE_URL','GROQ_API_KEY','GEMINI_API_KEY','MEMORY_MODE'];
  const old = Object.fromEntries(names.map(name => [name, process.env[name]]));
  for (const name of names) {
    if (overrides[name] === undefined) delete process.env[name];
    else process.env[name] = overrides[name];
  }
  t.after(() => {
    for (const name of names) {
      if (old[name] === undefined) delete process.env[name];
      else process.env[name] = old[name];
    }
  });
}
const fixture = (content, name, type) => {
  const form = new FormData();
  form.set('file', new Blob([content], { type }), name);
  return form;
};
const protectedHeaders = { Authorization: `Bearer ${testKey}` };

test('cloud health reports verification-only and identity header alone cannot read history', async t => {
  setEnv(t,{});
  const url = await appUrl(t,serverlessApp);
  const health = await fetch(url+'/health');
  assert.equal(health.status,200);
  assert.deepEqual(await health.json(),{ ok:true,service:'fenlo-api',mode:'verification-only',ready:false });
  assert.equal(health.headers.get('Cache-Control'),'no-store');
  for (const path of ['/api/submissions','/API/submissions','/apI/usage']) {
    const r = await fetch(url+path,{headers:{'X-Fenlo-User-Id':'dummy-fixture'}});
    assert.equal(r.status,503);
    await r.text();
  }
});
test('gated preview accepts small TXT and PDF fixtures, exports PDF, and enforces upload limit', async t => {
  setEnv(t,{VERCEL_ENV:'preview',FENLO_PREVIEW_SMOKE_TOKEN:testKey});
  const url=await appUrl(t,serverlessApp);
  const parse = (body,headers=protectedHeaders) => fetch(url+'/api/parse',{method:'POST',headers,body});
  const denied=await parse(fixture('Smoke content','test.txt','text/plain'),{});
  assert.equal(denied.status,503);
  await denied.text();
  const txt=await parse(fixture('Smoke content','test.txt','text/plain'));
  assert.equal(txt.status,200);
  assert.equal((await txt.json()).text,'Smoke content');
  const pdf=await fetch(url+'/api/export',{method:'POST',headers:{...protectedHeaders,'Content-Type':'application/json'},body:JSON.stringify({content:'Smoke body',title:'Smoke preview',format:'pdf'})});
  assert.equal(pdf.status,200);
  assert.match(pdf.headers.get('Content-Type'),/application\/pdf/);
  const bytes=Buffer.from(await pdf.arrayBuffer());
  assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
  const reparse=await parse(fixture(bytes,'test.pdf','application/pdf'));
  assert.equal(reparse.status,200);
  assert.match((await reparse.json()).text,/Smoke body/);
  const oversized=await parse(fixture(Buffer.alloc(4*1024*1024+1,65),'test.txt','text/plain'));
  assert.equal(oversized.status,413);
  await oversized.text();
  const history=await fetch(url+'/api/submissions',{headers:protectedHeaders});
  assert.equal(history.status,503);
  await history.text();
});
test('fixture access denied when a real service variable is supplied or deployed outside preview', async t => {
  setEnv(t,{VERCEL_ENV:'preview',FENLO_PREVIEW_SMOKE_TOKEN:testKey,DATABASE_URL:'never-connect.test'});
  const url=await appUrl(t,serverlessApp);
  for (const mode of ['preview','production']) {
    process.env.VERCEL_ENV=mode;
    if (mode==='production') delete process.env.DATABASE_URL;
    const r=await fetch(url+'/api/parse',{method:'POST',headers:protectedHeaders,body:fixture('Smoke body','test.txt','text/plain')});
    assert.equal(r.status,503);
    await r.text();
  }
});
test('existing standalone app still serves original routes without the preview gate', async t => {
  setEnv(t,{MEMORY_MODE:'1'});
  const url=await appUrl(t,createApp());
  const health=await fetch(url+'/health');
  assert.equal((await health.json()).db.memory,true);
  const history=await fetch(url+'/api/submissions',{headers:{'X-Fenlo-User-Id':'dummy-fixture'}});
  assert.equal(history.status,200);
  assert.deepEqual(await history.json(),{submissions:[]});
});
