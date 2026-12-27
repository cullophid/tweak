#!/usr/bin/env node
/**
 * Standalone local server for Tweak.
 *
 * Usage:
 *   node tweak-bridge.js --port 4321
 *
 * Endpoints (CORS-enabled):
 *   GET  /__tweak/tweak.js  Serves tweak.js directly from this folder
 *   GET  /__tweak/ping      Health check used by tweak.js
 *   POST /__tweak/apply     Receives calibrated values, prints to stdout, and exits 0
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
let port = 4321;

for (let i = 0; i < args.length; i++) {
  if ((args[i] === '--port' || args[i] === '-p') && args[i + 1]) {
    port = parseInt(args[++i], 10) || 4321;
  }
}

const TWEAK_JS_PATH = path.join(__dirname, 'tweak.js');

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

const server = http.createServer((req, res) => {
  setCors(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const pathname = new URL(req.url, `http://localhost:${port}`).pathname;

  if (pathname === '/__tweak/tweak.js' && (req.method === 'GET' || req.method === 'HEAD')) {
    fs.readFile(TWEAK_JS_PATH, (err, content) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('tweak.js not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : content);
    });
    return;
  }

  if (pathname === '/__tweak/ping' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (pathname === '/__tweak/apply' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 5 * 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      let payload = null;
      try {
        payload = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));

      if (payload && payload.formatted) {
        process.stdout.write(payload.formatted + '\n');
      } else {
        process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
      }

      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 200).unref();
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(port, '127.0.0.1', () => {
  process.stderr.write(`Tweak server listening at http://localhost:${port}\n`);
});
