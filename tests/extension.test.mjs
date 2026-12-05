import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const dir = new URL('../extension/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, dir), 'utf8');

/* Charge ads-main.js comme le ferait une frame YouTube, dans un bac à sable. */
function loadInFrame({ fetchImpl } = {}) {
  const sandbox = {
    Headers,
    Response,
    fetch:
      fetchImpl ||
      (async () =>
        new Response(
          JSON.stringify({
            adPlacements: [{ adPlacementRenderer: {} }],
            adSlots: [{}],
            playerAds: [{}],
            playerConfig: { ssapConfig: {}, other: true },
            videoDetails: { videoId: 'vid' },
          }),
          { headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } },
        )),
    XMLHttpRequest: class {},
    document: { readyState: 'complete', querySelector: () => null, addEventListener() {} },
    setInterval: () => 0,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('ads-main.js'), sandbox, { filename: 'ads-main.js' });
  return sandbox;
}

test('stripAds retire toutes les clés publicitaires connues', () => {
  const { __litchifyAds } = loadInFrame();
  const payload = {
    adPlacements: [1],
    adSlots: [2],
    playerAds: [3],
    adBreakHeartbeatParams: 'x',
    adParams: 'y',
    playerConfig: { ssapConfig: { a: 1 }, keep: 2 },
    videoDetails: { videoId: 'abc' },
  };
  __litchifyAds.stripAds(payload);
  assert.deepEqual(Object.keys(payload).sort(), ['playerConfig', 'videoDetails']);
  assert.deepEqual(payload.playerConfig, { keep: 2 });
});

test('les réponses de youtubei/v1/player sont réécrites sans pub', async () => {
  const frame = loadInFrame();
  const res = await frame.fetch('https://www.youtube.com/youtubei/v1/player?key=x');
  const json = await res.json();
  assert.equal(json.adPlacements, undefined);
  assert.equal(json.adSlots, undefined);
  assert.equal(json.playerAds, undefined);
  assert.equal(json.playerConfig.ssapConfig, undefined);
  assert.deepEqual(json.videoDetails, { videoId: 'vid' });
  // Le corps est redevenu du JSON en clair : l'en-tête gzip ne doit pas rester.
  assert.equal(res.headers.get('content-encoding'), null);
});

test('les autres requêtes ne sont pas touchées', async () => {
  const frame = loadInFrame({
    fetchImpl: async () => new Response('ok', { headers: { 'content-type': 'text/plain' } }),
  });
  const res = await frame.fetch('https://www.youtube.com/iframe_api');
  assert.equal(await res.text(), 'ok');
});

test('isPlayerCall cible player/next/reel, pas le reste', () => {
  const { __litchifyAds } = loadInFrame();
  assert.equal(__litchifyAds.isPlayerCall('https://www.youtube.com/youtubei/v1/player?x=1'), true);
  assert.equal(__litchifyAds.isPlayerCall('https://www.youtube.com/youtubei/v1/next?x=1'), true);
  assert.equal(__litchifyAds.isPlayerCall('https://www.youtube.com/youtubei/v1/reel/reel_item_watch'), true);
  assert.equal(__litchifyAds.isPlayerCall('https://www.youtube.com/youtubei/v1/browse'), false);
  assert.equal(__litchifyAds.isPlayerCall('https://www.youtube.com/iframe_api'), false);
  assert.equal(__litchifyAds.isPlayerCall(undefined), false);
});

test('manifest : injecté dans toutes les frames, dès le document, côté page', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.host_permissions.includes('*://*.youtube-nocookie.com/*'));
  const cs = manifest.content_scripts[0];
  assert.equal(cs.all_frames, true);
  assert.equal(cs.run_at, 'document_start');
  assert.equal(cs.world, 'MAIN');
  assert.deepEqual(cs.js, ['ads-main.js']);
  assert.ok(cs.matches.includes('*://*.youtube.com/*'));
  const rule = manifest.declarative_net_request.rule_resources[0];
  assert.equal(rule.path, 'rules.json');
});

test('rules.json : blocage réseau des régies publicitaires', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const rulesPath = path.join(new URL('.', dir).pathname, manifest.declarative_net_request.rule_resources[0].path);
  const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  assert.ok(rules.length >= 5);
  const filters = rules.map((r) => r.condition.urlFilter).join(' ');
  for (const f of ['youtube.com/pagead/', 'youtube.com/api/stats/ads', 'doubleclick.net', 'googlesyndication.com']) {
    assert.ok(filters.includes(f), `règle manquante : ${f}`);
  }
  for (const r of rules) {
    assert.equal(typeof r.id, 'number');
    assert.equal(r.action.type, 'block');
    assert.ok(Array.isArray(r.condition.resourceTypes) && r.condition.resourceTypes.length > 0);
  }
  // Aucune règle ne doit casser la lecture (jamais de blocage de googlevideo).
  assert.ok(!filters.includes('googlevideo'));
});
