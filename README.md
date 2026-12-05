# LITCHIFY

Plateforme musicale personnelle inspirée de Spotify. Recherche et lecture via YouTube, playlists et favoris sauvegardés avec Firebase. Fonctionne sur ordinateur, tablette et téléphone.

## Fonctionnalités

- Recherche YouTube réelle : titres, albums (playlists) et artistes (chaînes), avec miniature, titre, chaîne et durée.
- Lecteur fixe : lecture/pause, précédent/suivant, progression, volume, aléatoire, répétition, pochette, titre et artiste. Commandes média du téléphone prises en charge.
- **Aucune interface YouTube visible** : quand on lance un titre, il n'y a ni fenêtre vidéo YouTube ni boutons YouTube — uniquement la barre Litchify et, en cliquant sur la pochette (ou le bouton ⤢), l'écran « Lecture en cours » Litchify en plein écran (grande pochette, fond flouté, mêmes commandes).
- **Filtrage anti-pub silencieux et sans notification** : lecture via le domaine officiel `youtube-nocookie.com` (bascule automatique vers `youtube.com` en secours si bloqué par le réseau), sans badge ni toast « pub bloquée ». Si YouTube insère tout de même une pub, le son est coupé discrètement puis rétabli dès que le vrai titre joue (avec adaptation automatique aux règles autoplay sur mobile/Safari).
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
- **Filtrage silencieux (`player-guard.js`)** :
  1. **Aucune notification ni badge pub** : aucun toast ni bandeau ne vient polluer l'interface ; un léger pouls sur le bouton lecture indique simplement le chargement.
  2. **Zéro faux positif / zéro blocage du son** : ne bloque jamais sur le buffering ni sur les métadonnées vides de `getVideoData()`, ignore l'état résiduel de l'ancien titre pendant la transition `loadVideoById`, utilise une tolérance de durée adaptative (`max(8 s, 8 %)`, plafonnée à `30 s`), gère les flux en direct (`live`) et vérifie `isMuted()` avec ré-essais. Sur iOS/Safari (ou si le navigateur bloque un `unMute()` asynchrone), la lecture bascule automatiquement en audio direct déclenché dans le geste utilisateur.
  3. **Détection et contournement discrets** : détecte en lecture effective les pubs explicites (`isAd`), les `video_id` différents (avec repli sur `getVideoUrl()`), les écarts francs de durée (courte ou longue) et les retours à ~0 en plein morceau. Tente une avance en fin de pub puis au maximum 1 rechargement sur les pubs de plus de 8 s (budget restauré après 30 s de musique réelle), afin d'éviter les boucles de pré-rolls.
  4. **Commandes fluides** : la position affichée reste celle du morceau pendant une pub, le seek normal ne coupe plus le son, et déplacer la barre pendant une pub recharge directement le titre à l'endroit choisi.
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
- L'insertion publicitaire reste contrôlée côté serveur par YouTube : `youtube-nocookie.com` désactive la personnalisation et supprime les cookies publicitaires au chargement, et `player-guard.js` rend silencieuse toute pub restante, mais un site 100 % statique ne peut pas supprimer les pubs côté serveur YouTube. Pour un délai pub nul dans tous les cas, utilise un navigateur avec bloqueur intégré (Brave) ou une extension (uBlock Origin / AdGuard).
