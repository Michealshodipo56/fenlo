import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkEnv,onceOnly} from './provider-preview-smoke.mjs';

const env={VERCEL:'1',VERCEL_ENV:'preview',FENLO_RUN_PROVIDER_SMOKE:'1',FENLO_ACCOUNTS_PREVIEW:'1',
  NEON_AUTH_URL:'https://ep-silent-sunset-bm2dup9z.neonauth.c-18.us-east-1.aws.neon.tech/fenlo_fallback_qa/auth',
  DATABASE_URL:'postgresql://fixture:fixture@ep-silent-sunset-bm2dup9z-pooler.c-18.us-east-1.aws.neon.tech/fenlo_fallback_qa?sslmode=require&channel_binding=require'};

test('paid smoke refuses production, unsafe database URLs and competing flags',()=>{
  assert.doesNotThrow(()=>checkEnv(env));
  for(const patch of [
    {VERCEL_ENV:'production'}, {VERCEL:'0'}, {FENLO_RUN_PROVIDER_SMOKE:'0'},
    {FENLO_GENERATION_ENABLED:'1'}, {FENLO_RUN_LIVE_SMOKE:'1'}, {FENLO_ACCOUNTS_PRODUCTION:'1'},
    {NEON_AUTH_URL:'https://wrong.example.test/qa/auth'},
    {DATABASE_URL:env.DATABASE_URL.replace('/fenlo_fallback_qa','/other_db')},
    {DATABASE_URL:env.DATABASE_URL.replace('-pooler.c-18','-wrong.c-18')},
    {DATABASE_URL:env.DATABASE_URL+'&host=wrong.example.test'},
    {DATABASE_URL:env.DATABASE_URL+'&dbname=other_db'},
  ]) assert.throws(()=>checkEnv({...env,...patch}));
});
test('overlapping attempts cannot issue a second provider call, even on error',async()=>{
  let calls=0;const bounded=onceOnly(async()=>{calls++;throw new Error('fixture');});
  const results=await Promise.allSettled([bounded.invoke({}),bounded.invoke({}),bounded.invoke({})]);
  assert.deepEqual(results.map(r=>r.status),['rejected','rejected','rejected']);
  assert.equal(bounded.attempts,1);
  assert.equal(calls,1);
});
