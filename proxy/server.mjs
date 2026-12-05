#!/usr/bin/env node
/* Petit proxy audio pour Litchify — supprime les pubs et permet la lecture
 * écran verrouillé (l'app lit alors un <audio> au lieu de l'iframe YouTube).
 *
 * Prérequis : Node 18+ et `yt-dlp` dans le PATH.
 * Lancement   : node proxy/server.mjs            (port 8787 par défaut)
 * Docker      : voir proxy/Dockerfile
 * Puis dans config.js :  AUDIO_PROXY = "https://TON-DOMAINE/audio?id={id}&itag={itag}"
 *
 * L'URL de flux YouTube est liée à l'IP qui l'a résolue : c'est pour ça que ce
 * proxy relaie les octets (et pas seulement l'URL), avec support des requêtes
 * `Range` pour que la barre de progression réponde instantanément.
 */
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { isVideoId, normalizeItag, contentTypeFor, ytDlpArgs, baseHeaders, rangeFromHeader } from './lib.mjs';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const TOKEN = process.env.PROXY_TOKEN || '';
const YTDLP = process.env.YTDLP || 'yt-dlp';
const TTL_MS = Number(process.env.URL_TTL_MS || 3 * 60 * 60 * 1000);

const cache = new Map(); // `${id}:${itag}` -> { url, at }

function resolveStream(videoId, itag) {
  const key = `${videoId}:${itag}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return Promise.resolve(hit.url);

  return new Promise((resolve, reject) => {
    const args = ytDlpArgs(videoId, itag);
    execFile(YTDLP, args, { timeout: 30_000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(err);
      const url = String(stdout).split('\n').map((l) => l.trim()).filter(Boolean).pop();
      if (!url || !/^https?:/.test(url)) return reject(new Error('yt-dlp : URL introuvable'));
      cache.set(key, { url, at: Date.now() });
      resolve(url);
    });
  });
}

function send(res, status, headers, body = '') {
  res.writeHead(status, baseHeaders(headers));
  res.end(body);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') return send(res, 204, { 'access-control-allow-methods': 'GET, HEAD, OPTIONS' });
  if (url.pathname === '/health') return send(res, 200, { 'content-type': 'text/plain' }, 'ok');
  if (url.pathname !== '/audio') return send(res, 404, { 'content-type': 'text/plain' }, 'not found');

  if (TOKEN && url.searchParams.get('token') !== TOKEN) {
    return send(res, 401, { 'content-type': 'text/plain' }, 'token invalide');
  }

  const id = url.searchParams.get('id') || '';
  if (!isVideoId(id)) return send(res, 400, { 'content-type': 'text/plain' }, 'id invalide');
  const itag = normalizeItag(url.searchParams.get('itag'));

  let upstream;
  try {
    const streamUrl = await resolveStream(id, itag);
    const headers = {};
    const range = req.headers.range;
    if (range) headers.range = range;
    // Un couple (id, itag) peut être demandé en parallèle par le <audio> : on
    // laisse undici gérer la connexion, chaque réponse est streamée telle quelle.
    upstream = await fetch(streamUrl, { headers, redirect: 'follow' });
  } catch (e) {
    console.error('[audio]', id, e?.message || e);
    return send(res, 502, { 'content-type': 'text/plain' }, 'flux indisponible');
  }

  if (!upstream.ok && upstream.status !== 206) {
    return send(res, 502, { 'content-type': 'text/plain' }, `amont ${upstream.status}`);
  }

  const out = {
    'content-type': upstream.headers.get('content-type') || contentTypeFor(itag),
    'accept-ranges': 'bytes',
  };
  for (const h of ['content-length', 'content-range', 'etag', 'last-modified']) {
    const v = upstream.headers.get(h);
    if (v) out[h] = v;
  }

  res.writeHead(upstream.status === 206 ? 206 : 200, baseHeaders(out));
  if (req.method === 'HEAD') return res.end();

  try {
    const reader = upstream.body?.getReader();
    if (!reader) return res.end();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(Buffer.from(value))) {
        await new Promise((r) => res.once('drain', r));
      }
    }
  } catch (e) {
    // Coupure côté client (changement de piste) : rien à signaler.
  } finally {
    res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Proxy audio Litchify : http://${HOST}:${PORT}/audio?id=VIDEO_ID&itag=140`);
  console.log(`config.js  →  AUDIO_PROXY = "${process.env.PUBLIC_URL || `http://localhost:${PORT}`}/audio?id={id}&itag={itag}"`);
});
