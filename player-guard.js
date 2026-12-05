/* Moteur silencieux de filtrage anti-pub pour YouTube IFrame Player API.
   Logique pure (sans DOM) : détecte uniquement les signaux fiables de publicité
   en cours de lecture (aucun faux positif sur le buffering, la transition entre
   deux titres ou les métadonnées non renseignées de getVideoData), coupe le son
   sans aucune notification visuelle, puis rétablit le volume dès que le vrai
   titre est confirmé. */

export const GUARD_CONFIG = Object.freeze({
  durToleranceMin: 8,          // tolérance minimale (s) entre l'API Data v3 et le lecteur
  durToleranceRatio: 0.08,     // tolérance proportionnelle (8 %) pour les écarts d'encodage/arrondi
  durToleranceMax: 30,         // plafond (s) de tolérance de durée
  handoffGraceMs: 1500,        // délai de grâce après changement de titre (postMessage asynchrone)
  zeroDurFallbackMs: 1200,     // délai max d'attente si getDuration() reste à 0 en lecture
  seekMarginSec: 5,            // marge de recul keyframe lors d'un seek ou d'une reprise
  cleanConfirmMs: 150,         // confirmation minimale avant de rendre le son au démarrage muet
  postAdConfirmMs: 320,        // lecture continue exigée après une pub (évite les fuites entre 2 pubs)
  postAdWindowMs: 4000,        // fenêtre pendant laquelle postAdConfirmMs s'applique après une pub
  seekDelayMs: 400,            // délai avant de tenter d'avancer en fin de pub
  minReloadAdDur: 8,           // ne pas recharger un bumper court (<= 8 s), il finit plus vite en silence
  reloadDelayMs: 1800,         // délai avant un contournement silencieux par rechargement
  reloadCooldownMs: 2000,      // délai minimal entre deux rechargements anti-pub
  maxReloads: 1,               // 1 rechargement consécutif max (évite boucles et chaînes de pré-rolls)
  resetReloadsAfterMs: 30000,  // budget restauré après 30 s de musique réelle
  midrollResumeOffset: 1.5,    // reprise légèrement après le point de coupure sur mid-roll
});

export function durTolerance(ref, cfg = GUARD_CONFIG) {
  if (!ref || ref <= 0) return cfg.durToleranceMin;
  return Math.min(cfg.durToleranceMax, Math.max(cfg.durToleranceMin, ref * cfg.durToleranceRatio));
}

export function createGuard(now = 0, startAt = 0, opts = {}) {
  const start = Math.max(0, Number(startAt) || 0);
  const startMuted = opts.startMuted !== false;
  const prevVideoId = opts.prevVideoId || '';
  return {
    muted: startMuted,
    startMuted,
    verified: false,
    realDur: 0,
    lastGoodTime: start,
    startAt: start,
    reachedStart: start <= 0,
    checkPreroll: start > 8,
    prevVideoId,
    loadedAt: now > 0 ? now : 0,
    sawTransition: !prevVideoId,
    isLive: !!opts.isLive,
    zeroDurSince: 0,
    adActive: false,
    adSince: 0,
    adSeeked: false,
    lastAdAt: -Infinity,
    cleanSince: 0,
    cleanPlayMs: 0,
    reloads: 0,
    lastReloadAt: -Infinity,
    lastSampleAt: now > 0 ? now : 0,
    bypassed: 0,
  };
}

/* Prépare l'état après un déplacement manuel dans la barre de progression.
   - viaReload=false : seek normal sur un titre vérifié (laisse le son actif pour
     ne pas provoquer de pause Safari/WebKit lors d'un unMute asynchrone).
   - viaReload=true : annule une pub en rechargeant directement à `target`. */
export function guardSeek(g, target, now, viaReload = false) {
  const t = Math.max(0, Number(target) || 0);
  g.startAt = t;
  g.reachedStart = t <= 0;
  g.checkPreroll = viaReload && t > 8;
  g.lastGoodTime = t;
  g.adActive = false;
  g.adSince = 0;
  g.adSeeked = false;
  g.cleanSince = 0;
  g.zeroDurSince = 0;
  if (viaReload) {
    if (g.muted || now - g.lastAdAt < GUARD_CONFIG.postAdWindowMs) g.lastAdAt = now;
    g.muted = g.startMuted;
  }
  return g;
}

/* Enregistre un rechargement anti-pub vers `start`. */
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
  g.zeroDurSince = 0;
  g.startAt = clamped;
  g.reachedStart = clamped <= 0;
  g.checkPreroll = clamped > 8;
  g.muted = true;
  g.bypassed++;
  return clamped;
}

/* Position de reprise sûre après une pub : légèrement après le point de coupure
   pour une mid-roll, ou au début demandé pour une pré-roll. */
export function resumePosition(g, expectedDur = 0, cfg = GUARD_CONFIG) {
  const ref = g.realDur || expectedDur || 0;
  const base = g.verified ? Math.max(g.lastGoodTime, g.startAt) : g.startAt;
  const raw = base > 0 ? base + cfg.midrollResumeOffset : 0;
  return ref > 4 ? Math.max(0, Math.min(raw, ref - 2)) : Math.max(0, raw);
}

/*
 * @param g état retourné par createGuard()
 * @param s {state, duration, currentTime, videoId, expectedId, expectedDur, isAd, isLive}
 * @param now horodatage monotone en ms (performance.now())
 */
export function stepGuard(g, s, now, cfg = GUARD_CONFIG) {
  const dt = g.lastSampleAt ? Math.min(2000, Math.max(0, now - g.lastSampleAt)) : 0;
  g.lastSampleAt = now;

  const st = s.state;
  const playing = st === 1;
  const buffering = st === 3;
  const d = Number(s.duration) || 0;
  const c = Number(s.currentTime) || 0;
  const expDur = Number(s.expectedDur) || 0;
  const isLive = g.isLive || !!s.isLive;

  // Ignorer l'état résiduel du titre précédent tant que loadVideoById() (postMessage
  // asynchrone) n'a pas encore pris effet dans l'iframe YouTube.
  if (!g.sawTransition) {
    const leftPrev =
      (s.videoId && s.videoId !== g.prevVideoId) ||
      (!s.videoId && (st === -1 || st === 3 || st === 5 || now - g.loadedAt >= 500)) ||
      now - g.loadedAt >= cfg.handoffGraceMs;
    if (leftPrev) {
      g.sawTransition = true;
    } else {
      return {
        ad: false,
        muted: g.muted,
        verified: false,
        justBlocked: false,
        justUnmuted: false,
        justBypassed: false,
        action: null,
        displayTime: g.startAt,
        duration: isLive ? d : expDur,
      };
    }
  }

  const ref = isLive ? 0 : g.realDur || expDur;
  const tol = durTolerance(ref, cfg);

  // Signaux fiables uniquement (pas d'emptyMeta : getVideoData() renvoie souvent title/author vides
  // sur de vrais titres ; buffering ignoré sauf indicateur isAd explicite).
  const explicitAd = !!s.isAd && (playing || buffering);
  const wrongVideo = playing && !!(s.videoId && s.expectedId && s.videoId !== s.expectedId);
  const durMismatch = playing && !isLive && ref > 0 && d > 0 && Math.abs(d - ref) > tol;
  const timeReset =
    g.verified &&
    !isLive &&
    playing &&
    g.lastGoodTime > 8 &&
    c < 0.8 &&
    (!ref || g.lastGoodTime < ref - 8);
  const prerollOnResume =
    playing && !isLive && g.checkPreroll && !g.reachedStart && g.startAt > 8 && d > 0 && c < 3;

  const hardAd = explicitAd || wrongVideo || durMismatch || timeReset;
  const ad = hardAd || prerollOnResume;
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
    g.zeroDurSince = 0;
    g.muted = true;

    const adAge = now - g.adSince;
    // 1) Tentative silencieuse d'avance rapide en fin de pub (uniquement si durée courte confirmée).
    if (
      hardAd &&
      !g.adSeeked &&
      ref > 0 &&
      d > 0.5 &&
      d <= 120 &&
      d < ref - tol &&
      adAge >= cfg.seekDelayMs
    ) {
      g.adSeeked = true;
      action = { type: 'seek-end', to: Math.max(0, d - 0.1) };
    }
    // 2) Une seule tentative de rechargement silencieux sur pub tenace (> 8 s).
    const worthReload = !d || d > cfg.minReloadAdDur;
    if (
      !action &&
      worthReload &&
      adAge >= cfg.reloadDelayMs &&
      g.reloads < cfg.maxReloads &&
      now - g.lastReloadAt >= cfg.reloadCooldownMs
    ) {
      const start = markReload(g, resumePosition(g, expDur, cfg), now, cfg);
      action = { type: 'reload', start };
    }
  } else {
    if (g.adActive) {
      g.adActive = false;
      g.adSeeked = false;
    }
    g.adSince = 0;

    if (playing) {
      if (d === 0 && ref > 0) {
        if (!g.zeroDurSince) g.zeroDurSince = now;
      } else {
        g.zeroDurSince = 0;
      }
      const durReady = d > 0 || !ref || now - g.zeroDurSince >= cfg.zeroDurFallbackMs;
      const nearStart = g.startAt <= cfg.seekMarginSec || c >= g.startAt - cfg.seekMarginSec;
      const metaOk = !s.videoId || !s.expectedId || s.videoId === s.expectedId;
      const durOk = isLive || !ref || !d || Math.abs(d - ref) <= tol;

      if (durReady && nearStart && metaOk && durOk) {
        g.reachedStart = true;
        g.checkPreroll = false;
        if (!g.cleanSince) g.cleanSince = now;
        const postAd = now - g.lastAdAt < cfg.postAdWindowMs;
        const needMs = postAd ? cfg.postAdConfirmMs : g.startMuted ? cfg.cleanConfirmMs : 0;
        if (now - g.cleanSince >= needMs && now - g.lastAdAt >= cfg.postAdConfirmMs) {
          g.verified = true;
          if (!isLive && d > 0) g.realDur = d;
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
        if (!g.verified && g.startMuted) g.muted = true;
      }
    } else {
      g.cleanSince = 0;
      g.zeroDurSince = 0;
      if (!g.verified && g.startMuted) g.muted = true;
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
    duration: isLive ? d : g.realDur || expDur || (!ad ? d : 0),
  };
}
