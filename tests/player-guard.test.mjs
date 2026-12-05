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
  markReload,
  noteEnded,
  forceAd,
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

/* Fait avancer le garde sur le vrai titre toutes les 80 ms (horloge qui progresse). */
function playClean(g, fromMs, steps, fromSec = 0.05, over = {}) {
  let now = fromMs, r;
  for (let i = 0; i < steps; i++) {
    now += 80;
    r = stepGuard(g, sample({ currentTime: fromSec + i * 0.08, ...over }), now);
  }
  return { now, r };
}

test('démarrage muet par défaut : le son n’est rendu qu’une fois l’horloge du morceau confirmée', () => {
  const g = createGuard(1000);
  assert.equal(g.muted, true);

  // Buffering initial : jamais de son, jamais d'action.
  let r = stepGuard(g, sample({ state: 3, duration: 0, currentTime: 0, videoId: '' }), 1040);
  assert.equal(r.muted, true);
  assert.equal(r.ad, false);

  // PLAYING mais horloge figée à 0 -> toujours muet (c'est le comportement d'une pré-roll).
  for (let t = 1100; t <= 1700; t += 80) {
    r = stepGuard(g, sample({ currentTime: 0 }), t);
    assert.equal(r.muted, true, 'horloge figée = pas de son');
    assert.equal(r.action, null);
  }

  // La musique démarre vraiment : le son revient après une courte confirmation.
  r = stepGuard(g, sample({ currentTime: 0.05 }), 1780);
  assert.equal(r.muted, true);
  r = stepGuard(g, sample({ currentTime: 0.70 }), 1860);
  assert.equal(r.muted, true);
  let t = 1940, sawUnmute = false;
  for (const c of [0.05, 0.70, 1.40, 2.10, 2.80, 3.50]) {
    t += 80;
    r = stepGuard(g, sample({ currentTime: c }), t);
    if (r.justUnmuted) sawUnmute = true;
  }
  assert.equal(r.verified, true);
  assert.equal(r.muted, false);
  assert.equal(sawUnmute, true, 'le son doit être rendu dès la confirmation');
  assert.equal(g.realDur, 212.04);
});

test('démarrage rapide : le son revient en moins d’une seconde de lecture confirmée', () => {
  // Régression du temps de mise en route : horloge qui avance + confirmation
  // continue doivent suffire très vite (la pré-roll, elle, reste bloquée par
  // son horloge figée, quel que soit ce délai).
  const g = createGuard(1000);
  let now = 1000, r;
  for (let i = 0; i < 12; i++) {
    now += 80;
    r = stepGuard(g, sample({ currentTime: 0.05 + i * 0.08 }), now);
    if (r.justUnmuted) break;
  }
  assert.equal(r.verified, true, 'la confirmation doit être rapide');
  assert.equal(r.muted, false);
  // ~0,3 s d'horloge + 150 ms de confirmation, échantillonnage de 80 ms :
  // le son doit revenir avant 900 ms de lecture (aujourd'hui ~500 ms).
  assert.ok(now - 1000 <= 900, `son rendu après ${now - 1000} ms`);
  // Une horloge figée (pré-roll invisible) reste bloquée malgré cette rapidité.
  const g2 = createGuard(5000);
  for (let t = 5080; t <= 9000; t += 80) {
    const rr = stepGuard(g2, sample({ currentTime: 0 }), t);
    assert.equal(rr.muted, true);
  }
  assert.equal(g2.verified, false);
});

test('régression : métadonnées vides et buffering ne bloquent jamais la musique', () => {
  const g = createGuard(1000);
  for (let t = 1080; t <= 3000; t += 80) {
    const r = stepGuard(g, sample({ state: 3, duration: 15, videoId: '', currentTime: 0 }), t);
    assert.equal(r.ad, false, 'BUFFERING seul ne doit jamais déclencher une fausse pub');
    assert.equal(r.action, null);
  }
  const { r } = playClean(g, 3000, 14, 0.02, { videoId: '' });
  assert.equal(r.ad, false);
  assert.equal(r.muted, false);
  assert.equal(r.verified, true);
});

test('régression : transition entre deux titres ignore l’état résiduel postMessage de l’ancien titre', () => {
  const g = createGuard(2000, 0, { prevVideoId: 'oldTrack' });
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

  const { r } = playClean(g, 2400, 14, 0.02, { duration: 240, expectedDur: 240 });
  assert.equal(g.sawTransition, true);
  assert.equal(r.ad, false);
  assert.equal(r.muted, false);
});

test('une vraie pub signalée (isAd) est détectée immédiatement et le son reste coupé', () => {
  const g = createGuard(2000, 0, { prevVideoId: 'oldTrack' });
  const r = stepGuard(g, sample({ isAd: true, duration: 212, currentTime: 0.05 }), 2080);
  assert.equal(g.sawTransition, true);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);
});

test('mode audio direct (iOS/Safari) : démarre avec son, mais coupe toute pub signalée', () => {
  // Sur iOS, le lecteur démarre non muet (unMute dans le geste utilisateur).
  const g = createGuard(1000, 0, { startMuted: false });
  let { r } = playClean(g, 1000, 12, 0.05);
  assert.equal(r.muted, false);
  assert.equal(r.verified, true);

  // Une pub explicite coupe le son même en mode direct.
  const g2 = createGuard(2000, 0, { startMuted: false });
  r = stepGuard(g2, sample({ isAd: true, duration: 15, currentTime: 0.02 }), 2080);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);
});

test('pause et mise en tampon réseau normale ne coupent pas le son', () => {
  const g = createGuard(1000);
  let { now } = playClean(g, 1000, 15);
  assert.equal(g.muted, false);

  let r = stepGuard(g, sample({ state: 2, currentTime: 5 }), now += 80);
  assert.equal(r.muted, false);
  r = stepGuard(g, sample({ state: 3, currentTime: 5 }), now += 500);
  assert.equal(r.muted, false);
  assert.equal(r.ad, false);
  r = stepGuard(g, sample({ state: 1, currentTime: 5.1 }), now += 800);
  assert.equal(r.muted, false);
  assert.equal(r.action, null);
});

test('tolérance de durée : écarts légers acceptés, pubs courtes bloquées', () => {
  assert.equal(durTolerance(60), 8);
  assert.ok(durTolerance(212) > 16 && durTolerance(212) < 18);
  assert.equal(durTolerance(3600), 30);

  for (const d of [200, 207, 211, 217, 225]) {
    const g = createGuard(1000);
    const { r } = playClean(g, 1000, 14, 0.02, { duration: d });
    assert.equal(r.ad, false, `duration=${d} ne doit pas être prise pour une pub`);
    assert.equal(r.muted, false);
    assert.equal(g.realDur, d);
  }
});

test('« pub invisible » : l’API annonce la durée et l’id du morceau, seule l’horloge reste figée', () => {
  // C'est exactement le cas qui faisait « rien » : un pré-roll dure 30 s mais
  // getDuration()/getVideoData() renvoient déjà le morceau.
  const g = createGuard(1000);
  let r;
  for (let t = 1100; t <= 12000; t += 80) {
    r = stepGuard(g, sample({ currentTime: 0 }), t); // horloge figée, durée du morceau
    assert.equal(r.muted, true);
    assert.equal(r.verified, false);
    assert.equal(r.justUnmuted, false);
  }
  assert.equal(g.realDur, 0, 'une pub invisible ne doit pas « apprendre » une fausse durée');

  // La musique démarre enfin : seulement là, le son revient.
  r = stepGuard(g, sample({ currentTime: 0.08 }), 12080);
  assert.equal(r.muted, true);
  let t = 12080;
  for (const c of [0.95, 1.70, 2.45, 3.20, 3.95, 4.70, 5.50, 6.30, 7.10]) {
    t += 80;
    r = stepGuard(g, sample({ currentTime: c }), t);
  }
  assert.equal(r.verified, true);
  assert.equal(r.muted, false);
});

test('flux en direct (live) : la durée qui grandit ne déclenche jamais de fausse pub', () => {
  const g = createGuard(1000, 0, { isLive: true });
  let { now, r } = playClean(g, 1000, 15, 1200, { expectedDur: 0, duration: 1200, isLive: true });
  assert.equal(r.muted, false);
  assert.equal(r.ad, false);

  r = stepGuard(g, sample({ expectedDur: 0, duration: 1320, currentTime: 1320, isLive: true }), now + 1200);
  assert.equal(r.ad, false);
  assert.equal(r.muted, false);
});

test('getDuration() temporairement à 0 au démarrage : attend puis libère le son', () => {
  const g = createGuard(1000);
  let now = 1080, r;
  stepGuard(g, sample({ duration: 0, currentTime: 0 }), now);
  for (let i = 0; i < 6; i++) {
    now += 80;
    r = stepGuard(g, sample({ duration: 0, currentTime: 0.05 + i * 0.08 }), now);
  }
  // La durée reste 0, mais l'horloge progresse : le son doit revenir.
  for (const c of [0.53, 0.75, 1.0, 1.3, 1.6, 1.9]) {
    now += 80;
    r = stepGuard(g, sample({ duration: 0, currentTime: c }), now);
  }
  assert.equal(r.muted, false);
});

test('pré-roll de 15 s (durée courte) : muette, avancée en fin de pub, son rendu après confirmation', () => {
  const g = createGuard(1000);
  let r = stepGuard(g, sample({ duration: 15, currentTime: 0.05 }), 1100);
  assert.equal(r.ad, true);
  assert.equal(r.justBlocked, true);
  assert.equal(r.muted, true);

  r = stepGuard(g, sample({ duration: 15, currentTime: 0.40 }), 1420);
  assert.equal(r.action, null);

  r = stepGuard(g, sample({ duration: 15, currentTime: 0.48 }), 1500);
  assert.deepEqual(r.action, { type: 'seek-end', to: 14.85 });

  r = stepGuard(g, sample({ state: 3, duration: 212.04, currentTime: 0 }), 1660);
  assert.equal(r.muted, true);
  const res = playClean(g, 1700, 16, 0.02);
  assert.equal(res.r.muted, false);
  assert.equal(res.r.verified, true, 'le son est rendu dès la confirmation');
  assert.ok(g.realDur > 0);
});

test('signaux internes : getAdState() et verrou de seek détectent les pubs invisibles', () => {
  // getAdState()===1 : le player avoue la pub.
  const g1 = createGuard(1000);
  let r = stepGuard(g1, sample({ adState: 1, currentTime: 0.4 }), 1100);
  assert.equal(r.ad, true);
  assert.equal(g1.adKind, 'adState');
  assert.equal(r.muted, true);

  // allowSeeking === false pendant plusieurs échantillons : verrou de pub.
  const g2 = createGuard(1000);
  stepGuard(g2, sample({ seekLocked: true, currentTime: 0.2 }), 1080);
  let locked = false;
  for (let t = 1160; t <= 2400; t += 80) {
    r = stepGuard(g2, sample({ seekLocked: false, currentTime: 0.3 + (t - 1160) / 1000 }), t);
    if (r.ad) locked = true;
  }
  assert.equal(locked, true, 'allowSeeking=false doit être pris pour une pub');
  assert.equal(g2.adKind, 'seekLock');

  // allowSeeking revient à true : la musique est confirmée et le son revient.
  let t = 2400;
  for (let i = 0; i < 16; i++) {
    t += 80;
    r = stepGuard(g2, sample({ seekLocked: true, currentTime: 1.2 + i * 0.1 }), t);
  }
  assert.equal(r.muted, false);
});

test('un verrou de seek bref (1 échantillon) ne coupe pas le son', () => {
  const g = createGuard(1000);
  let r = stepGuard(g, sample({ seekLocked: true, currentTime: 50 }), 1080);
  assert.equal(r.ad, false);
  r = stepGuard(g, sample({ seekLocked: false, currentTime: 50.1 }), 1160);
  assert.equal(r.ad, false, 'un verrou bref (seek, buffering) ne doit pas être pris pour une pub');
});

test('rouages de pub actifs dans l’iframe (silent=true) : coupure immédiate du son', () => {
  const g = createGuard(1000);
  let { now, r } = playClean(g, 1000, 15);
  assert.equal(r.muted, false);

  // L'iframe signale une pub par son activité alors que l'API ne dit rien.
  for (let i = 0; i < 10; i++) {
    now += 80;
    r = stepGuard(g, sample({ currentTime: 90 + i * 0.08, silent: true }), now);
    assert.equal(r.muted, true, 'le son doit être coupé dès le signal');
  }

  // Les rouages disparaissent : la musique reprend après confirmation.
  for (let i = 0; i < 16; i++) {
    now += 80;
    r = stepGuard(g, sample({ currentTime: 90.8 + i * 0.08, silent: false }), now);
  }
  assert.equal(r.muted, false);
});

test('bumper de 6 s : muet sans rechargement inutile', () => {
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

test('pré-roll imposée (> 8 s) : rechargements bornés, jamais de boucle', () => {
  const g = createGuard(1000);
  let now = 1100, r;
  stepGuard(g, sample({ duration: 30, currentTime: 0.1 }), now);
  now += 500;
  r = stepGuard(g, sample({ duration: 30, currentTime: 0.6 }), now);
  assert.equal(r.action?.type, 'seek-end');
  now += 1400;
  r = stepGuard(g, sample({ duration: 30, currentTime: 2.0 }), now);
  assert.equal(r.action?.type, 'reload');

  // La pub revient après le rechargement : reste muet, ne boucle pas indéfiniment.
  for (let i = 0; i < 80; i++) {
    now += 80;
    r = stepGuard(g, sample({ duration: 30, currentTime: 0.1 + i * 0.08 }), now);
    assert.equal(r.muted, true);
  }
  assert.ok(g.reloads <= GUARD_CONFIG.maxReloads);
});

test('deux pubs d’affilée : aucune fuite de son entre les deux', () => {
  const g = createGuard(1000);
  stepGuard(g, sample({ duration: 15, currentTime: 0.05 }), 1100);
  stepGuard(g, sample({ duration: 15, currentTime: 14.9 }), 1500);

  let r = stepGuard(g, sample({ duration: 212.04, currentTime: 0 }), 1580);
  assert.equal(r.muted, true);
  r = stepGuard(g, sample({ duration: 212.04, currentTime: 0 }), 1660);
  assert.equal(r.muted, true);
  assert.equal(r.justUnmuted, false);

  r = stepGuard(g, sample({ duration: 6, currentTime: 0.02 }), 1740);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);

  const res = playClean(g, 2400, 20, 0.02);
  assert.equal(res.r.muted, false);
});

test('pub longue signalée (isAd) : jamais de seek-end, rechargement de contournement', () => {
  const g = createGuard(1000);
  let r = stepGuard(g, sample({ isAd: true, expectedDur: 150, duration: 240, currentTime: 0.1 }), 1100);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);

  r = stepGuard(g, sample({ isAd: true, expectedDur: 150, duration: 240, currentTime: 0.5 }), 1500);
  assert.equal(r.action, null, 'durée > 2 min : pas d’avance, la durée n’est pas fiable');

  r = stepGuard(g, sample({ isAd: true, expectedDur: 150, duration: 240, currentTime: 2.0 }), 2900);
  assert.equal(r.action?.type, 'reload');
});

test('mid-roll : détectée à la remise à zéro, progression figée sur le morceau, reprise +1,5 s', () => {
  const g = createGuard(1000);
  let { now } = playClean(g, 1000, 15);
  const before = playClean(g, now, 4, 89.84);
  assert.equal(before.r.muted, false);

  let r = stepGuard(g, sample({ currentTime: 0.02 }), before.now + 80);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);
  assert.ok(Math.abs(r.displayTime - 90) < 1, 'la barre reste sur le morceau, pas sur la pub');

  r = stepGuard(g, sample({ duration: 20, currentTime: 0.10 }), before.now + 160);
  assert.equal(r.ad, true);

  const res = playClean(g, before.now + 2200, 16, 88.0);
  assert.equal(res.r.ad, false);
  assert.equal(res.r.muted, false);
});

test('fin de morceau puis lecture : la pub post-roll ne saute jamais le titre', () => {
  const g = createGuard(1000);
  let { now } = playClean(g, 1000, 15);
  noteEnded(g, (now += 80), 212.04);

  // Le player affiche PLAYING et joue une pub courtes à 0,5 s (id/durée du morceau).
  const r = stepGuard(g, sample({ duration: 212.04, currentTime: 0.5 }), (now += 200));
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);
  assert.equal(g.forcedAd, true);
});

test('déplacement manuel normal garde le son actif (pas de mute/unMute inutile sur Safari)', () => {
  const g = createGuard(1000);
  let { now } = playClean(g, 1000, 15, 30);
  assert.equal(g.muted, false);

  guardSeek(g, 120, 2000, false);
  assert.equal(g.muted, false, 'un seek normal ne doit pas couper le son');

  let r;
  for (let i = 0; i < 15; i++) {
    now += 80;
    r = stepGuard(g, sample({ state: 3, currentTime: 30.2 }), now);
    assert.equal(r.ad, false);
    assert.equal(r.muted, false);
    assert.equal(r.action, null);
  }
  ({ now, r } = playClean(g, now, 14, 117.5));
  assert.equal(r.ad, false);
  assert.equal(r.muted, false);

  guardSeek(g, 0, now + 500, false);
  const back = playClean(g, now + 500, 14, 0.02);
  assert.equal(back.r.ad, false);
  assert.equal(back.r.muted, false);
});

test('durée inconnue (ancien favori) : apprentissage de la durée réelle puis détection des pubs', () => {
  const g = createGuard(1000);
  const res = playClean(g, 1000, 15, 0.05, { expectedDur: 0, duration: 180.5 });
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

test('arrêt de lecture : le son n’est pas rendu pendant une pause', () => {
  const g = createGuard(1000);
  let now = 1100, r;
  for (let i = 0; i < 5; i++) {
    now += 80;
    r = stepGuard(g, sample({ state: 2, currentTime: 0.5 }), now);
    assert.equal(r.muted, true);
  }
});

test('aucune notification / badge de pub dans l’UI', () => {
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
  assert.match(js, /noteEnded/);
});

/* --- Arrière-plan : l'OS bride setInterval, il ne faut pas confondre avec une pub --- */
const BG_CONFIG = { ...GUARD_CONFIG, freezeAdMs: 1e9, seekLockMs: 1e9, seekLockGraceMs: 1e9, startMissedMs: 1e9 };

test('onglet caché : une horloge figée par le throttling n’est pas prise pour une pub', () => {
  const g = createGuard(1000);
  let now = 1000, r;
  // Le titre démarre normalement, puis l'onglet passe en arrière-plan : plus
  // qu'un échantillon par seconde et l'horloge n'avance plus.
  for (let i = 0; i < 30; i++) {
    now += 80;
    r = stepGuard(g, sample({ currentTime: 0.05 + i * 0.08 }), now);
  }
  assert.equal(r.muted, false);
  for (let i = 0; i < 20; i++) {
    now += 2000;
    r = stepGuard(g, sample({ currentTime: 2.45 }), now, BG_CONFIG);
  }
  assert.equal(r.ad, false);
  assert.equal(r.muted, false);
  assert.equal(g.adCount, 0);
});

test('onglet caché : un pré-roll bloqué ne déclenche pas de rechargement', () => {
  const g = createGuard(1000);
  let now = 1000, r;
  for (let i = 0; i < 10; i++) {
    now += 80;
    r = stepGuard(g, sample({ currentTime: 0.05 + i * 0.08 }), now);
  }
  g.startAt = 90;
  g.checkPreroll = true;
  g.reachedStart = false;
  now += 6000;
  r = stepGuard(g, sample({ currentTime: 1.2 }), now, BG_CONFIG);
  assert.equal(r.ad, false);
  assert.equal(r.action, null);
});

test('onglet visible : une vraie pub reste détectée malgré la config allégée', () => {
  const g = createGuard(1000);
  const r = stepGuard(g, sample({ isAd: true, currentTime: 1 }), 3000, BG_CONFIG);
  assert.equal(r.ad, true);
  assert.equal(r.muted, true);
});

test('anti-pub : démarrage toujours muet, aucun chemin ne rend le son avant vérification', () => {
  const js = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  // Plus aucun mode « démarrage non muet » (ancien directAudio sur iOS).
  assert.doesNotMatch(js, /guard\.startMuted\s*=\s*false/);
  assert.doesNotMatch(js, /startMuted:\s*!directAudio/);
  assert.match(js, /startMuted:\s*true/);
  // Le player est créé muet au niveau iframe et le son est coupé au plus tôt.
  assert.match(js, /mute:1/);
  assert.match(js, /P\.mute\(\);P\.setVolume\(0\)/);
  // Accélération des pubs pour les brûler plus vite.
  assert.match(js, /setPlaybackRate\(wantRate\)/);
});

test('arrière-plan : wake lock et reprise au retour au premier plan', () => {
  const js = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(js, /navigator\.wakeLock\.request\('screen'\)/);
  assert.match(js, /addEventListener\('visibilitychange'/);
  assert.match(js, /resumeAfterHide\(\)/);
  // Le garde ne s'applique plus avec freezeAdMs/seuil courts quand la page est cachée.
  assert.match(js, /document\.hidden\?BG_CONFIG:GUARD_CONFIG/);
});
