# Extension « Litchify — YouTube sans pub »

## Pourquoi une extension et pas juste la page web ?

| Où l’on se place | Ce qu’on peut faire |
| --- | --- |
| **Page web** qui intègre l’iframe YouTube | Rien dans la frame : la Same-Origin Policy interdit de lire son DOM, son `<video>` et ses requêtes. On ne peut que **réagir** (muet, 16×, seek) via l’API IFrame. |
| **Extension** (ce dossier) | Le navigateur nous laisse injecter du code **dans la frame YouTube** (`all_frames`, `world: MAIN`) et bloquer des requêtes (`declarative_net_request`). On peut donc **empêcher** la pub. |
| **Serveur** (`../proxy/`) | On ne passe plus par le lecteur YouTube du tout : plus de pub à empêcher, et lecture écran verrouillé. |

Une pub YouTube est décidée **avant** toute lecture, dans la réponse JSON de
`youtubei/v1/player` :

```json
{ "adPlacements": [...], "adSlots": [...], "playerAds": [...],
  "videoDetails": { ... }, "streamingData": { ... } }
```

Le lecteur ne fait ensuite que jouer ce qu’on lui a annoncé. En retirant ces
trois clés (ce que fait uBlock Origin avec ses filtres `jsonprune`), **aucune
pub n’est planifiée** : ce n’est plus du masquage, c’est une suppression.

## Ce que fait l’extension

1. **`ads-main.js`** (injecté dans chaque frame YouTube, y compris
   `youtube-nocookie.com/embed/…` et les iframes de Litchify) :
   - filtre `ytInitialPlayerResponse` dès son affectation (trap de propriété) ;
   - réécrit les réponses de `fetch()` et `XMLHttpRequest` vers
     `youtubei/v1/player|next|reel` en supprimant `adPlacements`, `adSlots`,
     `playerAds`, `adBreakHeartbeatParams`, `playerConfig.ssapConfig` ;
   - filet de sécurité : si une pub passe malgré tout, `video.muted = true`,
     `playbackRate = 16`, et clic automatique sur « Ignorer l’annonce ».
2. **`rules.json`** (blocage réseau natif) : `youtube.com/pagead/`,
   `youtube.com/api/stats/ads`, `youtube.com/ptracking`,
   `googleads.g.doubleclick.net`, `pagead2.googlesyndication.com`,
   `static.doubleclick.net`.

## Installation

### Chrome / Edge / Brave / Opera (ordinateur)

1. `chrome://extensions` → active **Mode développeur**.
2. **Charger l’extension non empaquetée** → choisis le dossier `extension/`.
3. Ouvre Litchify, lance un titre : plus de pub.

### Android

Chrome Android n’accepte pas les extensions. Deux options :

- **Kiwi Browser** (ou Lemur) : accepte les extensions Chrome → charge ce dossier
  comme ci-dessus, puis ouvre Litchify dedans ;
- **Firefox Android** : utilise plutôt **uBlock Origin** + l’add-on
  *Video Background Play Fix* (même effet, et l’écran verrouillé fonctionne).

### Firefox (ordinateur)

`world: "MAIN"` et `declarative_net_request` ne sont pas encore supportés de la
même façon. Solution immédiate : **uBlock Origin** (déjà les mêmes filtres) —
ou installe `ads-main.js` comme **userscript** (Violentmonkey / Tampermonkey :
il s’auto-installe, la partie réseau en moins).

### iPhone

Aucun navigateur iOS n’accepte d’extension de ce type. La seule voie pour zéro
pub **et** écran verrouillé reste le mode `AUDIO_PROXY` (voir `../proxy/`).

## Vérifier que ça marche

Dans l’onglet de la frame YouTube (DevTools → console du frame
`youtube-nocookie.com`), la commande suivante doit renvoyer `undefined` quand
une vidéo se charge :

```js
ytInitialPlayerResponse.adPlacements
```

Et dans le panneau **Réseau**, aucune requête `pagead/` ni `api/stats/ads` ne
doit apparaître.

## Limites honnêtes

- L’extension doit être **installée par l’utilisateur** : elle ne peut pas être
  livrée par le site lui-même (c’est justement la barrière que la SOP impose).
- YouTube fait évoluer ses réponses ; si un jour les clés changent, c’est
  `AD_KEYS` dans `ads-main.js` qu’il faut mettre à jour.
- Utiliser un bloqueur sur YouTube va à l’encontre de ses conditions
  d’utilisation (et de son modèle économique). À garder pour un usage personnel.
