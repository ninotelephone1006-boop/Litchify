# LITCHIFY

Plateforme musicale personnelle inspirée de Spotify. Recherche et lecture via YouTube, playlists et favoris sauvegardés avec Firebase. Fonctionne sur ordinateur, tablette et téléphone.

## Fonctionnalités

- Recherche YouTube réelle : titres, albums (playlists) et artistes (chaînes), avec miniature, titre, chaîne et durée.
- Lecteur fixe : lecture/pause, précédent/suivant, progression, volume, aléatoire, répétition, pochette, titre et artiste. Commandes média du téléphone prises en charge.
- **Aucune interface YouTube visible** : quand on lance un titre, il n'y a ni fenêtre vidéo YouTube ni boutons YouTube — uniquement la barre Litchify et, en cliquant sur la pochette (ou le bouton ⤢), l'écran « Lecture en cours » Litchify en plein écran (grande pochette, fond flouté, mêmes commandes).
- **Anti-pub actif (aucune pub audible)** : le lecteur démarre systématiquement en sourdine et ne rétablit le son qu'après confirmation que c'est bien le morceau qui joue. Pré-rolls et coupures en plein morceau (mid-rolls), courtes ou longues, sont détectées toutes les 80 ms, avancées en fin de pub puis contournées par rechargement ciblé si YouTube les impose (reprise juste après le point de coupure, avec protection anti-boucle). Badge « Pub bloquée · saut auto » pendant le contournement.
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

## Lecture sans pub audible et sans UI YouTube

- La lecture passe par le lecteur officiel intégré (IFrame Player API), mais il est **masqué hors écran** (`#vid` en `left:-9999px`, `opacity:0`) et configuré sans aucune chrome YouTube : `controls:0, modestbranding:1, rel:0, fs:0, iv_load_policy:3, disablekb:1, cc_load_policy:0`. Toute l'interface affichée est celle de Litchify (barre du bas + écran « Lecture en cours »). Pas de téléchargement ni d'extraction de flux audio.
- **Anti-pub (`player-guard.js`)** :
  1. **Zéro fuite audio au démarrage** : `mute()` est appelé *avant* chaque `loadVideoById` (de façon synchrone dans le clic), et le son n'est jamais rétabli sur le seul événement `onStateChange(PLAYING)`. Il faut une lecture continue confirmée du vrai titre (150 ms au démarrage normal, 320 ms après une pub pour ne jamais rendre le son entre deux pubs d'un même bloc).
  2. **Détection multi-signaux toutes les 80 ms** : identifiant de vidéo différent (créatif publicitaire), titre/auteur explicitement vides, durée lue incompatible avec la durée réelle du titre **dans les deux sens** (pub courte *ou* longue > 2 min, pré-roll *ou* mid-roll), compteur qui retombe subitement à ~0 en pleine lecture, ou lecture qui repart près de 0 après un rechargement de reprise.
  3. **Saut et contournement actifs** : après 400 ms, envoi de la tête de lecture en fin de pub (`seekTo`) ; si la pub est toujours là après 1,8 s (pub non désactivable), rechargement de la vidéo (`loadVideoById`). YouTube ne re-sert généralement pas de pré-roll immédiatement après ; pour une mid-roll, la reprise se fait 1,2 s après le dernier point lu pour dépasser le marqueur publicitaire. Maximum 2 rechargements consécutifs (budget restauré après 30 s de musique réelle) : jamais de boucle infinie ; si YouTube impose malgré tout l'attente, la pub reste totalement silencieuse et la barre de progression garde la vraie position du titre.
  4. **Commandes cohérentes pendant une pub** : la durée et la position affichées restent celles du morceau (pas de saut à 0:00), et déplacer la barre de progression pendant une pub recharge directement le titre à l'endroit choisi au lieu de bloquer la commande. Si YouTube envoie `ENDED` à la fin d'une pub, Litchify relance le vrai titre au lieu de passer au suivant.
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
- L'insertion publicitaire reste contrôlée côté serveur par YouTube, une pub imposée de façon répétée même après 2 rechargements n'est pas supprimée côté serveur : elle reste muette et invisible jusqu'à sa fin, sans jamais boucler. Au démarrage d'un titre sans pub, la confirmation anti-fuite retient le son pendant ~0,15 s.
