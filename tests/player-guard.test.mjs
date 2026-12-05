import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GUARD_CONFIG,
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
  emptyMeta: false,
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

test('démarrage toujours muet : jamais de unMute immédiat sur le premier PLAYING', () => {
  const g = createGuard(1000);
  assert.equal(g.muted, true);

  // État BUFFERING initial
  let r = stepGuard(g, sample({ state: 3, duration: 0, currentTime: 0 }), 1040);
  assert.equal(r.muted, true);
  assert.equal(r.ad, false);

  // Régression de l'ancien code : onStateChange(1) rendait le son immédiatement
  r = stepGuard(g, sample({ currentTime: 0.02 }), 1100);
  assert.equal(r.muted, true);
  assert.equal(r.justUnmuted, false);

  r = stepGuard(g, sample({ currentTime: 0.10 }), 1180);
  assert.equal(r.muted, true);

  // Après 160 ms de lecture réelle confirmée, le son est rendu
  r = stepGuard(g, sample({ currentTime: 0.18 }), 1260);
  assert.equal(r.muted, false);
  assert.equal(r.justUnmuted, true);
  assert.equal(r.verified, true);
  assert.equal(g.realDur, 212.04);
  assert.equal(r.action, null);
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

test("tolérance d'arrondi de durée entre l'API Data et le lecteur (±3 s)", () => {
  for (const d of [209.2, 211, 214.5]) {
    const g = createGuard(1000);
    const { r } = playClean(g, 1000, 4, 0.02, { duration: d });
    assert.equal(r.ad, false, `duration=${d} ne doit pas être prise pour une pub`);
    assert.equal(r.muted, false);
    assert.equal(g.realDur, d);
  }
});

test('pré-roll skippable : muette dès la 1re image, avancée en fin de pub, son rendu après confirmation', () => {
  const g = createGuard(1000);
  stepGuard(g, sample({ state: 3, duration: 0, currentTime: 0 }), 1050);

  let r = stepGuard(g, sample({ duration: 15, currentTime: 0.05 }), 1100);
  assert.equal(r.ad, true);
  assert.equal(r.justBlocked, true);
  assert.equal(r.muted, true);
  assert.equal(r.duration, 212, 'la durée affichée reste celle du titre, pas de la pub');
  assert.equal(r.displayTime, 0);

  r = stepGuard(g, sample({ duration: 15, currentTime: 0.37 }), 1420);
  assert.equal(r.action, null);

  r = stepGuard(g, sample({ duration: 15, currentTime: 0.45 }), 1500);
  assert.deepEqual(r.action, { type: 'seek-end', to: 14.9 });

  // Le seek ne doit être envoyé qu'une seule fois pour cette pub
  r = stepGuard(g, sample({ duration: 15, currentTime: 0.53 }), 1580);
  assert.equal(r.action, null);

  // Fin de pub -> buffering -> vrai titre : maintien de la sourdine pendant 320 ms de lecture réelle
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

test('pré-roll imposée (non skippable) : contournée par rechargement après 1,8 s', () => {
  const g = createGuard(1000);
  let r = stepGuard(g, sample({ duration: 30, currentTime: 0.05 }), 1100);
  assert.equal(r.justBlocked, true);

  // seek-end à +400 ms ignoré par YouTube
  r = stepGuard(g, sample({ duration: 30, currentTime: 0.45 }), 1500);
  assert.equal(r.action?.type, 'seek-end');

  // Toujours en pub à +1,8 s -> rechargement à 0
  r = stepGuard(g, sample({ duration: 30, currentTime: 1.85 }), 2900);
  assert.deepEqual(r.action, { type: 'reload', start: 0 });
  assert.equal(g.reloads, 1);
  assert.equal(g.bypassed, 1);
  assert.equal(r.muted, true);

  // Le rechargement démarre sans pub : son rendu uniquement après confirmation
  stepGuard(g, sample({ state: 3, duration: 0, currentTime: 0 }), 3100);
  const res = playClean(g, 3400, 5, 0.02);
  assert.equal(res.r.muted, false);
});

test('bloc de 2 pubs : aucune fuite sonore pendant le faux retour au titre entre les 2 pubs', () => {
  const g = createGuard(1000);
  stepGuard(g, sample({ duration: 15, currentTime: 0.05 }), 1100);
  stepGuard(g, sample({ duration: 15, currentTime: 14.9 }), 1500);

  // Pendant 160 ms, YouTube rapporte PLAYING avec la durée du vrai titre entre les 2 pubs
  let r = stepGuard(g, sample({ currentTime: 0 }), 1580);
  assert.equal(r.muted, true);
  r = stepGuard(g, sample({ currentTime: 0 }), 1660);
  assert.equal(r.muted, true);
  assert.equal(r.justUnmuted, false);

  // Deuxième pub (bumper 6 s)
  r = stepGuard(g, sample({ duration: 6, currentTime: 0.02 }), 1740);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);

  // Puis le vrai titre
  stepGuard(g, sample({ state: 3, duration: 212.04, currentTime: 0 }), 2400);
  const res = playClean(g, 2500, 5, 0.02);
  assert.equal(res.r.muted, false);
});

test('pub longue (> 2 min et plus longue que le titre) détectée et contournée sans seek-end dangereux', () => {
  const g = createGuard(1000);
  let r = stepGuard(g, sample({ expectedDur: 150, duration: 240, currentTime: 0.1 }), 1100);
  assert.equal(r.ad, true, "régression : l'ancien test d < exp - 3 && d <= 120 ratait cette pub");
  assert.equal(r.muted, true);

  r = stepGuard(g, sample({ expectedDur: 150, duration: 240, currentTime: 0.5 }), 1500);
  assert.equal(r.action, null, 'pas de seek-end au-delà de 120 s');

  r = stepGuard(g, sample({ expectedDur: 150, duration: 240, currentTime: 1.9 }), 2900);
  assert.deepEqual(r.action, { type: 'reload', start: 0 });
});

test('créatif publicitaire avec un autre video_id ou métadonnées vides détecté même si la durée coïncide', () => {
  const g1 = createGuard(1000);
  const r1 = stepGuard(g1, sample({ videoId: 'adCreative999' }), 1100);
  assert.equal(r1.ad, true);
  assert.equal(r1.muted, true);

  const g2 = createGuard(1000);
  const r2 = stepGuard(g2, sample({ emptyMeta: true }), 1100);
  assert.equal(r2.ad, true);
  assert.equal(r2.muted, true);
});

test('mid-roll : détectée dès la remise à zéro du compteur, progression figée, reprise après le point de coupure', () => {
  const g = createGuard(1000);
  playClean(g, 1000, 3);
  // Lecture confirmée jusqu'à 90 s
  const before = playClean(g, 2000, 3, 89.84);
  assert.equal(before.r.muted, false);
  assert.ok(Math.abs(g.lastGoodTime - 90) < 0.01);

  // La mid-roll commence : le compteur retombe à 0,02 AVANT que la durée bascule
  let r = stepGuard(g, sample({ currentTime: 0.02 }), before.now + 80);
  assert.equal(r.ad, true);
  assert.equal(r.justBlocked, true);
  assert.equal(r.muted, true);
  assert.ok(Math.abs(r.displayTime - 90) < 0.01, 'la position affichée reste figée là où la musique s’est arrêtée');

  // La durée bascule sur celle de la pub (20 s)
  r = stepGuard(g, sample({ duration: 20, currentTime: 0.10 }), before.now + 160);
  assert.equal(r.ad, true);
  r = stepGuard(g, sample({ duration: 20, currentTime: 0.42 }), before.now + 480);
  assert.equal(r.action?.type, 'seek-end');

  // Pub tenace -> rechargement 1,2 s après le point de coupure
  r = stepGuard(g, sample({ duration: 20, currentTime: 1.9 }), before.now + 1880);
  assert.equal(r.action?.type, 'reload');
  assert.ok(Math.abs(r.action.start - 91.2) < 0.01);

  // Pendant le buffering du rechargement, l'ancienne position ~0 n'est pas une fausse pub
  r = stepGuard(g, sample({ state: 3, currentTime: 0 }), before.now + 1960);
  assert.equal(r.ad, false);
  assert.equal(r.muted, true);

  // Si YouTube interpose quand même une pré-roll qui repart de 0 en PLAYING, elle reste bloquée
  r = stepGuard(g, sample({ currentTime: 0.2 }), before.now + 2040);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);

  // Sinon le vrai titre reprend à ~91,2 s et le son revient
  const res = playClean(g, before.now + 2200, 5, 91.2);
  assert.equal(res.r.ad, false);
  assert.equal(res.r.muted, false);
});

test('déplacement manuel vers l’avant ou retour à 0 : aucun faux positif pub', () => {
  const g = createGuard(1000);
  playClean(g, 1000, 4, 30);

  // Seek manuel vers 120 s : pendant la mise en tampon, currentTime vaut encore ~30 s
  guardSeek(g, 120, 2000);
  let now = 2000, r;
  for (let i = 0; i < 25; i++) { // 2 s de buffering lent
    now += 80;
    r = stepGuard(g, sample({ state: 3, currentTime: 30.2 }), now);
    assert.equal(r.ad, false);
    assert.equal(r.justBlocked, false);
    assert.equal(r.action, null);
  }
  ({ now, r } = playClean(g, now, 3, 120.05));
  assert.equal(r.ad, false);
  assert.equal(r.muted, false);

  // Retour au début (bouton précédent > 3 s)
  playClean(g, now, 4, 125);
  guardSeek(g, 0, now + 500);
  const back = playClean(g, now + 500, 3, 0.02);
  assert.equal(back.r.ad, false);
  assert.equal(back.r.muted, false);
});

test('protection anti-boucle : max 2 rechargements consécutifs, budget restauré après 30 s de musique', () => {
  const g = createGuard(1000);
  let now = 1100;
  stepGuard(g, sample({ duration: 30, currentTime: 0.1 }), now);

  // Rechargement #1 (seek-end à +400 ms ignoré, puis reload à +1,8 s)
  now += 400;
  let r = stepGuard(g, sample({ duration: 30, currentTime: 0.5 }), now);
  assert.equal(r.action?.type, 'seek-end');
  now += 1440;
  r = stepGuard(g, sample({ duration: 30, currentTime: 1.9 }), now);
  assert.equal(r.action?.type, 'reload');
  assert.equal(g.reloads, 1);

  // Nouvelle pré-roll au rechargement -> rechargement #2
  now += 320;
  stepGuard(g, sample({ duration: 30, currentTime: 0.1 }), now);
  now += 400;
  r = stepGuard(g, sample({ duration: 30, currentTime: 0.5 }), now);
  assert.equal(r.action?.type, 'seek-end');
  now += 1440;
  r = stepGuard(g, sample({ duration: 30, currentTime: 1.9 }), now);
  assert.equal(r.action?.type, 'reload');
  assert.equal(g.reloads, 2);

  // Troisième pré-roll : plus aucun rechargement, mais toujours muet
  now += 320;
  stepGuard(g, sample({ duration: 30, currentTime: 0.1 }), now);
  for (let i = 0; i < 60; i++) {
    now += 80;
    r = stepGuard(g, sample({ duration: 30, currentTime: 0.1 + i * 0.08 }), now);
    assert.notEqual(r.action?.type, 'reload', 'ne doit jamais boucler sur loadVideoById');
    assert.equal(r.muted, true);
  }
  assert.equal(g.reloads, 2);

  // La pub finit par passer : 31 s de vraie musique réinitialisent le budget
  now += 80;
  stepGuard(g, sample({ state: 3, currentTime: 0 }), now);
  ({ now } = playClean(g, now, 400, 0.02)); // 400 × 80 ms = 32 s
  assert.equal(g.muted, false);
  assert.equal(g.reloads, 0);
});

test('durée inconnue (ancien favori localStorage) : apprentissage de la durée réelle puis détection des pubs', () => {
  const g = createGuard(1000);
  const res = playClean(g, 1000, 3, 0.05, { expectedDur: 0, duration: 180.5 });
  assert.equal(res.r.muted, false);
  assert.equal(g.realDur, 180.5);

  const r = stepGuard(g, sample({ expectedDur: 0, duration: 15, currentTime: 0.1 }), res.now + 80);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);

  // Dès le chargement, une pub avec métadonnées vides est bloquée même sans durée connue
  const g2 = createGuard(1000);
  const r2 = stepGuard(g2, sample({ expectedDur: 0, duration: 0, emptyMeta: true }), 1100);
  assert.equal(r2.ad, true);
  assert.equal(r2.muted, true);
});

test('reprise de mid-roll proche de la fin bornée avant la fin du titre', () => {
  const g = createGuard(1000);
  g.verified = true;
  g.realDur = 212.04;
  g.lastGoodTime = 211.5;
  const pos = resumePosition(g, 212);
  assert.ok(pos <= 210.04, `reprise ${pos} bornée avant la fin`);
  assert.ok(pos >= 0);
});

test('stepGuard reste cohérent avec les paramètres par défaut exposés', () => {
  assert.equal(GUARD_CONFIG.maxReloads, 2);
  assert.ok(GUARD_CONFIG.postAdConfirmMs > GUARD_CONFIG.cleanConfirmMs);
  assert.ok(GUARD_CONFIG.reloadDelayMs > GUARD_CONFIG.seekDelayMs);
});
