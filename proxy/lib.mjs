/* Petites fonctions pures du proxy audio (testables sans réseau). */

/** Un identifiant YouTube = 11 caractères [A-Za-z0-9_-]. */
export const isVideoId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);

/** Itags audio acceptés (m4a/AAC et Opus/WebM). */
export const ALLOWED_ITAGS = Object.freeze(['140', '139', '251', '250']);

export const normalizeItag = (itag) => (ALLOWED_ITAGS.includes(String(itag)) ? String(itag) : '140');

export const CONTENT_TYPE = Object.freeze({
  '140': 'audio/mp4',
  '139': 'audio/mp4',
  '251': 'audio/webm',
  '250': 'audio/webm',
});

export const contentTypeFor = (itag) => CONTENT_TYPE[normalizeItag(itag)] || 'audio/mp4';

/** Arguments yt-dlp : on demande l'URL du flux puis on la relaie nous-mêmes. */
export function ytDlpArgs(videoId, itag = '140') {
  return [
    '--no-playlist',
    '-q',
    '--no-warnings',
    '-f',
    `${normalizeItag(itag)}/bestaudio[ext=m4a]/bestaudio`,
    '-g',
    `https://www.youtube.com/watch?v=${videoId}`,
  ];
}

/** En-têtes renvoyés au navigateur (CORS obligatoire : l'app est sur un autre domaine). */
export function baseHeaders(extra = {}) {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'range, if-range',
    'access-control-expose-headers': 'content-length, content-range, accept-ranges',
    'cache-control': 'no-store',
    ...extra,
  };
}

/** Réponse 206 attendue par <audio> pour permettre le seek. */
export function rangeFromHeader(header) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  return { start: m[1] ? Number(m[1]) : null, end: m[2] ? Number(m[2]) : null };
}
