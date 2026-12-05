# LITCHIFY

Plateforme musicale personnelle inspirée de Spotify. Recherche et lecture via YouTube, playlists et favoris sauvegardés avec Firebase. Fonctionne sur ordinateur, tablette et téléphone.

## Fonctionnalités

- Recherche YouTube réelle : titres, albums (playlists) et artistes (chaînes), avec miniature, titre, chaîne et durée.
- Lecteur fixe : lecture/pause, précédent/suivant, progression, volume, aléatoire, répétition, pochette, titre et artiste. Commandes média du téléphone prises en charge.
- **Aucune interface YouTube visible** : quand on lance un titre, il n'y a ni fenêtre vidéo YouTube ni boutons YouTube — uniquement la barre Litchify et, en cliquant sur la pochette (ou le bouton ⤢), l'écran « Lecture en cours » Litchify en plein écran (grande pochette, fond flouté, mêmes commandes).
- **Publicités coupées automatiquement** : si YouTube impose une pub avant un titre, Litchify la détecte, coupe son son et affiche « Pub coupée auto », puis remet le volume dès que la musique commence. Aucune pub visible ni audible dans l'interface.
- Accueil : écoutés récemment, titres populaires, playlists recommandées, derniers artistes recherchés, favoris.
- Playlists : créer, renommer, supprimer, ajouter et retirer des titres.
- Bibliothèque : mes playlists, mes favoris, mes artistes préférés, historique d'écoute.
- Sauvegarde automatique : localStorage, synchronisée avec Firestore.
- Interface responsive : barre latérale sur ordinateur, navigation en bas sur mobile.

## Structure

```
litchify/
├── index.html   Structure et icônes SVG
├── style.css    Design (thème sombre, responsive)
├── app.js       Logique : recherche, lecteur, playlists, Firebase
├── config.js    Clé YouTube et configuration Firebase (à remplir)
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

## Lecture sans pub visible et sans UI YouTube

- La lecture passe par le lecteur officiel intégré (IFrame Player API), mais il est **masqué hors écran** (`#vid` en `left:-9999px`, `opacity:0`) et configuré sans aucune chrome YouTube : `controls:0, modestbranding:1, rel:0, fs:0, iv_load_policy:3, disablekb:1, cc_load_policy:0`. Toute l'interface affichée est celle de Litchify (barre du bas + écran « Lecture en cours »). Pas de téléchargement ni d'extraction de flux audio.
- **Publicités** : YouTube peut imposer une pré-roll via son lecteur officiel — aucun site ne peut la supprimer côté serveur. Litchify la détecte toutes les 250 ms (la durée lue par le lecteur est alors celle de la pub, très différente de la durée réelle du titre connue via l'API Data), la **met en sourdine** (`mute()`), affiche le badge « Pub coupée auto » et **rend le volume** dès que le vrai titre commence. Sur les titres « Topic » / audio officiels, il n'y a généralement aucune pub. Le temps de pub reste donc silencieux et invisible, mais il n'est pas « sauté » instantanément.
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
- Une pub très longue (> 2 min) imposée par YouTube peut ne pas être détectée par le seuil actuel ; la plupart des pré-rolls font quelques secondes.
