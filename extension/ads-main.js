/* Litchify — zéro pub dans le lecteur YouTube (extension, monde PAGE).
 *
 * Pourquoi ce fichier existe : une page web ne peut pas toucher au contenu
 * d'une iframe cross-origin (Same-Origin Policy). Une EXTENSION, elle, obtient
 * le droit d'exécuter du code *dans* la frame YouTube. C'est là que les pubs
 * naissent : la réponse de `youtubei/v1/player` contient `adPlacements`,
 * `adSlots`, `playerAds`. On les supprime avant que le lecteur les lise :
 * l'annonce n'est plus planifiée du tout (ce que fait uBlock Origin).
 *
 * Le fichier est aussi utilisable tel quel en userscript (Violentmonkey /
 * Tampermonkey) : l'IIFE s'auto-installe si `window` existe.
 */
(function () {
  'use strict';

  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams', 'adParams'];

  /** Supprime les annonces d'une réponse `player` (mutation en place). */
  function stripAds(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    for (const k of AD_KEYS) {
      if (k in obj) delete obj[k];
    }
    const pc = obj.playerConfig;
    if (pc && typeof pc === 'object' && 'ssapConfig' in pc) delete pc.ssapConfig;
    const args = obj.args;
    if (args && typeof args === 'object') {
      for (const k of AD_KEYS) if (k in args) delete args[k];
    }
    return obj;
  }

  /** Vrai pour un appel InnerTube qui décide des pubs. */
  function isPlayerCall(url) {
    return typeof url === 'string' && /\/youtubei\/v1\/(player|next|reel)\b/.test(url);
  }

  /** En-têtes d'une réponse réécrite : le corps n'est plus compressé. */
  function rewriteHeaders(headers) {
    const out = new Headers();
    try {
      headers.forEach((v, k) => {
        const key = k.toLowerCase();
        if (key === 'content-encoding' || key === 'content-length') return;
        out.set(k, v);
      });
    } catch {}
    if (!out.has('content-type')) out.set('content-type', 'application/json');
    return out;
  }

  const api = { stripAds, isPlayerCall, rewriteHeaders };

  function installFetch(win) {
    const orig = win.fetch;
    if (typeof orig !== 'function' || orig.__litchify) return;
    const patched = function (input, init) {
      const url = typeof input === 'string' ? input : input && input.url;
      const promise = orig.apply(this, arguments);
      if (!isPlayerCall(url)) return promise;
      return promise.then(async (res) => {
        try {
          const data = await res.clone().json();
          stripAds(data);
          return new win.Response(JSON.stringify(data), {
            status: res.status,
            statusText: res.statusText,
            headers: rewriteHeaders(res.headers),
          });
        } catch {
          return res;
        }
      });
    };
    patched.__litchify = true;
    win.fetch = patched;
  }

  function installXHR(win) {
    const XHR = win.XMLHttpRequest;
    if (!XHR || !XHR.prototype || XHR.prototype.__litchify) return;
    const proto = XHR.prototype;
    const origOpen = proto.open;
    const origSend = proto.send;
    proto.open = function (method, url) {
      this.__litchifyUrl = url;
      return origOpen.apply(this, arguments);
    };
    proto.send = function () {
      if (isPlayerCall(this.__litchifyUrl)) {
        this.addEventListener('readystatechange', function () {
          if (this.readyState !== 4) return;
          try {
            const data = JSON.parse(this.responseText);
            stripAds(data);
            const text = JSON.stringify(data);
            Object.defineProperty(this, 'responseText', { value: text, configurable: true });
            Object.defineProperty(this, 'response', {
              value: this.responseType === 'json' ? data : text,
              configurable: true,
            });
          } catch {}
        });
      }
      return origSend.apply(this, arguments);
    };
    proto.__litchify = true;
  }

  /** `ytInitialPlayerResponse` est posé par un script inline : on filtre à l'écriture. */
  function installInitialResponse(win) {
    let value;
    try {
      Object.defineProperty(win, 'ytInitialPlayerResponse', {
        configurable: true,
        get() { return value; },
        set(v) { value = stripAds(v); },
      });
    } catch {}
  }

  /** Filet de sécurité : si une pub démarre quand même, on la rend muette et rapide. */
  function installAdSilencer(win) {
    const doc = win.document;
    if (!doc || typeof win.MutationObserver !== 'function') return;
    let observed = false;

    const silence = () => {
      const player = doc.querySelector('#movie_player');
      const video = doc.querySelector('video.html5-main-video');
      if (!player || !video) return;
      const inAd = player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
      if (!inAd) {
        if (video.__litchifyAd) {
          video.__litchifyAd = false;
          video.muted = false;
          try { video.playbackRate = 1; } catch {}
        }
        return;
      }
      video.__litchifyAd = true;
      video.muted = true;
      try { if (video.playbackRate < 16) video.playbackRate = 16; } catch {}
      const skip = doc.querySelector('.ytp-ad-skip-button, .ytp-skip-ad-button, .ytp-ad-skip-button-modern');
      if (skip) { try { skip.click(); } catch {} }
    };

    const start = () => {
      if (observed || !doc.body) return;
      observed = true;
      silence();
      new win.MutationObserver(silence).observe(doc.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class'],
      });
    };

    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
    // Les classes CSS se mettent à jour sans mutation DOM parfois : petit pouls.
    try { win.setInterval(silence, 500); } catch {}
  }

  if (typeof globalThis !== 'undefined') globalThis.__litchifyAds = api;
  if (typeof window === 'undefined') return;

  installInitialResponse(window);
  installFetch(window);
  installXHR(window);
  installAdSilencer(window);
})();
