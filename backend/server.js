/**
 * cPanel Node.js startup file. The panel runs `node server.js` and sets PORT.
 */
const { createServer } = require('http');
const { parse } = require('url');
const next = require('next');

const port = Number(process.env.PORT) || 3000;
const hostname = '127.0.0.1';
const app = next({ dev: false, hostname, port });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  createServer((req, res) => {
    const parsed = parse(req.url, true);
    const pathname = String(parsed.pathname || '');
    // Old coach HTML used relative src="nutrition-centres/...". Browsers hit
    // /coach/city/area/nutrition-centres/... (Passenger → this server). Apache
    // .htaccess cannot override Passenger, so redirect here to /uploads.
    const marker = '/nutrition-centres/';
    const at = pathname.toLowerCase().indexOf(marker);
    if (at >= 0 && /\.(jpe?g|png|webp|gif)$/i.test(pathname)) {
      const key = pathname.slice(at + 1); // nutrition-centres/...
      res.writeHead(302, {
        Location: `/uploads/${key}`,
        'Cache-Control': 'no-store',
      });
      res.end();
      return;
    }
    handle(req, res, parsed);
  }).listen(port, hostname, () => {
    if (process.env.DB_POOL_METRICS !== '1') return;
    import('./shared/lib/dbPoolMetricsLog.js')
      .then(({ bindPoolMetricsLogShutdown }) => {
        bindPoolMetricsLogShutdown();
        return import('./shared/lib/prisma.js');
      })
      .then(({ logPoolMetricsProcessStart }) => {
        logPoolMetricsProcessStart();
      })
      .catch(() => {
        console.error('[ERROR] db pool metrics file unavailable');
      });
  });
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
