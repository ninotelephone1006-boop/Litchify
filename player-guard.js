/* Moteur anti-pub du lecteur YouTube IFrame.
   Logique pure (sans DOM) : analyse les échantillons de l'état du lecteur et décide
   quand couper/rétablir le son, avancer à la fin d'une pub ou recharger la vidéo
   pour contourner une publicité imposée, sans jamais boucler à l'infini. */

export const GUARD_CONFIG = Object.freeze({
  durTolerance: 3,          // tolérance d'arrondi (s) entre l'API Data v3 et le lecteur
  cleanConfirmMs: 150,      // confirmation minimale avant de rendre le son sur un démarrage normal
  postAdConfirmMs: 320,     // lecture réelle continue exigée juste après une pub (évite les fuites entre 2 pubs)
  postAdWindowMs: 4000,     // fenêtre pendant laquelle postAdConfirmMs s'applique après une pub
  seekDelayMs: 400,         // délai avant de tenter d'envoyer la tête de lecture en fin de pub
  reloadDelayMs: 1800,      // délai avant de contourner une pub tenace par rechargement
  reloadCooldownMs: 1600,   // délai minimal entre deux rechargements anti-pub
  maxReloads: 2,            // rechargements anti-pub max consécutifs (protection anti-boucle)
  resetReloadsAfterMs: 30000, // budget de contournement restauré après 30 s de musique réelle
  midrollResumeOffset: 1.2, // reprise légèrement après le point de coupure pour ne pas relancer la mid-roll
});

export function createGuard(now = 0, startAt = 0) {
  const start = Math.max(0, Number(startAt) || 0);
  return {
    muted: true,            // toujours muet au chargement : aucune pré-roll audible
    verified: false,        // vrai une fois le vrai titre confirmé en lecture
    realDur: 0,             // durée exacte du titre confirmée par le lecteur
    lastGoodTime: start,    // dernière position confirmée sur le vrai titre
    startAt: start,         // position de départ/reprise demandée
    reachedStart: start <= 0,
    checkPreroll: start > 3, // vrai uniquement après un loadVideoById avec startSeconds > 3
    adActive: false,
    adSince: 0,
    adSeeked: false,
    lastAdAt: -Infinity,
    cleanSince: 0,
    cleanPlayMs: 0,
    reloads: 0,
    lastReloadAt: -Infinity,
    lastSampleAt: now > 0 ? now : 0,
    bypassed: 0,            // nombre de rechargements anti-pub effectués sur ce titre
  };
}

/* Prépare l'état après un déplacement manuel dans la barre de progression.
   Calculez `target` AVANT l'appel (lastGoodTime est mis à jour).
   Passer viaReload=true si le seek annule une pub via loadVideoById. */
export function guardSeek(g, target, now, viaReload = false) {
  const t = Math.max(0, Number(target) || 0);
  g.startAt = t;
  g.reachedStart = t <= 0;
  g.checkPreroll = viaReload && t > 3;
  g.lastGoodTime = t;
  g.adActive = false;
  g.adSince = 0;
  g.adSeeked = false;
  g.cleanSince = 0;
  if (g.muted || now - g.lastAdAt < GUARD_CONFIG.postAdWindowMs) g.lastAdAt = now;
  g.muted = true;
  return g;
}

/* Enregistre un rechargement anti-pub vers `start` (utilisé par stepGuard et par
   la récupération quand YouTube envoie ENDED à la fin d'une pub). */
export function markReload(g, start, now, cfg = GUARD_CONFIG) {
  const ref = g.realDur || 0;
  const s = Math.max(0, Number(start) || 0);
  const clamped = ref > 4 ? Math.min(s, ref - 2) : s;
  g.reloads++;
  g.lastReloadAt = now;
  g.lastAdAt = now;
  g.adActive = false;
  g.adSince = 0;
  g.adSeeked = false;
  g.cleanSince = 0;
  g.startAt = clamped;
  g.reachedStart = clamped <= 0;
  g.checkPreroll = clamped > 3;
  g.muted = true;
  g.bypassed++;
  return clamped;
}

/* Position de reprise sûre après une pub : juste après le point de coupure pour
   une mid-roll, ou au début demandé pour une pré-roll. */
export function resumePosition(g, expectedDur = 0, cfg = GUARD_CONFIG) {
  const ref = g.realDur || expectedDur || 0;
  const base = g.verified ? Math.max(g.lastGoodTime, g.startAt) : g.startAt;
  const raw = base > 0 ? base + cfg.midrollResumeOffset : 0;
  return ref > 4 ? Math.max(0, Math.min(raw, ref - 2)) : Math.max(0, raw);
}

/*
 * @param g état retourné par createGuard()
 * @param s {state, duration, currentTime, videoId, expectedId, expectedDur, emptyMeta}
 * @param now horodatage monotone en ms (performance.now())
 */
export function stepGuard(g, s, now, cfg = GUARD_CONFIG) {
  const dt = g.lastSampleAt ? Math.min(2000, Math.max(0, now - g.lastSampleAt)) : 0;
  g.lastSampleAt = now;

  const st = s.state;
  const playing = st === 1;
  const active = st === 1 || st === 3; // lecture ou mise en mémoire tampon
  const d = Number(s.duration) || 0;
  const c = Number(s.currentTime) || 0;
  const expDur = Number(s.expectedDur) || 0;
  const ref = g.realDur || expDur;

  const wrongVideo = !!(s.videoId && s.expectedId && s.videoId !== s.expectedId);
  const emptyMeta = !!s.emptyMeta && active;
  const durMismatch = active && ref > 0 && d > 0 && Math.abs(d - ref) > cfg.durTolerance;
  // En pleine lecture vérifiée, un compteur qui retombe subitement à ~0 trahit une mid-roll
  // avant même que getDuration() ait basculé sur la durée de la pub.
  const timeReset = g.verified && playing && g.lastGoodTime > 5 && c < 0.5 && (!ref || g.lastGoodTime < ref - 5);
  // Après un rechargement de reprise au-delà de 0 (contournement de mid-roll), une
  // lecture effective qui repart près de 0 est une pré-roll interposée par YouTube.
  const prerollOnResume = playing && g.checkPreroll && !g.reachedStart && g.startAt > 3 && d > 0 && c < g.startAt - 2.5;

  const hardAd = wrongVideo || emptyMeta || durMismatch || timeReset;
  const ad = active && (hardAd || prerollOnResume);
  const wasMuted = g.muted;
  const justBlocked = ad && !g.adActive;
  let action = null;

  if (ad) {
    if (!g.adActive) {
      g.adActive = true;
      g.adSince = now;
      g.adSeeked = false;
    }
    g.lastAdAt = now;
    g.cleanSince = 0;
    g.cleanPlayMs = 0;
    g.muted = true;

    const adAge = now - g.adSince;
    // 1) Tentative de saut immédiat en fin de pub (uniquement sur preuve certaine de pub,
    //    et jamais au-delà de la durée réelle du titre par sécurité).
    if (hardAd && !g.adSeeked && ref > 0 && d > 0.5 && d <= 120 && d < ref - cfg.durTolerance && adAge >= cfg.seekDelayMs) {
      g.adSeeked = true;
      action = { type: 'seek-end', to: Math.max(0, d - 0.1) };
    }
    // 2) Si la pub est imposée (non skippable), rechargement : YouTube ne re-sert
    //    généralement pas de pré-roll immédiatement après, et une mid-roll est dépassée.
    if (!action && adAge >= cfg.reloadDelayMs && g.reloads < cfg.maxReloads && now - g.lastReloadAt >= cfg.reloadCooldownMs) {
      const start = markReload(g, resumePosition(g, expDur, cfg), now, cfg);
      action = { type: 'reload', start };
    }
  } else {
    if (g.adActive) {
      g.adActive = false;
      g.adSeeked = false;
    }
    g.adSince = 0;

    const nearStart = g.startAt <= 3 || c >= g.startAt - 2.5;
    const metaOk = !s.videoId || !s.expectedId || s.videoId === s.expectedId;
    const durOk = !ref || !d || Math.abs(d - ref) <= cfg.durTolerance;

    if (playing && nearStart && metaOk && durOk) {
      g.reachedStart = true;
      g.checkPreroll = false;
      if (!g.cleanSince) g.cleanSince = now;
      const needMs = now - g.lastAdAt < cfg.postAdWindowMs ? cfg.postAdConfirmMs : cfg.cleanConfirmMs;
      if (now - g.cleanSince >= needMs && now - g.lastAdAt >= cfg.postAdConfirmMs) {
        g.verified = true;
        if (d > 0) g.realDur = d;
        g.lastGoodTime = c;
        g.muted = false;
        g.cleanPlayMs += dt;
        if (g.cleanPlayMs >= cfg.resetReloadsAfterMs) {
          g.reloads = 0;
          g.cleanPlayMs = 0;
        }
      }
    } else {
      g.cleanSince = 0;
      // Tant que le vrai titre n'a jamais été confirmé, le son n'est jamais rendu.
      if (!g.verified) g.muted = true;
    }
  }

  return {
    ad,
    muted: g.muted,
    verified: g.verified,
    justBlocked,
    justUnmuted: wasMuted && !g.muted,
    justBypassed: action?.type === 'reload',
    action,
    displayTime: g.muted ? (g.verified ? g.lastGoodTime : g.startAt) : c,
    duration: g.realDur || expDur || (!ad ? d : 0),
  };
}
