import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { createApp } from '../src/app.js';
import { getPool } from '../lib/db.js';
import { createGenerationService } from '../lib/generation.js';
import { guestIdentity } from '../routes/guest.js';

test('guest generation is limited, private, and independent of login', async t=>{
  const db=new PGlite();
  const socket=new PGLiteSocketServer({db,host:'127.0.0.1',port:0});
  await db.exec(await readFile(new URL('../sql/schema.sql',import.meta.url),'utf8'));
  await db.exec("INSERT INTO submissions(id,user_id,title,input_text,output_text,mode) VALUES ('private','account','Private','private input','private output','direct')");
  await socket.start();
  const c=new URL(socket.getServerConn().includes('://')?socket.getServerConn():'postgres://'+socket.getServerConn());
  Object.assign(process.env,{
    DATABASE_URL:'postgres://postgres@'+c.host+'/postgres',
    FENLO_GENERATION_ENABLED:'1',FENLO_AI_PROVIDER:'groq',GROQ_API_KEY:'offline-fixture',
    GROQ_MODEL:'offline-fixture',FENLO_GENERATION_MONTHLY_CAP:'2',FENLO_GENERATION_GLOBAL_MONTHLY_CAP:'5',
    FENLO_GUEST_ENABLED:'1',FENLO_GUEST_IP_KEY:'fixture-secret-32-characters-not-live',
    FENLO_GUEST_MONTHLY_CAP:'2',FENLO_GUEST_GLOBAL_MONTHLY_CAP:'3',
  });
  getPool().options.max=1;
  const calls=[];
  const app=createApp({generate:createGenerationService({ask:async ({text})=>{calls.push(text);return 'fixture response';}}),
    verify:async token=>{if(token!=='a.b.c')throw Error('invalid');return 'account';},
    identifyGuest:req=>'guest_'+(req.get('x-test-network')||'a').repeat(64)});
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{await new Promise(r=>server.close(r));await getPool().end();await socket.stop();await db.close();});
  const url='http://127.0.0.1:'+server.address().port;
  const request=async(path,{network='a',body,headers={}}={})=>{
    const res=await fetch(url+path,{headers:{'x-test-network':network,'content-type':'application/json',...headers},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    return {status:res.status,body:await res.json()};
  };
  const g=(network='a',headers={})=>request('/api/guest/generate',{network,headers,body:{text:'guest test',mode:'direct',userId:'account'}});
  assert.equal((await request('/api/submissions/private',{headers:{'X-Fenlo-User-Id':'account'}})).status,401);
  assert.equal((await request('/api/usage')).status,401);
  assert.equal((await g('a',{Authorization:'Bearer invalid'})).status,403);
  const batch=await Promise.all(Array.from({length:5},()=>g()));
  assert.deepEqual(batch.map(r=>r.status).sort(),[200,200,429,429,429]);
  const first=batch.find(r=>r.status===200).body;
  assert.equal(first.submission.output,'fixture response');
  assert.equal(first.submission.input,'guest test');
  assert.equal((await request('/api/guest/usage')).body.count,2);
  assert.equal((await g('b')).status,200);
  assert.equal((await g('c')).status,429);
  assert.equal(calls.length,3);
  assert.equal(Number((await db.query('SELECT count(*) AS n FROM submissions')).rows[0].n),1);
  assert.equal((await request('/api/submissions/'+first.submission.id,{headers:{Authorization:'Bearer a.b.c'}})).status,404);
  assert.equal((await request('/api/generate',{headers:{Authorization:'Bearer a.b.c'},body:{text:'account test'}})).status,200);
  const upload=new FormData();upload.append('file',new Blob(['fixture document']),'test.txt');
  const parsed=await fetch(url+'/api/guest/parse',{method:'POST',body:upload,headers:{'x-test-network':'a'}});
  assert.equal(parsed.status,200);assert.equal((await parsed.json()).text,'fixture document');
  const exp=await fetch(url+'/api/guest/export',{method:'POST',headers:{'content-type':'application/json','x-test-network':'a'},body:JSON.stringify({content:'fixture response',title:'Fixture',format:'pdf'})});
  assert.equal(exp.status,200);assert.match(exp.headers.get('content-type'),/application\/pdf/);assert.equal(Buffer.from(await exp.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
  process.env.FENLO_GUEST_ENABLED='0';
  assert.equal((await g()).status,503);
  assert.equal(calls.length,4);
});

test('network buckets use Vercel trusted forwarding headers, not arbitrary user IDs',()=>{
  const secret='fixture-key-32-characters-not-real';
  const old=[process.env.VERCEL,process.env.VERCEL_ENV];
  const req=x=>({get:k=>x[k]});
  try{
    delete process.env.VERCEL;
    assert.equal(guestIdentity(req({'x-vercel-forwarded-for':'203.0.113.9'}),secret),null);
    process.env.VERCEL='1';process.env.VERCEL_ENV='production';
    const bucket=guestIdentity(req({'x-vercel-forwarded-for':'203.0.113.9','x-fenlo-user-id':'fake'}),secret);
    assert.match(bucket,/^guest_[a-f0-9]{64}$/);
    assert.equal(bucket,guestIdentity(req({'x-vercel-forwarded-for':'::ffff:203.0.113.9'}),secret));
    assert.equal(guestIdentity(req({'x-vercel-forwarded-for':'not-an-ip'}),secret),null);
    assert.equal(guestIdentity(req({'x-vercel-forwarded-for':'203.0.113.9, 127.0.0.1'}),secret),null);
    assert.equal(guestIdentity(req({'x-vercel-forwarded-for':'2001:db8:1:2::1'}),secret),guestIdentity(req({'x-vercel-forwarded-for':'2001:db8:1:2::fff'}),secret));
    assert.notEqual(bucket,guestIdentity(req({'x-vercel-forwarded-for':'203.0.113.10'}),secret));
  } finally {for(const [i,k] of ['VERCEL','VERCEL_ENV'].entries())if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];}
});
