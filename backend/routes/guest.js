import express from 'express';
import { createHmac, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { getUsage, positiveInt, GenerationLimit, quotaConfiguration } from '../lib/usage.js';
import { inTransaction, hasDb } from '../lib/db.js';
import { generationError, MAX_INPUT } from '../lib/generation.js';
import { truncateTitle } from '../lib/submissions.js';
import { createParseRouter } from './parse.js';
import exportRouter from './export.js';

export function guestConfiguration() {
  const secret = process.env.FENLO_GUEST_IP_KEY || '';
  const accountCap = positiveInt(process.env.FENLO_GUEST_MONTHLY_CAP);
  const base = quotaConfiguration();
  const poolCap = positiveInt(process.env.FENLO_GUEST_GLOBAL_MONTHLY_CAP);
  if (process.env.FENLO_GUEST_ENABLED !== '1' || !hasDb() || secret.length < 32 ||
      !accountCap || !poolCap || !base || accountCap > poolCap || accountCap > base.accountCap || poolCap > base.globalCap) return null;
  return { secret, accountCap, poolCap };
}

// Vercel overwrites x-forwarded-for and supplies x-vercel-forwarded-for.
// Never accept a client-selected guest ID/cookie or forwarding headers on
// standalone hosts. IPv6 clients share a /64 bucket, limiting address rotation.
export function guestIdentity(req, secret) {
  if (process.env.VERCEL !== '1' || !process.env.VERCEL_ENV) return null;
  const ip = (req.get('x-vercel-forwarded-for') || req.get('x-forwarded-for') || '').trim();
  const version = isIP(ip);
  if (!version) return null;
  let network = ip;
  if (version === 6) {
    let normalized;
    try { normalized = new URL('http://[' + ip + ']/').hostname.slice(1, -1); } catch { return null; }
    const [head, tail] = normalized.split('::');
    const a = head ? head.split(':') : [];
    const b = tail ? tail.split(':') : [];
    const groups = tail === undefined ? a : [...a, ...Array(8-a.length-b.length).fill('0'), ...b];
    if (groups.length !== 8) return null;
    if (groups.slice(0,5).every(g => Number.parseInt(g,16)===0) && Number.parseInt(groups[5],16)===65535) {
      const n = Number.parseInt(groups[6],16), m = Number.parseInt(groups[7],16);
      network = [n>>8,n&255,m>>8,m&255].join('.');
    } else network = groups.slice(0,4).map(g=>Number.parseInt(g,16).toString(16)).join(':') + '::/64';
  }
  return 'guest_' + createHmac('sha256', secret).update(network).digest('hex');
}

const DAY = "date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'";
async function reserveTool(userId, operation) {
  // File parsing/export are CPU-bound even without AI. Cap each network
  // and all guests in the same durable transaction before processing payloads.
  return inTransaction(async client => {
    for (const [key, cap] of [[userId+'_'+operation, 20], ['guest_pool_'+operation, 200]]) {
      const r = await client.query(
        `INSERT INTO usage(user_id,count,plan,reset_at) VALUES($1,1,'free',${DAY})
        ON CONFLICT(user_id) DO UPDATE SET
          count = (CASE WHEN usage.reset_at >= ${DAY} THEN GREATEST(COALESCE(usage.count,0),0) ELSE 0 END)+1,
          reset_at = ${DAY}
        WHERE usage.reset_at IS NULL OR usage.reset_at < ${DAY} OR COALESCE(usage.count,0) < $2
        RETURNING count`, [key, cap]);
      if (!r.rows.length) throw new GenerationLimit('Guest file processing limit reached. Try again tomorrow or sign in.');
    }
  });
}

export function createGuestRouter({ generate, identifyGuest }) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control','private, no-store');
    const config = guestConfiguration();
    const id = config && identifyGuest(req, config.secret);
    if (!id || typeof id !== 'string' || !/^guest_[a-f0-9]{64}$/.test(id) || req.get('Authorization')) {
      return res.status(403).json({ error:'Guest access is unavailable for this request.' });
    }
    req.guestId = id; req.guestQuota = config;
    next();
  });
  router.get('/usage', async (req,res) => {
    try { res.json(await getUsage(req.guestId, req.guestQuota.accountCap)); }
    catch (err) { generationError(err,res); }
  });
  router.use(express.json({ limit:'512kb', inflate:false }));
  router.post('/generate', async (req,res) => {
    const {text,mode='full',fileName} = req.body || {};
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_INPUT ||
      !['full','direct'].includes(mode) || (fileName != null &&
      (typeof fileName !== 'string' || fileName.length > 255))) {
      return res.status(400).json({error:'Enter 1–25,000 characters and a valid output mode.'});
    }
    const input = text.trim();
    try {
      // Content is returned directly to the visitor; it is never persisted
      // against the network hash or retrievable via signed-in history routes.
      const result = await generate({userId:req.guestId,text:input,mode,
        guestQuota:req.guestQuota,save:output=>({
          id:randomUUID(),title:truncateTitle(input),input,output,mode,
          fileName:fileName||null,createdAt:new Date().toISOString(),
        })});
      res.json(result);
    } catch(err) { generationError(err,res); }
  });
  function gate(operation) {
    return async (req,res,next) => {
      try { await reserveTool(req.guestId,operation); next(); }
      catch(err) { generationError(err,res); }
    };
  }
  router.use('/parse', (req,res,next)=>req.method==='POST'&&req.path==='/'?next():res.sendStatus(404), gate('parse'), createParseRouter(4));
  router.use('/export', (req,res,next)=>{
    const {content,title,format} = req.body || {};
    if(typeof content!=='string'||!content.trim()||content.length>100000||
      (title!=null&&(typeof title!=='string'||title.length>255))||
      !['pdf','docx','txt','md'].includes(format||'pdf')) {
      return res.status(400).json({error:'Invalid export content or format.'});
    }
    next();
  }, gate('export'), exportRouter);
  return router;
}
