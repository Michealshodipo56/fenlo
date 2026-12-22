import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const backend = dirname(dirname(fileURLToPath(import.meta.url)));
const frontend = join(backend, '..', 'frontend');
const dest = join(backend, 'public');
const manifestPath = join(backend, 'generated', 'preview-assets.mjs');
const emptyManifest = '// Empty on checkout and API-only builds. The preview build populates this module.\nexport default {};\n';
const types = new Map([
  ['.html','text/html; charset=utf-8'], ['.js','text/javascript; charset=utf-8'],
  ['.css','text/css; charset=utf-8'], ['.txt','text/plain; charset=utf-8'],
  ['.xml','application/xml; charset=utf-8'], ['.json','application/json; charset=utf-8'],
  ['.woff2','font/woff2'], ['.png','image/png'], ['.jpg','image/jpeg'], ['.jpeg','image/jpeg'],
  ['.webp','image/webp'], ['.ico','image/x-icon'], ['.svg','image/svg+xml'],
]);
const MAX_STATIC_BYTES = 5 * 1024 * 1024;

async function buildManifest(publicDir) {
  const files = {};
  let size = 0;
  async function collect(dir, prefix = '') {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      if (!/^[a-zA-Z0-9_.-]+$/.test(item.name) || item.name.startsWith('.')) continue;
      const route = prefix + '/' + item.name;
      const path = join(dir, item.name);
      if (item.isDirectory()) { await collect(path, route); continue; }
      if (!item.isFile()) throw new Error('Unexpected non-file in Fenlo preview public assets.');
      if (!(route.startsWith('/assets/') || /^\/(index\.html|robots\.txt|sitemap\.xml|favicon\.(ico|svg|png))$/.test(route))) continue;
      const type = types.get(extname(item.name).toLowerCase());
      if (!type) continue;
      const bytes = await readFile(path);
      size += bytes.length;
      if (size > MAX_STATIC_BYTES) throw new Error('Fenlo preview static fallback exceeds 5 MB.');
      files[route] = [type, bytes.toString('base64')];
    }
  }
  await collect(publicDir);
  if (!files['/index.html'] || !files['/assets/js/core/config.js']) {
    throw new Error('Fenlo preview static fallback is incomplete.');
  }
  return '// Generated for this preview only. Do not commit.\nexport default ' + JSON.stringify(files) + ';\n';
}

const production = process.env.VERCEL_ENV === 'production';
const enabled = production
  ? process.env.FENLO_SAME_ORIGIN_PRODUCTION === '1' && process.env.FENLO_ACCOUNTS_PRODUCTION === '1'
  : process.env.FENLO_SAME_ORIGIN_PREVIEW === '1';
if (!enabled) {
  // Do not unexpectedly ship a combined frontend on the existing API deployment.
  await writeFile(manifestPath, emptyManifest);
  console.log('Fenlo combined frontend is disabled for this build.');
} else {
  const auth = (process.env.NEON_AUTH_URL || '').trim().replace(/\/$/, '');
  if (production && auth !== 'https://ep-tiny-wind-ai3siy50.neonauth.c-4.us-east-1.aws.neon.tech/neondb/auth') {
    throw new Error('Production must use the existing Fenlo identity issuer.');
  }
  if (auth) {
    const u = new URL(auth);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash ||
        !u.pathname.endsWith('/auth') || /[<>"'\x00-\x20]/.test(auth)) {
      throw new Error('Set an HTTPS Neon Auth branch URL without credentials or query parameters.');
    }
  }

  // Copy only website inputs. Do not run its .env loader against the source checkout,
  // or pass deployment/database/AI secrets into the frontend build process.
  const stage = await mkdtemp(join(tmpdir(), 'fenlo-web-input-'));
  const output = await mkdtemp(join(backend, '.fenlo-preview-build-'));
  try {
    const copy = (folder, target) => cp(join(frontend, folder), target, {
      recursive: true, filter: path => !basename(path).startsWith('.'),
    });
    await copy('scripts', join(stage, 'scripts'));
    await copy('public', join(stage, 'public'));
    for (const script of ['build-css.mjs', 'inject-config.mjs', 'gen-sitemap.mjs']) {
      execFileSync(process.execPath, [join(stage, 'scripts', script)], {
        cwd: stage, stdio: 'inherit', env: {
          // Legacy build strips the trailing slash, so "/" produces a relative API URL.
          API_URL: '/',
          NEON_AUTH_URL: auth,
          SITE_URL: 'https://fenlo.vercel.app',
        },
      });
    }

    const web = join(stage, 'public');
    const htmlPath = join(web, 'index.html');
    if (!production) {
      const html = (await readFile(htmlPath, 'utf8')).replace(
      /<meta name="robots" content="[^"]*">/,
      '<meta name="robots" content="noindex, nofollow">',
    );
    await writeFile(htmlPath, html);
    await writeFile(join(web, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
    }
    await cp(web, output, { recursive: true });
    await rm(dest, { recursive: true, force: true });
    await rename(output, dest);
    await writeFile(manifestPath, await buildManifest(dest));
    console.log('Built Fenlo same-origin Preview in backend/public.');
  } finally {
    await Promise.all([rm(stage, { recursive: true, force: true }), rm(output, { recursive: true, force: true })]);
  }
}
