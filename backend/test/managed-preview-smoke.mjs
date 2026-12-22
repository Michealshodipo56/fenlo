// Preview-only synthetic hosted smoke. Never run against production.
import {randomUUID,randomBytes} from 'node:crypto'; import {once} from 'node:events';
const safeAuth="https://ep-silent-sunset-bm2dup9z.neonauth.c-18.us-east-1.aws.neon.tech/fenlo_fallback_qa/auth";
let stage='guard';
const check=(v)=>{if(!v)throw new Error('assertion');}; 
const req=(url,init={})=>fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(10000)});
const one=async(label)=>{
 stage='signup-'+label; const email='fenlo-qa-'+randomUUID()+'@example.test',password=randomBytes(24).toString('hex'),origin='http://localhost:3000';
 const h={'content-type':'application/json',origin};
 const a=await req(safeAuth+'/sign-up/email',{method:'POST',headers:h,body:JSON.stringify({email,password,name:'Fenlo QA',callbackURL:origin})}); 
 console.log('Fenlo QA '+stage+' HTTP '+a.status);check(a.ok);
 stage='signin-'+label; const b=await req(safeAuth+'/sign-in/email',{method:'POST',headers:h,body:JSON.stringify({email,password})});
 console.log('Fenlo QA '+stage+' HTTP '+b.status);check(b.ok);
 const record=await b.json();const cookie=b.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');
 stage='session-'+label;check(cookie&&record.user?.id);const c=await req(safeAuth+'/get-session',{headers:{cookie,origin}}); 
 console.log('Fenlo QA '+stage+' HTTP '+c.status);check(c.ok);const token=c.headers.get('set-auth-jwt');check(token);return {id:record.user.id,token};
};
let pool,server;const uuidA=randomUUID(),uuidB=randomUUID();
try{check(process.env.VERCEL_ENV==='preview'&&process.env.NEON_AUTH_URL===safeAuth&&new URL(process.env.DATABASE_URL).pathname==='/fenlo_fallback_qa');
 const a=await one('A'),b=await one('B');
 stage='managed-JWT-and-db';const {createNeonVerifier}=await import('../lib/user.js');const verify=createNeonVerifier(safeAuth);
 const claims=JSON.parse(Buffer.from(a.token.split('.')[1],'base64url')); const expected=new URL(safeAuth).origin;
 console.log('Fenlo QA approved claim checks '+JSON.stringify({subjectMatches:claims.sub===a.id,issuerMatches:claims.iss===expected,audienceMatches:claims.aud===expected||Array.isArray(claims.aud)&&claims.aud.includes(expected),rolePresent:typeof claims.role==='string',roleAuthenticated:claims.role==='authenticated',roleAnonymous:claims.role==='anonymous',hasIat:typeof claims.iat==='number',hasExp:typeof claims.exp==='number'}));
 stage='managed-JWT';check(await verify(a.token)===a.id&&await verify(b.token)===b.id&&a.id!==b.id);
 stage='isolated-db';
 const {getPool}=await import('../lib/db.js');pool=getPool();check(pool); 
 await pool.query("INSERT INTO public.submissions(id,user_id,title,input_text,output_text,mode) VALUES($1,$2,'QA A','synthetic','synthetic','direct'),($3,$4,'QA B','synthetic','synthetic','direct')",[uuidA,a.id,uuidB,b.id]);
 const {default:app}=await import('../src/app.js');server=app.listen(0,'127.0.0.1');await once(server,'listening');const serverUrl='http://127.0.0.1:'+server.address().port+'/api/submissions';
 stage='owner-lists';const la=await req(serverUrl,{headers:{authorization:'Bearer '+a.token}});const lb=await req(serverUrl,{headers:{authorization:'Bearer '+b.token}});
 check(la.ok&&lb.ok&&(await la.json()).submissions.some(s=>s.id===uuidA)&&(await lb.json()).submissions.some(s=>s.id===uuidB));
 stage='cross-account';const xa=await req(serverUrl+'/'+uuidB,{headers:{authorization:'Bearer '+a.token}});const xb=await req(serverUrl+'/'+uuidA,{headers:{authorization:'Bearer '+b.token}});const guest=await req(serverUrl);
 check(xa.status===404&&xb.status===404&&guest.status===401);
 stage='parse-export-provider-gate'; const api=serverUrl.replace('/submissions','');const headers={authorization:'Bearer '+a.token};const payload=new FormData();payload.append('file',new Blob(['synthetic document only'],{type:'text/plain'}),'fixture.txt');
 const parsed=await req(api+'/parse',{method:'POST',headers,body:payload});check(parsed.ok&&JSON.stringify(await parsed.json()).includes('synthetic document only'));
 const pdf=await req(api+'/export',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({title:'QA fixture',content:'synthetic document only',format:'pdf'})});check(pdf.status===200&&(await pdf.text()).startsWith('%PDF'));
 const gen=await req(api+'/generate',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({text:'Synthetic test only',mode:'direct'})});check(gen.status===503);
 console.log('Fenlo QA PASS: real sign-in, account isolation, upload, PDF export, no provider calls');
}catch(e){console.log('Fenlo QA FAIL at '+stage+' ('+(e?.cause?.code||e?.code||e?.name||'error')+')');process.exitCode=1}
finally{if(server)await new Promise(r=>server.close(r));if(pool){try{await pool.query('DELETE FROM public.submissions WHERE id IN ($1,$2)',[uuidA,uuidB]);}catch{process.exitCode=1}await pool.end();}}
