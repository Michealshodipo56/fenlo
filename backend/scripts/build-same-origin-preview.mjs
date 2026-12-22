import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const backend = dirname(dirname(fileURLToPath(import.meta.url)));
const frontend = join(backend, '..', 'frontend');
const dest = join(backend, 'public');

if (process.env.FENLO_SAME_ORIGIN_PREVIEW !== '1' || process.env.VERCEL_ENV === 'production') {
  // Do not unexpectedly ship a combined frontend on the existing API deployment.
  console.log('Fenlo combined frontend is disabled for this build.');
} else {
  const auth = (process.env.NEON_AUTH_URL || '').trim().replace(/\/$/, '');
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
    const html = (await readFile(htmlPath, 'utf8')).replace(
      /<meta name="robots" content="[^"]*">/,
      '<meta name="robots" content="noindex, nofollow">',
    );
    await writeFile(htmlPath, html);
    await writeFile(join(web, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
    await cp(web, output, { recursive: true });
    await rm(dest, { recursive: true, force: true });
    await rename(output, dest);
    console.log('Built Fenlo same-origin Preview in backend/public.');
  } finally {
    await Promise.all([rm(stage, { recursive: true, force: true }), rm(output, { recursive: true, force: true })]);
  }
}
