// Guarded disposable Vercel Preview acceptance test; never print credentials/output.
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const qaAuth='https://ep-silent-sunset-bm2dup9z.neonauth.c-18.us-east-1.aws.neon.tech/fenlo_fallback_qa/auth';
const qaHost=/^ep-silent-sunset-bm2dup9z(?:-pooler)?\.c-18\.us-east-1\.aws\.neon\.tech$/;
const origin='http://localhost:3000';
const marker='guest_fenlo_qa_provider_one_shot';
const input='Synthetic QA fixture. What is 17 multiplied by 19? Answer with the numeric result.';
const check=v=>{ if(!v) throw new Error('assertion'); };
const ask=(url, opts={}, timeout=10000)=>fetch(url,{...opts,redirect:'error',signal:AbortSignal.timeout(timeout)});
const json=(body,headers={})=>({method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
const auth=(path,opts={})=>ask(qaAuth+path,{...opts,headers:{origin,...opts.headers}});
function checkEnv(env) {
  const u=new URL(env.DATABASE_URL||'invalid:');
  check(env.VERCEL==='1' && env.VERCEL_ENV==='preview' && env.FENLO_RUN_PROVIDER_SMOKE==='1' &&
    env.FENLO_RUN_LIVE_SMOKE!=='1' && env.FENLO_ACCOUNTS_PREVIEW==='1' && env.FENLO_ACCOUNTS_PRODUCTION!=='1' &&
    env.FENLO_GENERATION_ENABLED!=='1' && env.NEON_AUTH_URL===qaAuth &&
    ['postgres:','postgresql:'].includes(u.protocol) && qaHost.test(u.hostname) &&
    u.pathname==='/fenlo_fallback_qa' && !u.hash && (!u.port||u.port==='5432') &&
    !Array.from(u.searchParams.keys()).some(k=>!['sslmode','channel_binding'].includes(k)));
}
export { checkEnv };

export function onceOnly(fn) {
  let attempts=0;
  return {
    get attempts(){ return attempts; },
    async invoke(args) {
      check(attempts===0);
      attempts++;
      return fn(args);
    },
  };
}

async function run() {
  let stage='guard', db, server, userId, cookie;
  try {
    checkEnv(process.env);
    // Changes are local to this build process; the deployed API remains generation-off.
    Object.assign(process.env,{FENLO_GENERATION_ENABLED:'1',FENLO_GENERATION_MONTHLY_CAP:'1',FENLO_GENERATION_GLOBAL_MONTHLY_CAP:'1'});
    stage='provider-readiness';
    const { createGenerationService, providerReady }=await import('../lib/generation.js');
    const { generateContent }=await import('../lib/ai.js');
    const { getPool }=await import('../lib/db.js');
    check(providerReady());
    db=getPool();
    check(db);
    const getBudget=async()=>{
      const result=await db.query("SELECT count FROM public.fenlo_generation_budget WHERE period=date_trunc('month',NOW() AT TIME ZONE 'UTC')::date");
      return result.rows[0]?.count??0;
    };
    stage='durable-one-shot';
    check(await getBudget()===0);
    // Keep this durable marker even after failure: never reissue a billable call.
    check((await db.query("INSERT INTO public.usage(user_id,count,plan,reset_at) VALUES($1,1,'free',NOW()) ON CONFLICT DO NOTHING RETURNING 1",[marker])).rowCount===1);
    const email='fenlo-provider-qa-'+randomUUID()+'@example.test';
    const password=randomBytes(24).toString('hex');
    stage='managed-signup';
    const signup=await auth('/sign-up/email',json({email,password,name:'Fenlo synthetic provider QA',callbackURL:origin}));
    check(signup.ok);
    const registered=await signup.json();
    check(typeof registered.user?.id==='string' && registered.user?.email===email);
    userId=registered.user.id;
    stage='managed-signin';
    const login=await auth('/sign-in/email',json({email,password}));
    check(login.ok && (await login.json()).user?.id===userId);
    cookie=login.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');
    check(cookie);
    stage='managed-session';
    const session=await auth('/get-session',{headers:{cookie}});
    const token=session.headers.get('set-auth-jwt');
    check(session.ok && token && (await session.json()).user?.id===userId);
    const { createNeonVerifier }=await import('../lib/user.js');
    check(await createNeonVerifier(qaAuth)(token)===userId);
    const provider=onceOnly(generateContent);
    const { createApp }=await import('../src/app.js');
    server=createApp({verificationOnly:true,hosted:true,generate:createGenerationService({ask:args=>provider.invoke(args)})})
      .listen(0,'127.0.0.1');
    await once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port;
    const headers={authorization:'Bearer '+token};
    stage='api-ready';
    const health=await ask(base+'/health');
    check(health.ok && (await health.json()).generationReady===true);
    stage='provider-one-request';
    const made=await ask(base+'/api/generate',json({text:input,mode:'direct'},headers),50000);
    check(made.status===200 && provider.attempts===1);
    const result=await made.json();
    check(typeof result.content==='string' && /\b323\b/.test(result.content) &&
      !/demo mode|demo stub|statistics is the branch/i.test(result.content) &&
      typeof result.submission?.id==='string' && result.usage?.count===1 &&
      result.usage?.limit===1 && result.usage?.remaining===0);
    stage='durable-result-and-quota';
    const saved=await ask(base+'/api/submissions/'+encodeURIComponent(result.submission.id),{headers});
    check(saved.ok && (await saved.json()).submission?.output===result.content);
    const usage=await ask(base+'/api/usage',{headers});
    check(usage.ok && (await usage.json()).count===1 && await getBudget()===1);
  } catch {
    console.log('Fenlo provider QA FAIL at '+stage+' (no retry)');
    process.exitCode=1;
  } finally {
    if(server) await new Promise(r=>server.close(r));
    if(cookie){
      try{check((await auth('/sign-out',{method:'POST',headers:{cookie}})).ok);}
      catch{console.log('Fenlo provider QA FAIL at synthetic-session-cleanup');process.exitCode=1;}
    }
    if(db){
      try{
        if(userId){
          await db.query('DELETE FROM public.submissions WHERE user_id=$1 AND input_text=$2',[userId,input]);
          await db.query('DELETE FROM public.usage WHERE user_id=$1',[userId]);
          const left=await db.query('SELECT EXISTS(SELECT 1 FROM public.submissions WHERE user_id=$1) OR EXISTS(SELECT 1 FROM public.usage WHERE user_id=$1) AS remains',[userId]);
          check(left.rows[0]?.remains===false);
        }
      }catch{console.log('Fenlo provider QA FAIL at synthetic-data-cleanup');process.exitCode=1;}
      await db.end();
    }
  }
  if(!process.exitCode) console.log('Fenlo provider QA PASS: managed sign-in, one live result, persisted output, quota, synthetic app/session cleanup');
}
if(import.meta.url.startsWith('file:') && process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) await run();
