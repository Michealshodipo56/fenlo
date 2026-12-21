import { loadEnv } from '../lib/load-env.js';
loadEnv();

const { createApp } = await import('./app.js');
const port = process.env.PORT || 4000;
const verificationOnly = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
createApp({ verificationOnly, hosted: verificationOnly }).listen(port, '0.0.0.0', () => {
  console.log(`Fenlo API listening on port ${port}`);
});
