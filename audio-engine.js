/* Moteur audio « hors iframe » — optionnel.
 *
 * Pourquoi : dans une iframe YouTube, les pubs sont décidées côté serveur de
 * YouTube et le site (cross-origin) ne peut ni les supprimer ni garantir la
 * lecture écran verrouillé. Un simple élément <audio> qui lit un flux audio
 * (Invidious / Piped / petit proxy yt-dlp) n'a AUCUNE publicité et garde la
 * musique en arrière-plan sur Android comme sur iPhone (c'est le seul type de
 * média que les navigateurs mobiles laissent tourner écran éteint).
 *
 * Ce module expose une façade qui imite l'API YT.Player utilisée par app.js
 * (getPlayerState, getCurrentTime, mute, seekTo, loadVideoById…), si bien que
 * toute l'interface, la file d'attente et le garde anti-pub continuent de
 * fonctionner sans modification.
 *
 * Il n'est activé que si `AUDIO_PROXY` est renseigné dans config.js : sans
 * configuration, l'app continue d'utiliser l'iframe YouTube.
 */

/** Construit l'URL du flux audio à partir d'un gabarit contenant `{id}`. */
export function streamUrl(template, videoId) {
  if (!template || !videoId) return '';
  return String(template)
    .replace(/\{id\}/g, encodeURIComponent(videoId))
    .replace(/\{itag\}/g, '140');
}

/* États façon YT.Player : -1 non démarré, 0 fini, 1 lecture, 2 pause, 3 buffer. */
export const ENGINE_STATES = Object.freeze({ UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 });

/**
 * @param {object} opts
 * @param {any} opts.el            élément <audio> (ou objet compatible)
 * @param {(id:string)=>string} opts.urlFor  URL du flux pour un identifiant
 * @param {(state:number)=>void} [opts.onState]  appelé à chaque changement d'état
 * @param {(err:any)=>void} [opts.onAutoplayBlocked]
 */
export function createAudioEngine({ el, urlFor, onState, onAutoplayBlocked } = {}) {
  if (!el) throw new Error('createAudioEngine : élément <audio> manquant');
  let videoId = '';
  let started = false;      // loadVideoById() a été appelé au moins une fois
  let ended = false;
  let muted = true;
  let volume = 80;
  let rate = 1;
  let destroyed = false;
  let lastState = ENGINE_STATES.UNSTARTED;
  let pendingSeek = 0;      // position demandée avant que les métadonnées soient prêtes

  const emit = (st) => {
    if (st === lastState) return;
    lastState = st;
    try { onState?.(st); } catch {}
  };
  const refresh = () => {
    if (destroyed) return;
    if (el.ended || ended) emit(ENGINE_STATES.ENDED);
    else if (el.paused) emit(started ? ENGINE_STATES.PAUSED : ENGINE_STATES.UNSTARTED);
    else emit(ENGINE_STATES.PLAYING);
  };

  const handle = {
    getPlayerState: () => {
      if (!started) return ENGINE_STATES.UNSTARTED;
      if (ended || el.ended) return ENGINE_STATES.ENDED;
      return el.paused ? ENGINE_STATES.PAUSED : ENGINE_STATES.PLAYING;
    },
    getCurrentTime: () => Number(el.currentTime) || 0,
    getDuration: () => {
      const d = Number(el.duration);
      return Number.isFinite(d) && d > 0 ? d : 0;
    },
    getVideoData: () => ({ video_id: videoId, title: '', isAd: false }),
    getVideoUrl: () => (videoId ? `https://www.youtube.com/watch?v=${videoId}` : ''),
    getIframe: () => null,
    getAdState: () => 0,
    isMuted: () => (muted ? true : Number(el.volume) === 0 || el.muted === true),
    getVolume: () => volume,
    mute: () => { muted = true; try { el.muted = true; } catch {} },
    unMute: () => { muted = false; try { el.muted = false; } catch {} },
    setVolume: (v) => {
      volume = Math.max(0, Math.min(100, Number(v) || 0));
      try {
        el.volume = volume / 100;
        // Volume 0 n'est pas « muet » pour l'API YouTube : on garde le drapeau
        // piloté uniquement par mute()/unMute().
        if (volume > 0 && el.muted === true && !muted) el.muted = false;
      } catch {}
    },
    setPlaybackRate: (r) => {
      rate = Number(r) || 1;
      try { el.playbackRate = rate; } catch {}
    },
    playVideo: () => {
      ended = false;
      let p;
      try { p = el.play(); } catch (e) { onAutoplayBlocked?.(e); return; }
      if (p && typeof p.catch === 'function') p.catch((e) => onAutoplayBlocked?.(e));
      refresh();
    },
    pauseVideo: () => { try { el.pause(); } catch {} refresh(); },
    seekTo: (sec, allowSeekAhead = true) => {
      const to = Math.max(0, Number(sec) || 0);
      try { el.currentTime = to; } catch {}
      ended = false;
      if (!allowSeekAhead) return;
      refresh();
    },
    loadVideoById: (arg) => {
      const id = typeof arg === 'string' ? arg : arg?.videoId;
      const start = typeof arg === 'object' && arg?.startSeconds ? Number(arg.startSeconds) : 0;
      if (!id) return;
      videoId = id;
      started = true;
      ended = false;
      const src = urlFor(id);
      try {
        el.src = src;
        el.load?.();
        pendingSeek = start > 0 ? start : 0;
        if (pendingSeek && Number(el.readyState) >= 1) {
          el.currentTime = pendingSeek;
          pendingSeek = 0;
        }
        el.playbackRate = rate;
        el.muted = muted;
        el.volume = volume / 100;
      } catch {}
      handle.playVideo();
    },
    destroy: () => {
      destroyed = true;
      try { el.pause(); el.removeAttribute?.('src'); el.load?.(); } catch {}
    },
  };

  try {
    el.addEventListener?.('play', refresh);
    el.addEventListener?.('pause', refresh);
    el.addEventListener?.('ended', () => { ended = true; emit(ENGINE_STATES.ENDED); });
    el.addEventListener?.('error', () => emit(ENGINE_STATES.UNSTARTED));
    // La position de reprise ne peut être posée qu'une fois les métadonnées lues.
    el.addEventListener?.('loadedmetadata', () => {
      if (!pendingSeek) return;
      try { el.currentTime = pendingSeek; } catch {}
      pendingSeek = 0;
    });
  } catch {}

  return handle;
}
