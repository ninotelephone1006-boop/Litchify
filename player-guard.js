/* Moteur silencieux de filtrage anti-pub pour YouTube IFrame Player API.
   Logique pure (sans DOM) : détecte les publicités à partir des signaux qui
   existent réellement dans les embeds actuels, coupe le son, tente d'avancer
   en fin de pub puis de recharger discrètement le titre, et ne rétablit le
   volume que lorsque la vraie musique joue depuis assez longtemps.

   Pourquoi la version précédente ne bloquait rien
   -----------------------------------------------
   Dans un embed moderne, pendant une pub, l'API renvoie encore l'identifiant
   et la durée du morceau : getVideoData().isAd n'existe pas, getDuration()
   donne la durée du contenu, et l'iframe ne laisse voir ni les CSS ni le DOM
   YouTube (cross-origin). Les anciens signaux « video_id différent » et
   « durée différente » ne se déclenchaient donc jamais, et le son était rendu
   au bout de 150 ms : la pub jouait normalement, sans aucune réaction.

   Signaux qui marchent, et qui sont utilisés ici
   ----------------------------------------------
   1. Silent-first : le lecteur démarre muet et le son n'est rendu qu'après
      confirmation (lecture continue + horloge qui avance). Une pré-roll, dont
      l'horloge du contenu reste figée à 0, reste donc muette de bout en bout,
      même quand l'API prétend que c'est le morceau.
   2. isAd explicite quand le build du player le fournit.
   3. Durée nettement plus courte que le morceau connu (bumper, preroll,
      mid-roll de moins de 2 min).
   4. Retour à ~0 en pleine lecture alors que le son était rendu (mid-roll).
   5. Horloge figée en état PLAYING sur un titre pourtant confirmé : une
      coupure pub coupe le flux du contenu sans passer en BUFFERING.
   6. Démarrage demandé à plus de 8 s jamais rejoint (pré-roll interposée).
   7. Fin de morceau demandée puis lecture qui repart de 0 : c'est une pub
      post-roll, pas le morceau (jamais d'enchaînement automatique dessus).

   Aucune notification visuelle : la pub est rendue muette, un pouls discret
   sur le bouton Lecture indique seulement le chargement. */

export const GUARD_CONFIG = Object.freeze({
  durToleranceMin: 8,          // tolérance minimale (s) entre la durée API Data v3 et le lecteur
  durToleranceRatio: 0.08,     // tolérance proportionnelle (8 %) pour les écarts d'encodage/arrondi
  durToleranceMax: 30,         // plafond (s) de tolérance de durée
  handoffGraceMs: 1800,        // délai de grâce après changement de titre (postMessage asynchrone)
  zeroDurFallbackMs: 300,      // attente max si getDuration() reste à 0 en lecture
  seekMarginSec: 5,            // marge de recul keyframe lors d'un seek ou d'une reprise
  minClockAdvanceSec: 0.3,     // horloge du morceau qui doit AVANCER avant de rendre le son
  cleanConfirmMs: 150,         // temps mur minimal de lecture continue avant de rendre le son
  postAdConfirmMs: 500,        // lecture continue exigée après une pub (évite les fuites entre 2 pubs)
  postAdWindowMs: 5000,        // fenêtre pendant laquelle postAdConfirmMs s'applique après une pub
  seekDelayMs: 350,            // délai avant d'avancer en fin de pub (durée courte connue)
  minReloadAdDur: 8,           // pas de rechargement pour un bumper de 8 s ou moins
  reloadDelayMs: 1600,         // délai avant un contournement silencieux par rechargement
  reloadCooldownMs: 2500,      // délai minimal entre deux rechargements anti-pub
  maxReloads: 2,               // rechargements consécutifs max (évite les boucles de pré-rolls)
  resetReloadsAfterMs: 30000,  // budget restauré après 30 s de musique réelle
  midrollResumeOffset: 1.5,    // reprise légèrement après le point de coupure sur mid-roll
  freezeAdMs: 900,             // horloge figée pendant une pub mid-roll
  seekLockMs: 300,             // allowSeeking=false doit persister pour valoir pub
  seekLockGraceMs: 1200,       // délai après chargement avant de croire allowSeeking
  maxSkipAdDur: 120,           // au-delà, ce n'est pas une pub (aucune pub de plus de 2 min)
  startMissedMs: 4000,         // délai avant de conclure qu'un pré-roll a bloqué le départ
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
    adKind: '',
    adSeeked: false,
    seekLockSince: 0,
    lastAdAt: -Infinity,
    cleanSince: 0,
    clockMark: null,
    cleanPlayMs: 0,
    reloads: 0,
    lastReloadAt: -Infinity,
    lastSampleAt: now > 0 ? now : 0,
    bypassed: 0,
    lastClock: null,
    freezeSince: 0,
    endedAt: 0,
    endedDur: 0,
    forcedAd: false,
    adCount: 0,
  };
}

/* L'application a de bonnes raisons de croire qu'une pub démarre (fin de morceau
   demandée, comportement anormal du player) : on la traite comme telle. */
export function forceAd(g, now = 0) {
  g.forcedAd = true;
  g.clockMark = null;
  g.cleanSince = 0;
  if (!g.adActive) g.adSince = now;
  return g;
}

/* Prépare l'état après un déplacement manuel dans la barre de progression.
   - viaReload=false : seek normal sur un titre confirmé (laisse le son actif
     pour ne pas provoquer de pause Safari/WebKit lors d'un unMute asynchrone).
   - viaReload=true : annule une pub en rechargeant directement à `target`. */
export function guardSeek(g, target, now, viaReload = false) {
  const t = Math.max(0, Number(target) || 0);
  g.startAt = t;
  g.reachedStart = t <= 0;
  g.checkPreroll = viaReload && t > 8;
  g.lastGoodTime = t;
  g.lastClock = t;
  g.adActive = false;
  g.adSince = 0;
  g.adKind = '';
  g.adSeeked = false;
  g.forcedAd = false;
  g.seekLockSince = 0;
  g.cleanSince = 0;
  g.clockMark = null;
  g.zeroDurSince = 0;
  g.freezeSince = 0;
  g.endedAt = 0;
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
  g.adKind = '';
  g.adSeeked = false;
  g.forcedAd = false;
  g.seekLockSince = 0;
  g.cleanSince = 0;
  g.clockMark = null;
  g.zeroDurSince = 0;
  g.freezeSince = 0;
  g.lastClock = null;
  g.startAt = clamped;
  g.reachedStart = clamped <= 0;
  g.checkPreroll = clamped > 8;
  g.muted = true;
  g.bypassed++;
  return clamped;
}

/* Fin de lecture signalée par le player : la pub qui suit un ENDED ne doit
   jamais être prise pour « le morceau est fini » (sinon on saute le titre). */
export function noteEnded(g, now, dur = 0) {
  g.endedAt = now;
  g.endedDur = Number(dur) || g.realDur || 0;
  g.cleanSince = 0;
  g.clockMark = null;
  return g;
}

/* Position de reprise sûre après une pub : légèrement après le point de coupure
   pour une mid-roll, ou au début demandé pour une pré-roll. */
export function resumePosition(g, expectedDur = 0, cfg = GUARD_CONFIG) {
  const ref = g.realDur || expectedDur || 0;
  const base = g.verified ? Math.max(g.lastGoodTime, g.startAt) : g.startAt;
  const raw = base > 0 ? base + cfg.midrollResumeOffset : 0;
  return ref > 4 ? Math.max(0, Math.min(raw, ref - 2)) : Math.max(0, raw);
}

const near = (a, b, tol = 0.6) => Math.abs(a - b) <= tol;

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
      (!s.videoId && (st === -1 || st === 3 || st === 5 || now - g.loadedAt >= 400)) ||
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

  // --- Le morceau était terminé : ce qui joue ensuite est une pub, pas la suite ---
  if (g.endedAt && now - g.endedAt < 8000) {
    g.endedAt = 0;
    if (playing && !g.forcedAd) g.forcedAd = true;
  }

  // --- Signaux de publicité ---
  // isAd explicite : rare mais fiable, quand le build du player le fournit.
  const explicitAd = !!s.isAd && (playing || buffering || st === 2) && !isLive;
  // API interne du player (utilisée par de vrais lecteurs) :
  //  - getAdState() === 1 pendant une pub ;
  //  - playerInfo.progressState.allowSeeking === false pendant une pub (le seek
  //    est verrouillé) alors qu'il vaut true sur le contenu ;
  //  - états 105..111 réservés aux pubs dans certains builds.
  const adApiState = !isLive && (s.adState === 1 || (typeof st === 'number' && st >= 105 && st <= 111));
  // Le verrou ne s'accumule qu'en PLAYING : au démarrage, allowSeeking reste
  // souvent à false pendant le buffering, ce qui provoquait une fausse pub puis
  // un rechargement qui rallongeait fortement la mise en route.
  if (s.seekLocked === false && playing) {
    if (!g.seekLockSince) g.seekLockSince = now;
  } else {
    g.seekLockSince = 0;
  }
  const seekLocked =
    !isLive &&
    !adApiState &&
    s.seekLocked === false &&
    playing &&
    g.seekLockSince > 0 &&
    now - g.seekLockSince >= cfg.seekLockMs &&
    now - g.loadedAt >= cfg.seekLockGraceMs;
  // Le player charge une autre vidéo que celle demandée : pub (pré-roll classique).
  // getVideoUrl() est vérifié en plus : certains builds le mettent à jour pour la
  // pub alors que getVideoData() continue d'annoncer le morceau.
  const wrongVideo = playing && !isLive && (
    !!(s.videoId && s.expectedId && s.videoId !== s.expectedId) ||
    !!(s.urlId && s.expectedId && s.urlId !== s.expectedId)
  );
  // Durée franchement plus courte que le morceau connu : bumper, preroll, mid-roll.
  const shortDur = playing && !isLive && ref > 0 && d > 0 && d < ref - tol && d <= cfg.maxSkipAdDur;
  // Retour à ~0 en pleine lecture alors que le morceau jouait depuis un moment.
  const timeReset =
    playing && !isLive && g.verified && g.lastGoodTime > 8 && c < 0.8 && (!ref || g.lastGoodTime < ref - 8);
  // Horloge figée en PLAYING sur un titre confirmé : le flux contenu est coupé par une pub.
  const frozen =
    playing && !isLive && !buffering && g.freezeSince > 0 &&
    now - g.freezeSince >= cfg.freezeAdMs &&
    (g.verified || g.clockMark !== null) && !g.adSeeked;
  // Démarrage demandé loin dans le morceau puis jamais rejoint (pré-roll interposée).
  const startMissed =
    playing && !isLive && g.checkPreroll && !g.reachedStart && g.startAt > 8 &&
    now - g.loadedAt >= (cfg.startMissedMs ?? 4000) && c < Math.min(3, g.startAt * 0.5);
  // Signal externe (fin de morceau suivie d'une lecture, anomalie constatée par l'app).
  const forced = !!g.forcedAd;

  const ad = explicitAd || adApiState || seekLocked || wrongVideo || shortDur || timeReset || frozen || startMissed || forced;

  const wasMuted = g.muted;
  const justBlocked = ad && !g.adActive;
  let action = null;

  if (ad) {
    if (!g.adActive) {
      g.adActive = true;
      g.adSince = now;
      g.adSeeked = false;
      g.clockMark = null;
      g.cleanSince = 0;
      g.adCount++;
      g.adKind = explicitAd ? 'isAd' : adApiState ? 'adState' : seekLocked ? 'seekLock' : wrongVideo ? 'video' : shortDur ? 'short' : timeReset ? 'reset' : frozen ? 'freeze' : startMissed ? 'preroll' : 'forced';
    }
    g.lastAdAt = now;
    g.cleanSince = 0;
    g.clockMark = null;
    g.cleanPlayMs = 0;
    g.zeroDurSince = 0;
    g.muted = true;

    const adAge = now - g.adSince;
    // 1) Fin de pub connue (durée courte et fiable) : avance discrète vers la fin.
    if (
      shortDur && !g.adSeeked && !explicitAd && ref > 0 &&
      d > 0.5 && d <= cfg.maxSkipAdDur && d < ref - tol && adAge >= cfg.seekDelayMs
    ) {
      g.adSeeked = true;
      action = { type: 'seek-end', to: Math.max(0, d - 0.15) };
    }
    // 2) Pub qui s'éternise : rechargement silencieux, sans jamais boucler.
    const worthReload = !d || d > cfg.minReloadAdDur;
    if (
      !action && worthReload && adAge >= cfg.reloadDelayMs &&
      g.reloads < cfg.maxReloads && now - g.lastReloadAt >= cfg.reloadCooldownMs
    ) {
      const start = markReload(g, resumePosition(g, expDur, cfg), now, cfg);
      action = { type: 'reload', start };
    }
  } else {
    if (g.adActive) {
      g.adActive = false;
      g.adSeeked = false;
      g.adKind = '';
    }
    g.adSince = 0;
    // Fin de morceau puis lecture : rejoue le morceau au lieu de sauter le titre.
    if (g.forcedAd) g.forcedAd = false;

    if (playing && s.silent === true && g.verified) {
      // Des rouages de pub tournent dans l'iframe alors que le son est rendu :
      // coupure immédiate, la musique ne sera rétablie qu'après leur disparition.
      // Avant la première vérification, le garde est déjà muet : ce signal ne
      // ferait que retarder le démarrage (rAF ralenti par l'économie d'énergie),
      // on ne l'applique donc qu'une fois la vraie musique confirmée.
      g.muted = true;
      g.clockMark = null;
      g.cleanSince = 0;
    } else if (playing) {
      // Sortie de pub : le marqueur d'horloge du morceau a été effacé pendant la
      // coupure. On repart de la position actuelle SANS remettre en cause le fait
      // que c'était bien le morceau (g.verified) : sinon le son ne reviendrait
      // qu'après une éternité après une mid-roll.
      if (wasMuted && g.adActive === false && g.lastAdAt > -Infinity && now - g.lastAdAt < 1200 && g.clockMark === null) {
        g.clockMark = c;
        g.cleanSince = 0;
      }
      if (d === 0 && ref > 0) {
        if (!g.zeroDurSince) g.zeroDurSince = now;
      } else {
        g.zeroDurSince = 0;
      }
      const durReady = d > 0 || !ref || now - g.zeroDurSince >= cfg.zeroDurFallbackMs;
      const nearStart = g.startAt <= cfg.seekMarginSec || c >= g.startAt - cfg.seekMarginSec;
      const durOk = isLive || !ref || !d || Math.abs(d - ref) <= tol;
      const metaOk = !s.videoId || !s.expectedId || s.videoId === s.expectedId;

      // L'horloge du VRAI morceau doit avancer. Pendant une pré-roll muette,
      // getCurrentTime() reste figé près de 0 : le son ne doit pas revenir.
      // Une lecture qui démarre alors que le marqueur est resté à 0 est un vrai
      // démarrage : on ré-ancre pour ne pas demander une seconde de plus.
      if (g.clockMark === null || g.clockMark === undefined || (g.clockMark === 0 && c > 0)) {
        g.clockMark = c;
        g.cleanSince = 0;
      }
      let advanced = c - g.clockMark;
      if (advanced < -1.5) {
        g.clockMark = c;
        advanced = 0;
        g.cleanSince = 0;
      }
      // Si l'API ment sur l'identifiant mais que la durée et l'horloge collent
      // depuis 10 s, on considère que c'est bien le morceau (build exotique).
      const metaForgiven = advanced >= 3 && durOk && now - g.loadedAt >= 10000;

      if (durReady && nearStart && (metaOk || metaForgiven) && durOk && advanced >= cfg.minClockAdvanceSec) {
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
      g.clockMark = null;
      g.cleanSince = 0;
      g.zeroDurSince = 0;
      if (!g.verified && g.startMuted) g.muted = true;
    }
  }

  // Suivi de l'horloge (figée = coupure pub ou gel du flux). On mesure le temps
  // écoulé depuis le dernier vrai mouvement de l'horloge, pour ne pas rater une
  // coupure quand `getCurrentTime()` avance par petits sauts irréguliers.
  if (playing && !buffering && !g.adActive) {
    if (g.lastClock !== null && c > g.lastClock + 0.02) {
      g.freezeSince = now;
    } else if (!g.freezeSince) {
      g.freezeSince = now;
    }
    g.lastClock = c;
  } else if (!g.adActive) {
    g.freezeSince = 0;
    g.lastClock = c;
  }
  // Une pub en cours réarme la mesure pour la coupure suivante.
  if (g.adActive) g.freezeSince = 0;

  const displayTime = g.muted ? (g.verified ? g.lastGoodTime : g.startAt) : c;
  return {
    ad,
    muted: g.muted,
    verified: g.verified,
    justBlocked,
    justUnmuted: wasMuted && !g.muted,
    justBypassed: action?.type === 'reload',
    action,
    adKind: g.adKind,
    displayTime: g.muted ? displayTime : c,
    duration: isLive ? d : g.realDur || expDur || (!ad ? d : 0),
  };
}
