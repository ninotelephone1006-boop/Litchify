# LITCHIFY

Plateforme musicale personnelle inspirée de Spotify. Recherche et lecture via YouTube, playlists et favoris sauvegardés avec Firebase. Fonctionne sur ordinateur, tablette et téléphone.

## Fonctionnalités

- Recherche YouTube réelle : titres, albums (playlists) et artistes (chaînes), avec miniature, titre, chaîne et durée.
- Lecteur fixe : lecture/pause, précédent/suivant, progression, volume, aléatoire, répétition, pochette, titre et artiste. Commandes média du téléphone prises en charge.
- **Aucune interface YouTube visible** : quand on lance un titre, il n'y a ni fenêtre vidéo YouTube ni boutons YouTube — uniquement la barre Litchify et, en cliquant sur la pochette (ou le bouton ⤢), l'écran « Lecture en cours » Litchify en plein écran (grande pochette, fond flouté, mêmes commandes).
- **Filtrage anti-pub silencieux et sans notification** : lecture via le domaine officiel `youtube-nocookie.com` (bascule automatique vers `youtube.com` en secours si bloqué par le réseau), sans badge ni toast « pub bloquée ». Le lecteur démarre **muet** et le son n'est rendu qu'une fois la vraie musique confirmée par une horloge qui avance : les pré-rolls, même entièrement invisibles pour l'API, restent donc silencieuses. Les mid-rolls sont détectées par plusieurs signaux indépendants (voir plus bas) et le son revient au premier fragment de musique.
- Accueil : écoutés récemment, titres populaires, playlists recommandées, derniers artistes recherchés, favoris.
- Playlists : créer, renommer, supprimer, ajouter et retirer des titres.
- Bibliothèque : mes playlists, mes favoris, mes artistes préférés, historique d'écoute.
- Sauvegarde automatique : localStorage, synchronisée avec Firestore.
- Interface responsive : barre latérale sur ordinateur, navigation en bas sur mobile.

## Structure

```
litchify/
├── index.html        Structure et icônes SVG
├── style.css         Design (thème sombre, responsive)
├── app.js            Logique : recherche, lecteur, playlists, Firebase
├── player-guard.js   Moteur anti-pub (détection multi-signaux, saut et contournement)
├── audio-engine.js   Moteur audio optionnel hors iframe (zéro pub, arrière-plan natif)
├── config.js         Clé YouTube, proxy audio optionnel et configuration Firebase
├── proxy/            Service Node + yt-dlp qui sert le flux audio (proxy/README.md)
├── extension/        Extension navigateur qui supprime les pubs (extension/README.md)
├── tests/            Tests unitaires du moteur anti-pub, du moteur audio et du proxy
└── README.md
```

## Installation

### 1. Clé API YouTube

1. Ouvrir [Google Cloud Console](https://console.cloud.google.com) et créer un projet.
2. Dans « API et services », activer **YouTube Data API v3**.
3. Créer une clé API dans « Identifiants ».
4. Restreindre la clé : « Restrictions relatives aux applications » > **Référents HTTP**, puis ajouter votre domaine (`https://votre-site.web.app/*`) et `http://localhost:*/*` pour les tests.
5. Restreindre la clé à l'API YouTube Data API v3.
6. Coller la clé dans `config.js` (`YT_KEY`).

La clé est visible dans le code du site : la restriction par référent est indispensable.

### 2. Firebase

1. Sur la [console Firebase](https://console.firebase.google.com), créer un projet.
2. Ajouter une **application Web** et copier sa configuration dans `config.js` (`FIREBASE`).
3. Authentication > Méthode de connexion : activer **Anonyme** et **Google**.
4. Créer une base **Firestore**, puis définir ces règles :

```
rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {
    match /users/{uid} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```

Sans configuration Firebase, l'application fonctionne en mode local (données dans le navigateur uniquement).

### 3. Lancer en local

Les modules JavaScript exigent un serveur : ouvrir `index.html` directement ne fonctionne pas.

```
python3 -m http.server 8000
```

Puis ouvrir `http://localhost:8000`.

### Tests du moteur anti-pub

Aucune dépendance à installer (Node 18+ suffit) :

```
node --test tests/*.test.mjs
```

## Mise en ligne

### Firebase Hosting

```
npm i -g firebase-tools
firebase login
firebase init hosting    # dossier public : le dossier du projet
firebase deploy
```

Ensuite :

- ajouter `votre-projet.web.app` aux référents autorisés de la clé YouTube ;
- ajouter ce domaine dans Authentication > Paramètres > **Domaines autorisés**.

Netlify, Vercel et GitHub Pages conviennent aussi : déposer le dossier tel quel, puis ajouter le domaine aux mêmes endroits.

## Pourquoi la page ne peut pas bloquer les pubs, et qui peut

Une publicité naît **avant** la lecture, dans la réponse JSON de
`youtubei/v1/player` (`adPlacements`, `adSlots`, `playerAds`) : le lecteur ne
fait ensuite que jouer ce qu’on lui annonce. Les bloqueurs gagnent parce qu’ils
se placent **avant** cette réponse :

| Point de vue | Accès | Conséquence |
| --- | --- | --- |
| Page web qui intègre l’iframe | Same-Origin Policy : ni DOM, ni `<video>`, ni requêtes de la frame ; seulement l’API IFrame (play/pause/seek/volume) | On peut **réagir** (muet, 16×, seek), jamais **empêcher** |
| Extension navigateur | injectée dans la frame (`all_frames`, `world: MAIN`) + `declarative_net_request` | On peut **supprimer** `adPlacements` et bloquer `pagead/` → zéro pub |
| Proxy / app native | on n’utilise plus le lecteur YouTube | Plus de pub du tout, et lecture écran verrouillé |

D’où les trois briques de ce dépôt : `player-guard.js` (réaction, sans
installation), `extension/` (suppression réelle, à installer une fois) et
`proxy/` + `audio-engine.js` (plus de lecteur YouTube du tout).

## Zéro publicité et vrai arrière-plan : le mode audio (optionnel)

Un site 100 % statique ne peut pas supprimer les pubs d'une iframe YouTube : elles
sont décidées par le serveur de YouTube, avant le lecteur. La seule façon d'avoir
**aucune pub** *et* une lecture qui continue écran verrouillé est de lire un **flux
audio direct** dans un élément `<audio>` (c'est le seul média que les navigateurs
mobiles laissent tourner en arrière-plan).

C'est ce que fait `audio-engine.js`, inactif par défaut. Pour l'activer, renseigne
`AUDIO_PROXY` dans `config.js` avec un gabarit d'URL contenant `{id}` (et
éventuellement `{itag}`, remplacé par `140` = AAC 128 kb/s) :

```js
export const AUDIO_PROXY = "https://mon-proxy.exemple.workers.dev/audio?id={id}&itag={itag}";
```

Ce proxy doit renvoyer les **octets du flux audio** de YouTube, avec support des
requêtes `Range` (seek instantané). Quelques pistes, dans l'esprit des projets
GitHub qui font ça (`Ernani1234/musike`, `filipton/innertube-music`,
`MetrolistGroup/innertubex`) :

- ton propre petit service (Cloudflare Worker, VPS, Docker) qui résout le flux avec
  `yt-dlp -f 140 -g` (ou un client InnerTube) puis **relaie** les octets — les URL
  YouTube sont liées à l'IP qui les a résolues, d'où le relais ;
- une instance Invidious/Piped avec un point d'accès audio direct.

Quand `AUDIO_PROXY` est renseigné : l'iframe YouTube n'est plus chargée du tout,
`#vid` reste vide, l'interface, la file d'attente, les favoris, MediaSession et la
barre de progression continuent de fonctionner à l'identique (le moteur imite
l'API `YT.Player`). Le garde anti-pub ne détecte plus rien puisqu'il n'y a plus de
pub, et la musique continue quand l'app passe en arrière-plan ou que l'écran se
verrouille (**Android et iPhone**).

Sans `AUDIO_PROXY`, l'app garde son comportement actuel : iframe YouTube + pubs
rendues muettes et accélérées, jamais supprimées.

### Le proxy clé en main

Le dossier [`proxy/`](proxy/README.md) contient ce service, prêt à lancer
(Node 18+ et `yt-dlp`) :

```bash
node proxy/server.mjs        # http://0.0.0.0:8787/audio?id={id}&itag={itag}
```

Il relaie les octets (donc les URL liées à son IP fonctionnent) et gère les
requêtes `Range` pour le seek. À faire tourner sur une IP **résidentielle**
(Raspberry Pi, mini-PC) : YouTube bloque les IP de datacenter. Accès depuis le
téléphone hors du réseau local via Tailscale ou un Cloudflare Tunnel, puis
`AUDIO_PROXY` en HTTPS dans `config.js`.

## Lecture silencieuse sans UI YouTube

- La lecture passe par le lecteur officiel intégré (IFrame Player API) sur `https://www.youtube-nocookie.com` (mode confidentialité avancé, avec bascule automatique sur `https://www.youtube.com` si le domaine est bloqué ou en erreur 5/153). Le lecteur (`200×200`) reste masqué derrière l'interface Litchify (`opacity: 0.001`, `pointer-events: none`, `z-index: 0`) tout en demeurant dans le viewport afin que Chrome et Safari ne mettent pas la lecture en veille. En-tête `<meta name="referrer" content="strict-origin-when-cross-origin">` inclus pour éviter l'erreur YouTube 153.
- **Filtrage silencieux (`player-guard.js`)** : pourquoi ça marche désormais — dans un embed moderne, pendant une pub, `getVideoData()` annonce encore l'identifiant **et** la durée du morceau (l'ancienne détection « autre vidéo / autre durée » ne voyait donc rien). Le moteur s'appuie maintenant sur :
  1. **Silence par défaut** : le son n'est rendu qu'après confirmation (`getCurrentTime()` qui progresse de ~0,3 s + ~150 ms de lecture continue). Une pré-roll, dont l'horloge reste figée, reste muette de bout en bout, même si l'API prétend que c'est le morceau.
  2. **Signaux du player** : `getAdState()`, `isAd`, états `105–111` et `playerInfo.progressState.allowSeeking === false` quelque temps (verrou de seek des pubs).
  3. **Activité de l'iframe** : pendant une pub, l'iframe garde son rendu actif même son coupé ; un débit de `requestAnimationFrame` qui s'effondre dans l'iframe coupe le son immédiatement (appliqué une fois la musique confirmée : avant, ce signal ne ferait que retarder le démarrage sur un téléphone en économie d'énergie).
  4. **Durée courte** (moins de 2 min et nettement plus courte que le morceau), **retour à ~0** en pleine lecture, **horloge figée** sur un titre confirmé, **pré-roll demandée loin du début et jamais rejointe**.
  5. **Accélération et double silence** : pendant une pub, le lecteur est muet **et** à volume 0 (YouTube sait se dé-muter depuis l'intérieur de l'iframe — voir ivLyrics PR #129), et la vitesse passe à `16×` pour brûler la pub, avant retour à `1×` sur la musique confirmée.
  6. **Fin de morceau différée** : une pub post-roll ne saute plus le titre et ne fait plus « avancer » la file ; le morceau suivant ne part qu'une fois la pub passée en silence.
  7. **Durées mémorisées** : les durées confirmées sont conservées dans le navigateur, ce qui accélère la détection (un titre de 3 min connu ne peut pas durer 20 s).

  Un `?debug=1` dans l'URL journalise chaque décision dans la console (`[anti-pub] …`) : utile pour vérifier la détection sur un cas réel. Les commandes restent fluides : la barre affiche toujours la position du morceau (jamais celle de la pub), un seek normal ne coupe pas le son, et déplacer la barre pendant une pub recharge le titre à la position choisie.

- **Démarrage rapide** : la musique sort en ~0,5 s de lecture confirmée (au lieu d'1 s) et le lecteur est prêt bien avant le premier clic — l'API IFrame et les connexions YouTube sont pré-chargées en parallèle du module (`preconnect` + script asynchrone dans `index.html`), Firebase n'est importé que s'il est configuré, le verrou de seek n'est plus accumulé pendant le buffering (fausse pub puis rechargement qui rallongeaient la mise en route) et la sonde d'activité de l'iframe est remise à zéro à chaque titre. La protection contre les pré-rolls inchangées : une horloge figée reste bloquée, quel que soit le délai de confirmation.

- Seules les vidéos autorisant l'intégration sont proposées.
- **Arrière-plan (téléphone)** : correctifs apportés après lecture des retours d'issues GitHub (`nakout-radio#25`, `Schengatto/youtube-player`, `xdsliperz1830-eng/PlayerYT`) :
  - l'OS bride `setInterval` et suspend l'iframe quand l'onglet est caché : le garde anti-pub utilise alors une config allégée (détecteurs « horloge figée », « seek verrouillé » et « pré-roll raté » neutralisés) pour ne plus couper ni recharger la musique en arrière-plan ;
  - **Screen Wake Lock** demandé pendant la lecture (et redemandé au retour au premier plan) pour éviter la mise en veille automatique ;
  - chien de garde toutes les 1,5 s : si le navigateur met l'iframe en pause en arrière-plan, `playVideo()` est relancé (le son reste piloté par le garde) ;
  - au retour au premier plan, reprise automatique à la bonne position, ou passage au titre suivant si le morceau s'était terminé pendant la veille ;
  - l'heuristique d'activité de l'iframe est ignorée quand la page est cachée et son seuil est abaissé (8 img/s confirmés sur 3 s) pour ne plus rendre la musique muette sur un téléphone en économie d'énergie.
- **Limite qui reste sur iPhone** : Safari suspend le média d'une iframe cross-origin quand l'écran se verrouille. Aucun code de page ne peut l'empêcher (YouTube réserve la lecture en arrière-plan à son app / Premium). Sur Android, les correctifs ci-dessus couvrent l'app en arrière-plan et l'écran non verrouillé ; pour un arrière-plan garanti **et** zéro pub sur iPhone, il faut sortir de l'iframe : c'est l'objet du mode `AUDIO_PROXY` ci-dessus (flux audio servi par un petit backend type `yt-dlp`/InnerTube, comme `Ernani1234/musike`).
- Quota gratuit de l'API : 10 000 unités par jour. Une recherche coûte environ 100 unités, soit une centaine de recherches par jour. Une augmentation peut être demandée à Google.

> ⚠️ **Transparence** : masquer le lecteur s'écarte des recommandations d'intégration de YouTube, qui demandent un lecteur visible. Ce mode est pensé pour un usage personnel. Pour revenir au mode 100 % conforme, il suffit de réafficher `#vid` (200 px minimum) dans `style.css` et de remettre `controls:1` dans `app.js`.

## Données enregistrées

Un document Firestore par utilisateur (`users/{uid}`) contient : historique (100 titres maximum), favoris, playlists, artistes préférés et dernières recherches. La connexion est anonyme par défaut ; la connexion Google permet de retrouver ses données sur plusieurs appareils.

## Limites connues

- Pas d'installation en application (PWA) ni de mode hors-ligne.
- Un clic sur un album ou une playlist YouTube lance directement la lecture, sans page de détail.
- Les « albums » sont des playlists YouTube : les résultats dépendent de ce que les chaînes publient.
- L'insertion publicitaire reste contrôlée côté serveur par YouTube : `youtube-nocookie.com` désactive la personnalisation (les pubs restent possibles, en non-personnalisé), et `player-guard.js` rend silencieuse toute pub restante sans jamais pouvoir la supprimer — un site 100 % statique n'a aucun accès au DOM de l'iframe YouTube (cross-origin). Quand YouTube ne signale rien à l'API et que l'activité de l'iframe ne se distingue pas, une pub peut donc rester courte mais audible. Pour un délai pub réellement nul, utilise un navigateur avec bloqueur intégré (Brave) ou une extension (uBlock Origin / AdGuard) : ce sont les seuls à pouvoir bloquer les requêtes publicitaires avant lecture.
