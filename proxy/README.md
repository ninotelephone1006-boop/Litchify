# Proxy audio (zéro pub + lecture en arrière-plan)

Ce petit service relaie le **flux audio** d'une vidéo YouTube. Litchify le lit
dans un `<audio>` : **aucune publicité**, et la musique continue quand l'écran
se verrouille ou que l'app passe en arrière-plan (Android **et** iPhone).

```
téléphone ──> Litchify (statique) ──> ce proxy ──> YouTube (flux audio)
```

## 1. Prérequis

- **Node 18+**
- **yt-dlp** : `pipx install yt-dlp` (ou `pip install -U yt-dlp`, ou le binaire
  depuis https://github.com/yt-dlp/yt-dlp/releases)
- Un endroit où le proxy tourne : un Raspberry Pi / mini-PC à la maison est idéal.

> ⚠️ **Ne le mets pas sur un VPS chez un hébergeur** : YouTube bloque les IP de
> datacenter (« Sign in to confirm you're not a bot »). Une IP résidentielle
> fonctionne. Pour y accéder depuis le téléphone hors de chez toi, utilise
> **Tailscale** (gratuit) ou un tunnel **Cloudflare Tunnel**.

## 2. Lancer

```bash
node proxy/server.mjs                 # écoute sur 0.0.0.0:8787
```

Variables utiles :

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PORT` | `8787` | port d'écoute |
| `HOST` | `0.0.0.0` | interface |
| `PROXY_TOKEN` | *(vide)* | si renseigné, exige `&token=…` dans l'URL |
| `YTDLP` | `yt-dlp` | chemin de l'exécutable |
| `PUBLIC_URL` | — | juste pour le message affiché au démarrage |

Test rapide :

```bash
curl -I "http://localhost:8787/audio?id=dQw4w9WgXcQ&itag=140"
# HTTP/1.1 200, content-type: audio/mp4, accept-ranges: bytes
curl -H "Range: bytes=0-1023" -o /dev/null -w "%{http_code}\n" \
     "http://localhost:8787/audio?id=dQw4w9WgXcQ&itag=140"
# 206
```

## 3. Brancher Litchify

Dans `config.js` :

```js
export const AUDIO_PROXY = "https://mon-proxy.exemple/audio?id={id}&itag={itag}";
```

`{id}` est remplacé par l'identifiant de la vidéo, `{itag}` par le format audio
(`140` = AAC 128 kb/s, `251` = Opus). Recharge l'app : l'iframe YouTube n'est
plus chargée du tout, et la musique tourne en arrière-plan.

> Le site doit être servi en **HTTPS** pour être installable/autonome sur
> téléphone ; le proxy aussi (Cloudflare Tunnel donne un `https://…` gratuit).
> Si le proxy est en HTTP local, ouvre-le via `http://` uniquement pour tester.

## 4. Avec Docker

```bash
docker build -t litchify-audio proxy
docker run -d --restart unless-stopped -p 8787:8787 \
  -e PROXY_TOKEN=un-secret litchify-audio
```

## 5. Dépannage

| Symptôme | Cause / solution |
| --- | --- |
| `flux indisponible` (502) | `yt-dlp` absent du PATH, ou YouTube demande une connexion : mets-le à jour (`yt-dlp -U`) et vérifie que l'IP n'est pas un datacenter. |
| Le son démarre puis s'arrête | `yt-dlp` renvoie une URL expirée : redémarre le proxy (le cache d'URL est de 3 h par défaut). |
| Rien ne joue sur iPhone | L'app et le proxy doivent être en HTTPS ; le flux doit autoriser `Range` (c'est le cas ici). |
| La barre de progression bloque | Le proxy ne relaie pas `Range` : vérifie que tu utilises bien `proxy/server.mjs`. |

## 6. Légalité

Ce proxy ne télécharge rien sur disque et ne réhéberge pas de catalogue : il
relaie un flux à la demande pour ton usage personnel. Extraire les flux YouTube
hors de son lecteur officiel va à l'encontre des conditions d'utilisation de
YouTube — garde ce proxy privé (token + Tailscale), et n'en fais pas un service
public.
