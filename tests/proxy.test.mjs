import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isVideoId,
  normalizeItag,
  contentTypeFor,
  ytDlpArgs,
  baseHeaders,
  rangeFromHeader,
  ALLOWED_ITAGS,
} from '../proxy/lib.mjs';

test('identifiant de vidéo validé (protection contre l’injection de commande)', () => {
  assert.equal(isVideoId('dQw4w9WgXcQ'), true);
  assert.equal(isVideoId('a_b-c1234XY'), true);
  assert.equal(isVideoId('trop-court'), false);
  assert.equal(isVideoId('dQw4w9WgXcQ; rm -rf /'), false);
  assert.equal(isVideoId('dQw4w9WgXcQ --exec id'), false);
  assert.equal(isVideoId(''), false);
  assert.equal(isVideoId(null), false);
});

test('itag normalisé sur la liste blanche', () => {
  assert.deepEqual(ALLOWED_ITAGS, ['140', '139', '251', '250']);
  assert.equal(normalizeItag('251'), '251');
  assert.equal(normalizeItag(140), '140');
  assert.equal(normalizeItag('999'), '140');
  assert.equal(normalizeItag(undefined), '140');
});

test('type MIME déduit du format', () => {
  assert.equal(contentTypeFor('140'), 'audio/mp4');
  assert.equal(contentTypeFor('251'), 'audio/webm');
  assert.equal(contentTypeFor('inconnu'), 'audio/mp4');
});

test('arguments yt-dlp : URL passée en dernier, identifiant contrôlé', () => {
  const args = ytDlpArgs('dQw4w9WgXcQ', '140');
  assert.equal(args.at(-1), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.ok(args.includes('-g'));
  assert.ok(args.includes('--no-playlist'));
  assert.ok(args.includes('140/bestaudio[ext=m4a]/bestaudio'));
});

test('en-têtes CORS + Range exposés au lecteur audio', () => {
  const h = baseHeaders({ 'content-type': 'audio/mp4' });
  assert.equal(h['access-control-allow-origin'], '*');
  assert.equal(h['access-control-allow-headers'], 'range, if-range');
  assert.match(h['access-control-expose-headers'], /content-range/);
  assert.equal(h['content-type'], 'audio/mp4');
});

test('lecture des en-têtes Range (seek dans la piste)', () => {
  assert.deepEqual(rangeFromHeader('bytes=0-1023'), { start: 0, end: 1023 });
  assert.deepEqual(rangeFromHeader('bytes=5000-'), { start: 5000, end: null });
  assert.deepEqual(rangeFromHeader('bytes=-2048'), { start: null, end: 2048 });
  assert.equal(rangeFromHeader('bytes='), null);
  assert.equal(rangeFromHeader(''), null);
  assert.equal(rangeFromHeader(undefined), null);
});
