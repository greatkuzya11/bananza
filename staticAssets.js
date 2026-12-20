'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const express = require('express');

// Hash the actual deployed sources once per server start. Legacy URLs keep
// ordinary validators, so old tabs can continue loading optional features.
function installStaticAssets(app, dir) {
  const versions = new Map();
  const versioned = (match, attr, url) => {
    const pathname = url.split('?')[0];
    const filename = path.join(dir, pathname);
    if (!fs.existsSync(filename)) return match;
    const hash = createHash('sha256').update(fs.readFileSync(filename)).digest('hex').slice(0, 20);
    versions.set(pathname, hash);
    return attr + '="' + url + (url.includes('?') ? '&' : '?') + 'h=' + hash + '"';
  };
  const index = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
    .replace(/(src|href)="(\/(?:js|css|vendor)\/[^"?]+\.(?:js|css)(?:\?[^"]*)?)"/g, versioned);
  function sendIndex(req, res) {
    res.set('Cache-Control', 'no-cache').type('html').send(index);
  }
  app.get(['/', '/index.html'], sendIndex);
  app.use(express.static(dir, {
    index: false,
    setHeaders(res) {
      const req = res.req;
      if (versions.has(req.path) && req.query.h === versions.get(req.path)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (req.path === '/sw.js' || req.path.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  }));
  return sendIndex;
}

module.exports = { installStaticAssets };
