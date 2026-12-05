// 1) Clé YouTube Data API v3 (Google Cloud Console)
export const YT_KEY = "AIzaSyDMvNBvm0cynJ8BVdriJ9Nlr4viIcLomEk";
// 2) (Optionnel) Moteur audio SANS publicité et SANS iframe.
//    Renseigne un gabarit d'URL de flux audio contenant {id}, par exemple :
//      "https://ton-proxy.exemple.workers.dev/audio?id={id}&itag=140"
//      "https://pipedapi.kavin.rocks/streams/{id}"  (voir README, format dédié)
//    Tant que la valeur est vide, l'app utilise l'iframe YouTube.
//    Un flux audio direct supprime les pubs et permet la lecture écran verrouillé.
export const AUDIO_PROXY = "";
// 3) Config Firebase (Console Firebase > Paramètres du projet > Vos applications > Web)
export const FIREBASE = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  appId: ""
};
