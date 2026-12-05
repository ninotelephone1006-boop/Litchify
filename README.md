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
├── config.js         Clé YouTube et configuration Firebase (à remplir)
├── tests/            Tests unitaires du moteur anti-pub (node --test)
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

## Lecture silencieuse sans UI YouTube

- La lecture passe par le lecteur officiel intégré (IFrame Player API) sur `https://www.youtube-nocookie.com` (mode confidentialité avancé, avec bascule automatique sur `https://www.youtube.com` si le domaine est bloqué ou en erreur 5/153). Le lecteur (`200×200`) reste masqué derrière l'interface Litchify (`opacity: 0.001`, `pointer-events: none`, `z-index: 0`) tout en demeurant dans le viewport afin que Chrome et Safari ne mettent pas la lecture en veille. En-tête `<meta name="referrer" content="strict-origin-when-cross-origin">` inclus pour éviter l'erreur YouTube 153.
- **Filtrage silencieux (`player-guard.js`)** : pourquoi ça marche désormais — dans un embed moderne, pendant une pub, `getVideoData()` annonce encore l'identifiant **et** la durée du morceau (l'ancienne détection « autre vidéo / autre durée » ne voyait donc rien). Le moteur s'appuie maintenant sur :
  1. **Silence par défaut** : le son n'est rendu qu'après confirmation (`getCurrentTime()` qui progresse de ~0,6 s + lecture continue). Une pré-roll, dont l'horloge reste figée, reste muette de bout en bout, même si l'API prétend que c'est le morceau.
  2. **Signaux du player** : `getAdState()`, `isAd`, états `105–111` et `playerInfo.progressState.allowSeeking === false` quelque temps (verrou de seek des pubs).
  3. **Activité de l'iframe** : pendant une pub, l'iframe garde son rendu actif même son coupé ; un débit de `requestAnimationFrame` qui s'effondre dans l'iframe coupe le son immédiatement.
  4. **Durée courte** (moins de 2 min et nettement plus courte que le morceau), **retour à ~0** en pleine lecture, **horloge figée** sur un titre confirmé, **pré-roll demandée loin du début et jamais rejointe**.
  5. **Fin de morceau différée** : une pub post-roll ne saute plus le titre et ne fait plus « avancer » la file ; le morceau suivant ne part qu'une fois la pub passée en silence.
  6. **Durées mémorisées** : les durées confirmées sont conservées dans le navigateur, ce qui accélère la détection (un titre de 3 min connu ne peut pas durer 20 s).

  Un `?debug=1` dans l'URL journalise chaque décision dans la console (`[anti-pub] …`) : utile pour vérifier la détection sur un cas réel. Les commandes restent fluides : la barre affiche toujours la position du morceau (jamais celle de la pub), un seek normal ne coupe pas le son, et déplacer la barre pendant une pub recharge le titre à la position choisie.

- Seules les vidéos autorisant l'intégration sont proposées.
- Pas de lecture en arrière-plan écran verrouillé sur iPhone : limite de YouTube et de Safari.
- Quota gratuit de l'API : 10 000 unités par jour. Une recherche coûte environ 100 unités, soit une centaine de recherches par jour. Une augmentation peut être demandée à Google.

> ⚠️ **Transparence** : masquer le lecteur s'écarte des recommandations d'intégration de YouTube, qui demandent un lecteur visible. Ce mode est pensé pour un usage personnel. Pour revenir au mode 100 % conforme, il suffit de réafficher `#vid` (200 px minimum) dans `style.css` et de remettre `controls:1` dans `app.js`.

## Données enregistrées

Un document Firestore par utilisateur (`users/{uid}`) contient : historique (100 titres maximum), favoris, playlists, artistes préférés et dernières recherches. La connexion est anonyme par défaut ; la connexion Google permet de retrouver ses données sur plusieurs appareils.

## Limites connues

- Pas d'installation en application (PWA) ni de mode hors-ligne.
- Un clic sur un album ou une playlist YouTube lance directement la lecture, sans page de détail.
- Les « albums » sont des playlists YouTube : les résultats dépendent de ce que les chaînes publient.
- L'insertion publicitaire reste contrôlée côté serveur par YouTube : `youtube-nocookie.com` désactive la personnalisation (les pubs restent possibles, en non-personnalisé), et `player-guard.js` rend silencieuse toute pub restante sans jamais pouvoir la supprimer — un site 100 % statique n'a aucun accès au DOM de l'iframe YouTube (cross-origin). Quand YouTube ne signale rien à l'API et que l'activité de l'iframe ne se distingue pas, une pub peut donc rester courte mais audible. Pour un délai pub réellement nul, utilise un navigateur avec bloqueur intégré (Brave) ou une extension (uBlock Origin / AdGuard) : ce sont les seuls à pouvoir bloquer les requêtes publicitaires avant lecture.
