// Local development server. The live site runs worker.mjs on Cloudflare.
const http = require('http'), fs = require('fs'), path = require('path');
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch { /* no .env file, or Node older than 20.12 */ }
const { route } = require('./lib/routes');
const { memoryStore } = require('./lib/checker');

const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
const root = path.join(__dirname, 'public') + path.sep;
const store = memoryStore();
const port = process.env.PORT || 3000;

http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  let text = '';
  for await (const chunk of req) text += chunk;
  const result = await route({ method: req.method, path: pathname, origin: `http://localhost:${port}`, test: searchParams.get('test') === '1', text, ip: req.socket.remoteAddress, code: req.headers['x-access-code'] || '' }, { store });
  if (result) { res.writeHead(result.status, result.headers); return res.end(result.body); }
  // Like Cloudflare, serve /example from example.html.
  const name = pathname === '/' ? 'index.html' : path.extname(pathname) ? pathname.slice(1) : `${pathname.slice(1)}.html`;
  const file = path.join(root, name);
  if (!file.startsWith(root) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) { res.writeHead(404, { 'Content-Type': 'text/html' }); return fs.createReadStream(path.join(root, '404.html')).pipe(res); }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log(`AI Visibility Checker: http://localhost:${port}`));
