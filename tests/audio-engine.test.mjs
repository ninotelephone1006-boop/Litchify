import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAudioEngine, streamUrl, ENGINE_STATES } from '../audio-engine.js';

/* Faux élément <audio> : assez complet pour tester la façade sans navigateur. */
function fakeEl() {
  const listeners = {};
  const el = {
    src: '',
    paused: true,
    ended: false,
    muted: false,
    volume: 1,
    playbackRate: 1,
    currentTime: 0,
    duration: 212.5,
    load() { el.ended = false; el.paused = true; },
    setAttribute(k, v) { el[k] = v; },
    removeAttribute(k) { delete el[k]; },
    addEventListener(k, f) { (listeners[k] ||= []).push(f); },
    fire(k) { (listeners[k] || []).forEach((f) => f()); },
    play() { el.paused = false; el.fire('play'); return Promise.resolve(); },
    pause() { el.paused = true; el.fire('pause'); },
  };
  return el;
}

const TEMPLATE = 'https://proxy.exemple/audio?id={id}&itag={itag}';

test('URL de flux construite depuis le gabarit, identifiant encodé', () => {
  assert.equal(streamUrl(TEMPLATE, 'abc123'), 'https://proxy.exemple/audio?id=abc123&itag=140');
  assert.equal(streamUrl('https://x/{id}', 'a b/c'), 'https://x/a%20b%2Fc');
  assert.equal(streamUrl('', 'abc'), '');
  assert.equal(streamUrl(TEMPLATE, ''), '');
});

test('le moteur audio imite l’API YT.Player utilisée par l’app', () => {
  const el = fakeEl();
  const states = [];
  const P = createAudioEngine({ el, urlFor: (id) => streamUrl(TEMPLATE, id), onState: (s) => states.push(s) });

  // Aucun titre chargé
  assert.equal(P.getPlayerState(), ENGINE_STATES.UNSTARTED);
  assert.equal(P.getDuration(), 212.5);
  assert.equal(P.getIframe(), null);
  assert.equal(P.getAdState(), 0);

  P.loadVideoById('vid42');
  assert.equal(el.src, 'https://proxy.exemple/audio?id=vid42&itag=140');
  assert.equal(P.getPlayerState(), ENGINE_STATES.PLAYING);
  assert.equal(P.getVideoData().video_id, 'vid42');
  assert.match(P.getVideoUrl(), /watch\?v=vid42$/);

  P.pauseVideo();
  assert.equal(P.getPlayerState(), ENGINE_STATES.PAUSED);

  P.playVideo();
  assert.equal(P.getPlayerState(), ENGINE_STATES.PLAYING);

  el.currentTime = 42.5;
  assert.equal(P.getCurrentTime(), 42.5);
  P.seekTo(90);
  assert.equal(el.currentTime, 90);

  // Fin de piste → état 0, ce que l'app interprète comme « morceau terminé ».
  el.ended = true;
  el.fire('ended');
  assert.equal(P.getPlayerState(), ENGINE_STATES.ENDED);
  assert.ok(states.includes(ENGINE_STATES.ENDED));

  // Un nouveau titre remet l'état à zéro.
  P.loadVideoById('vid43');
  assert.equal(P.getPlayerState(), ENGINE_STATES.PLAYING);
});

test('mute + volume 0 puis restauration : aucune pub ne peut devenir audible', () => {
  const el = fakeEl();
  const P = createAudioEngine({ el, urlFor: (id) => streamUrl(TEMPLATE, id) });
  P.loadVideoById('vid');
  P.mute();
  P.setVolume(0);
  assert.equal(el.volume, 0);
  assert.equal(P.isMuted(), true);
  P.unMute();
  P.setVolume(80);
  assert.equal(el.volume, 0.8);
  assert.equal(P.isMuted(), false);
});

test('un flux audio direct ne déclenche aucune détection de pub', async () => {
  const { createGuard, stepGuard } = await import('../player-guard.js');
  const el = fakeEl();
  const P = createAudioEngine({ el, urlFor: (id) => streamUrl(TEMPLATE, id) });
  P.loadVideoById('vid');
  const g = createGuard(1000);
  let now = 1000, r;
  for (let i = 0; i < 20; i++) {
    now += 80;
    el.currentTime = i * 0.08;
    r = stepGuard(g, {
      state: P.getPlayerState(),
      duration: P.getDuration(),
      currentTime: P.getCurrentTime(),
      videoId: P.getVideoData().video_id,
      expectedId: 'vid',
      expectedDur: 212.5,
      isAd: false,
      isLive: false,
    }, now);
  }
  assert.equal(r.ad, false);
  assert.equal(g.adCount, 0);
});

test('config : AUDIO_PROXY est optionnel et l’app le branche proprement', () => {
  const cfg = fs.readFileSync(new URL('../config.js', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(cfg, /export const AUDIO_PROXY\s*=\s*""/);
  assert.match(js, /if\(AUDIO_PROXY\)mountAudioEngine\(\)/);
  assert.match(js, /createAudioEngine\(/);
  // L'iframe reste le moteur par défaut quand le proxy n'est pas configuré.
  assert.match(js, /youtube-nocookie\.com/);
});
