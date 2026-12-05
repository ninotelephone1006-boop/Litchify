import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  GUARD_CONFIG,
  durTolerance,
  createGuard,
  stepGuard,
  guardSeek,
  resumePosition,
} from '../player-guard.js';

const ID = 'track123';

const sample = (over = {}) => ({
  state: 1,
  duration: 212.04,
  currentTime: 0.05,
  videoId: ID,
  expectedId: ID,
  expectedDur: 212,
  isAd: false,
  isLive: false,
  ...over,
});

/* Fait avancer le garde sur le vrai titre toutes les 80 ms. */
function playClean(g, fromMs, steps, fromSec = 0.05, over = {}) {
  let now = fromMs, r;
  for (let i = 0; i < steps; i++) {
    now += 80;
    r = stepGuard(g, sample({ currentTime: fromSec + i * 0.08, ...over }), now);
  }
  return { now, r };
}

test('démarrage muet par défaut (desktop) : attend la confirmation avant unMute', () => {
  const g = createGuard(1000);
  assert.equal(g.muted, true);

  let r = stepGuard(g, sample({ state: 3, duration: 0, currentTime: 0, videoId: '' }), 1040);
  assert.equal(r.muted, true);
  assert.equal(r.ad, false);

  r = stepGuard(g, sample({ currentTime: 0.02 }), 1100);
  assert.equal(r.muted, true);
  assert.equal(r.justUnmuted, false);

  r = stepGuard(g, sample({ currentTime: 0.10 }), 1180);
  assert.equal(r.muted, true);

  r = stepGuard(g, sample({ currentTime: 0.18 }), 1260);
  assert.equal(r.muted, false);
  assert.equal(r.justUnmuted, true);
  assert.equal(r.verified, true);
  assert.equal(g.realDur, 212.04);
  assert.equal(r.action, null);
});

test('régression : métadonnées vides et buffering ne bloquent jamais la musique', () => {
  const g = createGuard(1000);
  // YouTube renvoie souvent video_id/title/author vides pendant BUFFERING
  for (let t = 1080; t <= 3000; t += 80) {
    const r = stepGuard(g, sample({ state: 3, duration: 15, videoId: '', currentTime: 0 }), t);
    assert.equal(r.ad, false, 'BUFFERING seul ne doit jamais déclencher une fausse pub');
    assert.equal(r.action, null);
  }
  // Même si getVideoData() est absent (videoId vide) en lecture, la durée correspond -> son rendu
  const { r } = playClean(g, 3000, 4, 0.02, { videoId: '' });
  assert.equal(r.ad, false);
  assert.equal(r.muted, false);
  assert.equal(r.verified, true);
});

test('régression : transition entre deux titres ignore l’état résiduel postMessage de l’ancien titre', () => {
  const g = createGuard(2000, 0, { prevVideoId: 'oldTrack' });
  // Pendant 400 ms, l'iframe rapporte encore l'ancien titre en lecture
  for (let i = 1; i <= 5; i++) {
    const r = stepGuard(
      g,
      sample({ state: 1, videoId: 'oldTrack', duration: 180, currentTime: 42 + i * 0.08, expectedDur: 240 }),
      2000 + i * 80,
    );
    assert.equal(r.ad, false, 'l’ancien titre ne doit pas être pris pour une pub');
    assert.equal(r.action, null, 'aucun seekTo/reload sur l’ancien titre');
  }
  assert.equal(g.sawTransition, false);

  // Le nouveau titre arrive et démarre proprement
  const { r } = playClean(g, 2400, 4, 0.02, { duration: 240, expectedDur: 240 });
  assert.equal(g.sawTransition, true);
  assert.equal(r.ad, false);
  assert.equal(r.muted, false);
});

test('transition entre deux titres : une vraie pub (nouveau videoId) est détectée immédiatement', () => {
  const g = createGuard(2000, 0, { prevVideoId: 'oldTrack' });
  const r = stepGuard(
    g,
    sample({ state: 1, videoId: 'adCreative999', duration: 15, currentTime: 0.05, expectedDur: 240 }),
    2080,
  );
  assert.equal(g.sawTransition, true);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);
});

test('mode audio direct (iOS/Safari) : démarre avec son dans le geste clic, mais coupe toute pub', () => {
  const g = createGuard(1000, 0, { startMuted: false });
  assert.equal(g.muted, false);

  // Titre propre : lecture sonore immédiate sans coupure
  let r = stepGuard(g, sample({ currentTime: 0.05 }), 1080);
  assert.equal(r.ad, false);
  assert.equal(r.muted, false);
  assert.equal(r.verified, true);

  // Nouveau titre avec pré-roll en mode direct : coupé dès la 1re image PLAYING
  const g2 = createGuard(2000, 0, { startMuted: false });
  r = stepGuard(g2, sample({ duration: 15, currentTime: 0.02 }), 2080);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);

  // Fin de pub : attente postAdConfirmMs (320 ms) puis retour du son
  const res = playClean(g2, 2200, 5, 0.02);
  assert.equal(res.r.ad, false);
  assert.equal(res.r.muted, false);
});

test('pause et mise en tampon réseau normale ne coupent pas le son', () => {
  const g = createGuard(1000);
  playClean(g, 1000, 3);
  assert.equal(g.muted, false);

  let r = stepGuard(g, sample({ state: 2, currentTime: 5 }), 1300);
  assert.equal(r.muted, false);
  r = stepGuard(g, sample({ state: 3, currentTime: 5 }), 1800);
  assert.equal(r.muted, false);
  assert.equal(r.ad, false);
  r = stepGuard(g, sample({ state: 1, currentTime: 5.1 }), 2600);
  assert.equal(r.muted, false);
  assert.equal(r.action, null);
});

test('tolérance de durée adaptative : écarts légers acceptés, vraies pubs bloquées', () => {
  assert.equal(durTolerance(60), 8);
  assert.ok(durTolerance(212) > 16 && durTolerance(212) < 18);
  assert.equal(durTolerance(3600), 30);

  // Écart de ±5 s ou ±10 s sur un titre de 212 s -> vrai titre, jamais bloqué
  for (const d of [200, 207, 211, 217, 225]) {
    const g = createGuard(1000);
    const { r } = playClean(g, 1000, 4, 0.02, { duration: d });
    assert.equal(r.ad, false, `duration=${d} ne doit pas être prise pour une pub`);
    assert.equal(r.muted, false);
    assert.equal(g.realDur, d);
  }

  // Pubs de 6 s, 15 s, 30 s, 60 s, 260 s sur un titre de 212 s -> toutes bloquées
  for (const d of [6, 15, 30, 60, 260]) {
    const g = createGuard(1000);
    const r = stepGuard(g, sample({ duration: d, currentTime: 0.1 }), 1100);
    assert.equal(r.ad, true, `duration=${d} doit être détectée comme pub`);
    assert.equal(r.muted, true);
  }
});

test('flux en direct (live) : la durée qui grandit ne déclenche jamais de fausse pub', () => {
  const g = createGuard(1000, 0, { isLive: true });
  let { now, r } = playClean(g, 1000, 4, 1200, { expectedDur: 0, duration: 1200, isLive: true });
  assert.equal(r.muted, false);
  assert.equal(r.ad, false);

  // 2 minutes plus tard, la durée du live a grandi de 120 s
  r = stepGuard(g, sample({ expectedDur: 0, duration: 1320, currentTime: 1320, isLive: true }), now + 1200);
  assert.equal(r.ad, false);
  assert.equal(r.muted, false);
});

test('getDuration() temporairement à 0 au démarrage : attend sans fuite puis libère le son après fallback', () => {
  const g = createGuard(1000);
  // Pendant 300 ms, duration vaut 0 -> garde le son coupé
  let r = stepGuard(g, sample({ duration: 0, currentTime: 0.02 }), 1100);
  assert.equal(r.muted, true);
  assert.equal(r.ad, false);
  r = stepGuard(g, sample({ duration: 0, currentTime: 0.22 }), 1300);
  assert.equal(r.muted, true);

  // Si la durée reste à 0 au-delà de zeroDurFallbackMs (1,2 s), ne pas rester muet à vie
  stepGuard(g, sample({ duration: 0, currentTime: 1.3 }), 2350);
  stepGuard(g, sample({ duration: 0, currentTime: 1.4 }), 2430);
  r = stepGuard(g, sample({ duration: 0, currentTime: 1.5 }), 2520);
  assert.equal(r.muted, false);
});

test('pré-roll skippable : muette dès la 1re image, avancée en fin de pub, son rendu après confirmation', () => {
  const g = createGuard(1000);
  stepGuard(g, sample({ state: 3, duration: 0, currentTime: 0 }), 1050);

  let r = stepGuard(g, sample({ duration: 15, currentTime: 0.05 }), 1100);
  assert.equal(r.ad, true);
  assert.equal(r.justBlocked, true);
  assert.equal(r.muted, true);
  assert.equal(r.duration, 212);
  assert.equal(r.displayTime, 0);

  r = stepGuard(g, sample({ duration: 15, currentTime: 0.37 }), 1420);
  assert.equal(r.action, null);

  r = stepGuard(g, sample({ duration: 15, currentTime: 0.45 }), 1500);
  assert.deepEqual(r.action, { type: 'seek-end', to: 14.9 });

  r = stepGuard(g, sample({ duration: 15, currentTime: 0.53 }), 1580);
  assert.equal(r.action, null);

  r = stepGuard(g, sample({ state: 3, duration: 212.04, currentTime: 0 }), 1660);
  assert.equal(r.muted, true);
  r = stepGuard(g, sample({ currentTime: 0.02 }), 1740);
  assert.equal(r.muted, true);
  r = stepGuard(g, sample({ currentTime: 0.26 }), 1980);
  assert.equal(r.muted, true);
  r = stepGuard(g, sample({ currentTime: 0.34 }), 2060);
  assert.equal(r.muted, false);
  assert.equal(r.justUnmuted, true);
});

test('bumper court (<= 8 s) : muet sans rechargement inutile', () => {
  const g = createGuard(1000);
  let now = 1100;
  for (let i = 0; i < 40; i++) {
    const r = stepGuard(g, sample({ duration: 6, currentTime: i * 0.08 }), now);
    assert.equal(r.ad, true);
    assert.equal(r.muted, true);
    assert.notEqual(r.action?.type, 'reload', 'un bumper de 6 s finit plus vite sans reload');
    now += 80;
  }
});

test('pré-roll imposée (> 8 s) : 1 seul rechargement max, budget restauré après 30 s de musique', () => {
  const g = createGuard(1000);
  let now = 1100;
  stepGuard(g, sample({ duration: 30, currentTime: 0.1 }), now);

  now += 400;
  let r = stepGuard(g, sample({ duration: 30, currentTime: 0.5 }), now);
  assert.equal(r.action?.type, 'seek-end');

  now += 1440;
  r = stepGuard(g, sample({ duration: 30, currentTime: 1.9 }), now);
  assert.deepEqual(r.action, { type: 'reload', start: 0 });
  assert.equal(g.reloads, 1);

  // Nouvelle pré-roll après le rechargement -> pas de second reload, reste muet
  now += 320;
  stepGuard(g, sample({ duration: 30, currentTime: 0.1 }), now);
  for (let i = 0; i < 60; i++) {
    now += 80;
    r = stepGuard(g, sample({ duration: 30, currentTime: 0.1 + i * 0.08 }), now);
    assert.notEqual(r.action?.type, 'reload', 'ne doit jamais boucler sur loadVideoById');
    assert.equal(r.muted, true);
  }
  assert.equal(g.reloads, 1);

  // 32 s de vraie musique restaurent le budget
  now += 80;
  stepGuard(g, sample({ state: 3, currentTime: 0 }), now);
  ({ now } = playClean(g, now, 400, 0.02));
  assert.equal(g.muted, false);
  assert.equal(g.reloads, 0);
});

test('bloc de 2 pubs : aucune fuite sonore pendant le faux retour au titre entre les 2 pubs', () => {
  const g = createGuard(1000);
  stepGuard(g, sample({ duration: 15, currentTime: 0.05 }), 1100);
  stepGuard(g, sample({ duration: 15, currentTime: 14.9 }), 1500);

  let r = stepGuard(g, sample({ currentTime: 0 }), 1580);
  assert.equal(r.muted, true);
  r = stepGuard(g, sample({ currentTime: 0 }), 1660);
  assert.equal(r.muted, true);
  assert.equal(r.justUnmuted, false);

  r = stepGuard(g, sample({ duration: 6, currentTime: 0.02 }), 1740);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);

  stepGuard(g, sample({ state: 3, duration: 212.04, currentTime: 0 }), 2400);
  const res = playClean(g, 2500, 5, 0.02);
  assert.equal(res.r.muted, false);
});

test('pub longue (> 2 min et plus longue que le titre) détectée et contournée sans seek-end', () => {
  const g = createGuard(1000);
  let r = stepGuard(g, sample({ expectedDur: 150, duration: 240, currentTime: 0.1 }), 1100);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);

  r = stepGuard(g, sample({ expectedDur: 150, duration: 240, currentTime: 0.5 }), 1500);
  assert.equal(r.action, null);

  r = stepGuard(g, sample({ expectedDur: 150, duration: 240, currentTime: 1.9 }), 2900);
  assert.deepEqual(r.action, { type: 'reload', start: 0 });
});

test('indicateur isAd explicite et video_id différent détectés même si la durée coïncide', () => {
  const g1 = createGuard(1000);
  assert.equal(stepGuard(g1, sample({ videoId: 'adCreative999' }), 1100).ad, true);

  const g2 = createGuard(1000);
  assert.equal(stepGuard(g2, sample({ state: 3, isAd: true }), 1100).ad, true);
});

test('mid-roll : détectée dès la remise à zéro, progression figée, reprise avec tolérance keyframe', () => {
  const g = createGuard(1000);
  playClean(g, 1000, 3);
  const before = playClean(g, 2000, 3, 89.84);
  assert.equal(before.r.muted, false);

  let r = stepGuard(g, sample({ currentTime: 0.02 }), before.now + 80);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);
  assert.ok(Math.abs(r.displayTime - 90) < 0.01);

  r = stepGuard(g, sample({ duration: 20, currentTime: 0.10 }), before.now + 160);
  assert.equal(r.ad, true);
  r = stepGuard(g, sample({ duration: 20, currentTime: 0.42 }), before.now + 480);
  assert.equal(r.action?.type, 'seek-end');

  r = stepGuard(g, sample({ duration: 20, currentTime: 1.9 }), before.now + 1880);
  assert.equal(r.action?.type, 'reload');
  assert.ok(Math.abs(r.action.start - 91.5) < 0.01);

  // Pré-roll interposée sur la reprise (repart près de 0)
  r = stepGuard(g, sample({ currentTime: 0.2 }), before.now + 2040);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);

  // Reprise sur keyframe légèrement avant 91,5 s (ex. 88 s) -> son rendu sans blocage
  const res = playClean(g, before.now + 2200, 5, 88.0);
  assert.equal(res.r.ad, false);
  assert.equal(res.r.muted, false);
});

test('déplacement manuel normal garde le son actif (pas de mute/unMute inutile sur Safari)', () => {
  const g = createGuard(1000);
  playClean(g, 1000, 4, 30);
  assert.equal(g.muted, false);

  guardSeek(g, 120, 2000, false);
  assert.equal(g.muted, false, 'un seek normal ne doit pas couper le son');

  let now = 2000, r;
  for (let i = 0; i < 15; i++) {
    now += 80;
    r = stepGuard(g, sample({ state: 3, currentTime: 30.2 }), now);
    assert.equal(r.ad, false);
    assert.equal(r.muted, false);
    assert.equal(r.action, null);
  }
  ({ now, r } = playClean(g, now, 3, 117.5)); // keyframe 2,5 s avant 120
  assert.equal(r.ad, false);
  assert.equal(r.muted, false);

  // Retour au début
  guardSeek(g, 0, now + 500, false);
  const back = playClean(g, now + 500, 3, 0.02);
  assert.equal(back.r.ad, false);
  assert.equal(back.r.muted, false);
});

test('durée inconnue (ancien favori) : apprentissage de la durée réelle puis détection des pubs', () => {
  const g = createGuard(1000);
  const res = playClean(g, 1000, 3, 0.05, { expectedDur: 0, duration: 180.5 });
  assert.equal(res.r.muted, false);
  assert.equal(g.realDur, 180.5);

  const r = stepGuard(g, sample({ expectedDur: 0, duration: 15, currentTime: 0.1 }), res.now + 80);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);
});

test('reprise de mid-roll proche de la fin bornée avant la fin du titre', () => {
  const g = createGuard(1000);
  g.verified = true;
  g.realDur = 212.04;
  g.lastGoodTime = 211.5;
  const pos = resumePosition(g, 212);
  assert.ok(pos <= 210.04 && pos >= 0);
});

test('aucune notification / badge de pub ni placement hors-écran -9999px dans l’UI', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  assert.doesNotMatch(html, /adbadge|npad|npnote|Pub bloquée|Publicité bloquée/i);
  assert.match(html, /name="referrer"\s+content="strict-origin-when-cross-origin"/);

  assert.doesNotMatch(css, /\.adbadge|\.npnote|-9999px/);
  assert.match(css, /#vid\{[^}]*width:200px;height:200px/);

  assert.doesNotMatch(js, /Pub YouTube bloquée|saut auto|adbadge|npad|emptyMeta/);
  assert.match(js, /https:\/\/www\.youtube-nocookie\.com/);
  assert.match(js, /https:\/\/www\.youtube\.com/);
  assert.match(js, /onAutoplayBlocked/);
  assert.match(js, /getVideoUrl/);
});
