/**
 * SyncPlay — Local Development Server
 * Run: node serve.js
 * Then open http://<your-pc-ip>:3000 from your iPhone/iPad
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 3000;
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html',
  '.css':  'text/css',
  '.js':   'application/javascript',
  '.json': 'application/json',
  '.png':  'image/png',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
};

const server = http.createServer((req, res) => {
  let url = req.url.split('?')[0];
  if (url === '/') url = '/index.html';

  const filePath = path.join(ROOT, url);

  // Prevent directory traversal
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  ╔══════════════════════════════════════╗');
  console.log('  ║         🎵 SyncPlay Server 🎵        ║');
  console.log('  ╠══════════════════════════════════════╣');
  console.log(`  ║  Local:   http://localhost:${PORT}       ║`);

  // Find LAN IP
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        const addr = `http://${net.address}:${PORT}`;
        console.log(`  ║  Network: ${addr.padEnd(25)}║`);
      }
    }
  }

  console.log('  ╠══════════════════════════════════════╣');
  console.log('  ║  Open the Network URL on both your   ║');
  console.log('  ║  iPhone & iPad (same WiFi) to start! ║');
  console.log('  ╚══════════════════════════════════════╝\n');
});
