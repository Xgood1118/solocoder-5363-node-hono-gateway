const http = require('http');

const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 8000;

const server = http.createServer((req, res) => {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) {
    headers[k] = v;
  }

  const body = {
    path: req.url,
    method: req.method,
    headers,
    port,
    query: req.url.split('?')[1] || '',
  };

  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  console.log(`  x-forwarded-for: ${req.headers['x-forwarded-for'] || '(none)'}`);
  console.log(`  x-real-ip:       ${req.headers['x-real-ip'] || '(none)'}`);

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body, null, 2));
});

server.listen(port, () => {
  console.log(`Echo test server running on port ${port}`);
});
