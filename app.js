import {YT_KEY,FIREBASE,AUDIO_PROXY} from './config.js';
import {createAudioEngine,streamUrl} from './audio-engine.js';
import {GUARD_CONFIG,createGuard,stepGuard,guardSeek,markReload,resumePosition,noteEnded} from './player-guard.js';
/* Firebase est importé EN DIFFÉRÉ (uniquement si configuré) : les imports
   statiques gstatic bloquaient l'exécution du module, donc le montage du
   lecteur YouTube et le premier clic sur un titre. */

/* ---------- utilitaires ---------- */
const ic=n=>`<svg class="ic"><use href="#i-${n}"/></svg>`;
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=s=>{s=Math.floor(s||0);const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=String(s%60).padStart(2,'0');return h?`${h}:${String(m).padStart(2,'0')}:${x}`:`${m}:${x}`};
const iso=d=>{const m=/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(d||'');return m?(+m[1]||0)*3600+(+m[2]||0)*60+(+m[3]||0):0};
let tt;const toast=m=>{const t=$('#toast');t.textContent=m;t.classList.add('on');clearTimeout(tt);tt=setTimeout(()=>t.classList.remove('on'),2200)};
const T={},lists={},C={};
const reg=(n,a)=>{lists[n]=a;a.forEach(t=>T[t.id]=t);return a};
const cached=(k,f)=>C[k]||(C[k]=f().catch(e=>{delete C[k];throw e}));

/* ---------- données : localStorage + Firebase ---------- */
const LS='litchify:v1',blank=()=>({recents:[],favs:[],playlists:[],artists:[],searches:[]});
let S={...blank(),...JSON.parse(localStorage.getItem(LS)||'{}')},auth,db,uid,st_;
let FB=null,doc=null,setDoc=null;   // remplis par l'import différé de Firebase
function save(){localStorage.setItem(LS,JSON.stringify(S));clearTimeout(st_);if(db&&uid)st_=setTimeout(()=>setDoc(doc(db,'users',uid),S).catch(console.error),800)}
function authUI(u){const b=$('#auth');b.textContent=u&&!u.isAnonymous?`Déconnexion (${(u.displayName||u.email||'').split(' ')[0]})`:'Se connecter avec Google';b.onclick=()=>u&&!u.isAnonymous?(FB&&FB.signOut(auth)):(FB&&FB.signInWithPopup(auth,new FB.GoogleAuthProvider()).catch(e=>toast(e.message)))}
if(FIREBASE.apiKey)(async()=>{try{
  const app=(await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js')).initializeApp(FIREBASE);
  FB=await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js');
  const F=await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js');
  doc=F.doc;setDoc=F.setDoc;
  auth=FB.getAuth(app);db=F.getFirestore(app);
  FB.onAuthStateChanged(auth,async u=>{
    if(!u)return FB.signInAnonymously(auth).catch(console.error);
    uid=u.uid;authUI(u);
    try{const s=await F.getDoc(doc(db,'users',uid));if(s.exists()){S={...blank(),...s.data()};localStorage.setItem(LS,JSON.stringify(S))}else save()}catch(e){console.error(e);toast('Firebase : '+e.code)}
    route();
  });
}catch(e){console.warn('Firebase indisponible',e)}})();
else{$('#auth').textContent='Mode local (Firebase non configuré)';$('#auth').disabled=true}

/* ---------- API YouTube Data v3 ---------- */
async function api(p,q){
  if(!YT_KEY||/VOTRE/.test(YT_KEY))throw new Error('Clé API YouTube manquante : renseigne-la dans config.js');
  const r=await fetch('https://www.googleapis.com/youtube/v3/'+p+'?'+new URLSearchParams({...q,key:YT_KEY})),j=await r.json();
  if(!r.ok)throw new Error(j.error?.message||'Erreur API YouTube');return j}
const mapV=v=>{const s=v.snippet,live=s.liveBroadcastContent==='live',t={id:v.id,t:s.title,a:s.channelTitle.replace(/ - Topic$/,''),th:(s.thumbnails.high||s.thumbnails.medium||s.thumbnails.default).url,d:live?0:iso(v.contentDetails?.duration),...(live?{live:true}:{})};T[t.id]=t;return t};
const vids=async ids=>ids.length?(await api('videos',{part:'snippet,contentDetails,status',id:ids.join(',')})).items.filter(v=>v.status?.embeddable).map(mapV):[];
const searchTracks=async q=>vids((await api('search',{part:'snippet',type:'video',videoCategoryId:'10',videoEmbeddable:'true',maxResults:20,q})).items.map(i=>i.id?.videoId).filter(Boolean));
const searchOther=async(q,type)=>(await api('search',{part:'snippet',type,maxResults:16,q})).items;
const plItems=async id=>vids((await api('playlistItems',{part:'contentDetails',playlistId:id,maxResults:50})).items.map(i=>i.contentDetails.videoId));
const chanTop=async id=>vids((await api('search',{part:'snippet',type:'video',channelId:id,order:'viewCount',videoEmbeddable:'true',maxResults:25})).items.map(i=>i.id?.videoId).filter(Boolean));

/* ---------- lecteur : moteur YouTube invisible (nocookie + secours) et filtrage silencieux ---------- */
const YT_HOSTS=['https://www.youtube-nocookie.com','https://www.youtube.com'];
const isIOS=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
let P,ready=false,hostIdx=0,hostFallbackTried=false,readyTimer=null;
let Q=[],qi=-1,shuf=false,rep=0,drag=false,npdrag=false,currentId='';
/* Anti-pub : on démarre TOUJOURS muet, même sur iPhone.
   L'ancien mode « directAudio » (démarrage non muet sur iOS) laissait passer
   toutes les pré-rolls avec le son : c'est la cause n°1 des pubs audibles sur
   téléphone. Le son n'est rendu qu'après vérification par le garde, puis un
   geste utilisateur si Safari bloque l'unMute asynchrone. */
let directAudio=false,userPaused=false;
let guard=createGuard(0,0,{startMuted:true});
/* Détecteurs neutralisés quand la page est cachée (l'OS bride setInterval). */
const BG_CONFIG={...GUARD_CONFIG,freezeAdMs:1e9,seekLockMs:1e9,seekLockGraceMs:1e9,startMissedMs:1e9};
let appliedMute=null,muteCmdAt=0,unmuteAttemptAt=0,unmuteRetries=0,uiTick=0,errStreak=0,loadSeq=0;
const curVol=()=>+($('#volr')?.value??80);
/* Diagnostic discret (console uniquement) : ?debug=1 affiche chaque décision du filtre. */
const debugAd=/[?&]debug=1\b/.test(location.search);
let adLog=0;
const logAd=(...a)=>{if(debugAd&&adLog++<120)console.info('%c[anti-pub]','color:#ffd60a',...a)};
/* Durées de morceaux déjà confirmées (localStorage) : permet de reconnaître une pub
   de 30 s pour un morceau qui dure 3 min, même si la durée API est absente. */
const DURKEY='litchify:durs';
let realDurs={};
try{realDurs=JSON.parse(localStorage.getItem(DURKEY)||'{}')||{}}catch{realDurs={}}
function rememberDur(t,d){if(!t?.id||!(d>0))return;if(realDurs[t.id]&&Math.abs(realDurs[t.id]-d)<4)return;realDurs[t.id]=Math.round(d*10)/10;const keys=Object.keys(realDurs);if(keys.length>400)keys.slice(0,keys.length-400).forEach(k=>delete realDurs[k]);try{localStorage.setItem(DURKEY,JSON.stringify(realDurs))}catch{}}
const setPlayIcons=playing=>{const h=ic(playing?'pause':'play');$('#play').innerHTML=h;const b=$('#npplay');if(b)b.innerHTML=h};
const setLoading=on=>{['#play','#npplay'].forEach(s=>$(s)?.classList.toggle('loading',on))};
const setText=(sel,v)=>{const e=$(sel);if(e&&e.textContent!==v)e.textContent=v};
const isPlayerMuted=()=>{try{return typeof P?.isMuted==='function'?P.isMuted():null}catch{return null}};
function applyMute(m,force=false,now=performance.now(),playing=false,fromUser=false){
  if(!ready||!P||typeof P.mute!=='function')return;
  const real=isPlayerMuted();
  if(m){
    /* Double silence (mute + volume 0) : YouTube peut se dé-muter de l'intérieur
       de l'iframe pendant une pub (voir ivLyrics PR #129). On re-mute dès que
       isMuted() repasse à false, sans attendre 250 ms (fuite audible). */
    if(force||appliedMute!==true||(real===false&&now-muteCmdAt>=80)){
      appliedMute=true;muteCmdAt=now;unmuteAttemptAt=0;unmuteRetries=0;
      try{P.mute();P.setVolume(0)}catch{}
    }
    return;
  }
  const switching=force||appliedMute!==false;
  const needRetry=!switching&&playing&&real===true&&now-unmuteAttemptAt>=350&&unmuteRetries<3;
  if(switching||needRetry){
    appliedMute=false;
    unmuteAttemptAt=fromUser?0:now;
    unmuteRetries=switching?0:unmuteRetries+1;
    try{P.unMute();P.setVolume(curVol())}catch{}
  }
}
const videoIdOf=u=>{try{return u?new URL(u).searchParams.get('v')||'':''}catch{return ''}};
function getLoadedVideoId(vd){
  // getVideoData() n'est pas documenté et peut manquer ou mentir : getVideoUrl()
  // reste la source officielle. Les implémentations ne remplacent pas toujours
  // l'URL pendant une pub, mais quand elles le font, c'est le signal le plus sûr
  // (cas d'une pub dont l'horloge avance comme si c'était le morceau).
  const urlId=videoIdOf(P.getVideoUrl?.()||'');
  if(vd?.video_id)return vd.video_id;
  return urlId;
}
/* Diagnostic d'activité de l'iframe (cross-origin) : pendant une pub, le rendu
   de l'iframe reste actif même son coupé. On mesure le débit réel de rAF dans
   l'iframe ; un débit qui s'effondre (<8 img/s sur 3 s) alors que l'API ne signale
   rien est un indice de pub. (Sans effet si le navigateur refroidit l'iframe.) */
let iframeRafCount=0,iframeRafAt=0,iframeBusy=false,iframeLowStreak=0;
function probeIframeActivity(){
  if(!ready)return;
  /* Onglet caché : le rAF est étranglé par l'OS (0 img/s) même pour la musique.
     Ne pas en déduire une pub, sinon on coupe la musique en arrière-plan. */
  if(document.hidden){iframeBusy=false;return}
  const win=P?.getIframe?.()?.contentWindow;
  if(!win||typeof win.requestAnimationFrame!=='function')return;
  if(!iframeRafAt){iframeRafAt=performance.now();iframeRafCount=0;}
  try{
    for(let i=0;i<4;i++)win.requestAnimationFrame(()=>{iframeRafCount++});
  }catch{}
  const dt=performance.now()-iframeRafAt;
  if(dt>=1000){
    /* Seuil volontairement très bas et confirmé sur 3 fenêtres : un téléphone
       en économie d'énergie bride le rAF de l'iframe sans qu'il y ait de pub.
       Un vrai rendu de pub tourne à bien plus de 8 img/s. */
    const low=iframeRafCount/dt<8;
    iframeLowStreak=low?iframeLowStreak+1:0;
    iframeBusy=iframeLowStreak>=3;
    iframeRafCount=0;iframeRafAt=performance.now();
  }
}
function readSample(){
  const t=Q[qi];if(!t)return null;
  let vd={},st=-1,d=0,c=0;
  try{vd=P.getVideoData?.()||{}}catch{}
  try{st=P.getPlayerState();d=P.getDuration()||0;c=P.getCurrentTime()||0}catch{}
  // Signaux internes du player, utilisés par de vrais lecteurs pour repérer les pubs :
  // getAdState() et playerInfo.progressState.allowSeeking (verrouillé pendant une pub).
  let adState=0,seekLocked=null;
  try{if(typeof P.getAdState==='function')adState=Number(P.getAdState())||0}catch{}
  try{
    const ps=P.playerInfo?.progressState;
    if(ps&&typeof ps.allowSeeking==='boolean')seekLocked=ps.allowSeeking;
    else if(typeof P.getAllowSeeking==='function')seekLocked=Boolean(P.getAllowSeeking());
  }catch{}
  return{state:st,duration:d,currentTime:c,videoId:getLoadedVideoId(vd),urlId:videoIdOf(P.getVideoUrl?.()||''),expectedId:t.id,expectedDur:t.d||0,isAd:Boolean(vd.isAd)||adState===1,adState,seekLocked,silent:iframeBusy,isLive:Boolean(t.live)};
}
function updateProgress(r){
  const t=Q[qi];if(!t)return;
  const d=r.duration||t.d||0,c=Math.max(0,Math.min(r.displayTime||0,d||Infinity)),pct=d?c/d*100:0;
  if(!drag){$('#seek').value=pct;setText('#cur',fmt(c))}
  setText('#dur',fmt(d));
  if(!$('#np').hidden){if(!npdrag)$('#npseek').value=pct;setText('#npcur',fmt(c));setText('#npdur',fmt(d))}
  if(r.verified&&!r.ad&&d>0&&!t.live&&'mediaSession' in navigator&&navigator.mediaSession.setPositionState){
    try{navigator.mediaSession.setPositionState({duration:d,playbackRate:1,position:Math.min(c,d)})}catch{}
  }
}
/* Fin de morceau différée : les pubs post-roll (YouTube bascule alors en PLAYING
   puis éventuellement en ENDED) ne doivent ni couper la musique ni sauter le titre. */
let endTimer=null,endSeq=0;
function markEnded(now){
  clearTimeout(endTimer);
  const seq=++endSeq;
  endTimer=setTimeout(()=>settleEnded(seq),Math.max(250,GUARD_CONFIG.postAdConfirmMs+150));
}
function settleEnded(seq){
  if(seq!==endSeq||!ready||!Q[qi])return;
  const st=P?.getPlayerState?.();
  if(st===1||st===3)return;                 // une lecture (pub ou musique) a repris : pas la fin
  const now=performance.now();
  const recentAd=guard.adActive||(now-guard.lastAdAt<GUARD_CONFIG.postAdWindowMs);
  if(recentAd&&guard.reloads<GUARD_CONFIG.maxReloads){
    // Une pub a été jouée en fin de morceau : on revient proprement au titre
    // (reprise muette) et on laisse la vraie fin suivre, sans sauter de piste.
    logAd('pub de fin de morceau, reprise du titre');
    reloadBypass();
    return;
  }
  if(!guard.verified&&guard.lastAdAt===-Infinity)return;  // le lecteur n'a jamais démarré
  if(st!==0)return;                         // ni fin ni relecture : on ne touche à rien
  if(rep===2){guardSeek(guard,0,now,false);try{P.seekTo(0,true);P.playVideo()}catch{}}
  else next(true);
}
let lastRate=1;
function tickGuard(){
  if(!ready||!P||!Q[qi]||typeof P.getDuration!=='function')return;
  probeIframeActivity();
  const s=readSample();if(!s)return;
  const now=performance.now(),r=stepGuard(guard,s,now,document.hidden?BG_CONFIG:GUARD_CONFIG);
  if(s.state===1){endSeq++;clearTimeout(endTimer)}   // une lecture reprend : ce n'était pas la fin
  if(r.justBlocked)logAd('pub détectée',guard.adKind,'durée lecteur',s.duration.toFixed(1),'durée morceau',(guard.realDur||s.expectedDur||0).toFixed(1));
  if(r.justUnmuted)logAd('musique confirmée, son rétabli', {dur:guard.realDur});
  if(r.verified&&guard.realDur>0)rememberDur(Q[qi],guard.realDur);
  applyMute(r.muted,false,now,s.state===1,false);
  /* Pendant une pub : on accélère à 16x pour la brûler vite (technique des
     bloqueurs d'ads), puis on revient à 1x dès la musique confirmée. */
  const wantRate=r.ad?16:1;
  if(wantRate!==lastRate&&typeof P.setPlaybackRate==='function'){
    lastRate=wantRate;try{P.setPlaybackRate(wantRate)}catch{}
  }
  if(r.action?.type==='seek-end'){
    try{P.seekTo(r.action.to,true)}catch{}
  }else if(r.action?.type==='reload'){
    applyMute(true,true,now,false,false);
    lastRate=1;try{P.setPlaybackRate(1)}catch{}
    try{P.loadVideoById({videoId:s.expectedId,startSeconds:r.action.start})}catch{}
  }
  setLoading(s.state===3||r.ad||(s.state===1&&r.muted));
  if(s.state===1&&!r.ad&&!r.muted)setPlayIcons(true);
  // Vérification silencieuse toutes les 80 ms ; rafraîchissement du DOM à ~6 Hz
  if(++uiTick%2===0||r.justBlocked||r.justUnmuted||r.action)updateProgress(r);
}
function reloadBypass(){
  if(!ready||!Q[qi])return;
  endSeq++;clearTimeout(endTimer);
  const now=performance.now(),start=markReload(guard,resumePosition(guard,Q[qi].d),now);
  applyMute(true,true,now,false,false);
  lastRate=1;try{P.setPlaybackRate(1)}catch{}
  try{P.loadVideoById({videoId:Q[qi].id,startSeconds:start})}catch{}
}
function patchIframe(){
  try{
    const f=P?.getIframe?.();if(!f)return;
    f.setAttribute('allow','accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
    f.setAttribute('referrerpolicy','strict-origin-when-cross-origin');
    f.setAttribute('tabindex','-1');
    f.setAttribute('aria-hidden','true');
  }catch{}
}
function switchHost(nextIdx){
  clearTimeout(readyTimer);
  hostIdx=nextIdx;ready=false;appliedMute=null;
  if(Q[qi])setLoading(true);
  try{P?.destroy?.()}catch{}
  P=null;
  const wrap=$('#vid');if(wrap)wrap.innerHTML='<div id="yt"></div>';
  mountPlayer();
}
function mountPlayer(){
  if(!window.YT?.Player||P)return;   // P : jamais deux players (API prête avant le module)
  clearTimeout(readyTimer);
  const pv={controls:0,rel:0,fs:0,iv_load_policy:3,disablekb:1,cc_load_policy:0,playsinline:1,hl:'fr',mute:1};
  if(location.protocol==='http:'||location.protocol==='https:')pv.origin=location.origin;
  const myHost=hostIdx;
  P=new YT.Player('yt',{host:YT_HOSTS[myHost],width:'200',height:'200',playerVars:pv,events:{
    onReady:()=>{
      if(myHost!==hostIdx)return;
      clearTimeout(readyTimer);ready=true;patchIframe();
      /* Démarrage muet au niveau player (mute:1) : aucune pub audible avant
         même la première vérification du garde. */
      try{P.mute();P.setVolume(0)}catch{}
      applyMute(true,true,performance.now(),false,true);
      if(Q[qi]){
        const start=guard.startAt;
        try{P.loadVideoById(start>0?{videoId:Q[qi].id,startSeconds:start}:Q[qi].id)}catch{}
      }
    },
    onStateChange:e=>{
      if(myHost!==hostIdx)return;
      handlePlayerState(e.data);
    },
    onAutoplayBlocked:()=>{
      if(myHost!==hostIdx)return;
      handleAutoplayBlocked();
    },
    onError:e=>{
      if(myHost!==hostIdx)return;
      handlePlayerError(e?.data);
    }}});
  patchIframe();
  if(myHost===0&&!hostFallbackTried){
    readyTimer=setTimeout(()=>{if(!ready&&hostIdx===0){hostFallbackTried=true;switchHost(1)}},6000);
  }
}
window.onYouTubeIframeAPIReady=mountPlayer;

/* ---------- état du lecteur, commun à l'iframe YouTube et au moteur audio ---------- */
function handlePlayerState(st){
  const now=performance.now();
  /* Coupe immédiate dès que PLAYING démarre sans musique confirmée :
     ne pas attendre le prochain tick (80 ms) pendant lequel la pub sonne. */
  if(st===1&&!guard.verified)applyMute(true,true,now,false,false);
  // Si le navigateur met en pause juste après un unMute() asynchrone (Safari),
  // on reste muet et on demande un geste utilisateur pour rendre le son.
  if(st===2&&!userPaused&&!guard.adActive&&unmuteAttemptAt&&now-unmuteAttemptAt<900){
    unmuteAttemptAt=0;setLoading(false);setPlayIcons(false);
    toast('Appuie sur Lecture pour activer le son');
    return;
  }
  setPlayIcons(st===1);
  if(st===2||st===-1||st===5)setLoading(false);
  if(st===3)setLoading(true);
  if('mediaSession' in navigator)navigator.mediaSession.playbackState=st===1?'playing':'paused';
  if(st===1)errStreak=0;
  if(st===0){
    if(!Q.length||!guard.sawTransition)return;
    setLoading(false);
    // YouTube enchaîne très souvent une pub APRÈS le morceau (post-roll) en
    // ré-affichant l'état PLAYING : on ne saute donc pas le titre tout de suite.
    // On attend quelques instants ; si une lecture reprend, ce n'est pas la fin.
    // Le morceau ne se termine vraiment qu'une fois la pub passée en silence
    // (voir settleEnded()).
    noteEnded(guard,now,P.getDuration?.()||Q[qi]?.d||0);
    markEnded(now);
    return;
  }
  tickGuard();
}
let autoplayToastAt=0;
function handleAutoplayBlocked(){
  /* Autoplay bloqué : on reste muet (anti-pub) et on attend le geste.
     Un seul message toutes les 8 s (le chien de garde d'arrière-plan réessaie). */
  unmuteAttemptAt=0;setLoading(false);setPlayIcons(false);
  const now=performance.now();
  if(now-autoplayToastAt<8000)return;
  autoplayToastAt=now;
  toast('Appuie sur Lecture pour lancer la musique');
}
function handlePlayerError(code){
  setLoading(false);
  if(!usingAudio){
    if((code===153||code===5)&&hostIdx===0&&!hostFallbackTried){
      hostFallbackTried=true;switchHost(1);return;
    }
  }
  if(!Q.length)return;
  if(code===153){setPlayIcons(false);toast('Lecteur YouTube bloqué (erreur 153)');return}
  if(++errStreak>=Q.length){setPlayIcons(false);toast('Aucun titre lisible dans cette liste');return}
  toast('Vidéo non lisible, titre suivant');next(true);
}

/* ---------- moteur audio sans pub (optionnel, voir AUDIO_PROXY) ---------- */
let usingAudio=false;
function mountAudioEngine(){
  if(usingAudio)return;
  usingAudio=true;hostIdx=-1;
  const el=document.getElementById('aud')||Object.assign(document.createElement('audio'),{id:'aud'});
  el.setAttribute('playsinline','');
  el.setAttribute('preload','auto');
  if(!el.isConnected)document.body.append(el);
  P=createAudioEngine({
    el,
    urlFor:id=>streamUrl(AUDIO_PROXY,id),
    onState:st=>{if(usingAudio)handlePlayerState(st)},
    onAutoplayBlocked:()=>handleAutoplayBlocked(),
  });
  ready=true;
  try{P.mute();P.setVolume(0)}catch{}
  applyMute(true,true,performance.now(),false,true);
  if(Q[qi]){
    const start=guard.startAt;
    try{P.loadVideoById(start>0?{videoId:Q[qi].id,startSeconds:start}:Q[qi].id)}catch{}
  }
}
function injectYTApi(){
  const s=Object.assign(document.createElement('script'),{src:'https://www.youtube.com/iframe_api'});
  s.onerror=()=>toast('Impossible de charger le lecteur YouTube');
  document.head.append(s);
}
if(AUDIO_PROXY)mountAudioEngine();
else if(window.YT?.Player)mountPlayer();
else{
  /* index.html précharge l'API (drapeau __ytTag) en parallèle du module : le
     lecteur démarre dès que l'API est prête, même pour un premier clic très
     rapide. Repli si la page ne le fait pas ou si ce premier essai a échoué. */
  window.__ytFailed=()=>{if(P||usingAudio||window.__ytRetried)return;window.__ytRetried=1;injectYTApi()};
  if(!window.__ytTag||window.__ytApiFailed)window.__ytFailed();
}
const isFav=id=>S.favs.some(x=>x.id===id);
const favnow=()=>{const t=Q[qi],on=!!t&&isFav(t.id),b=$('#favnow');b.innerHTML=ic(on?'hearton':'heart');b.classList.toggle('on',on);const nb=$('#npfav');if(nb){nb.innerHTML=ic(on?'hearton':'heart');nb.classList.toggle('on',on)}};
const syncCurRows=()=>{const id=Q[qi]?.id;document.querySelectorAll('.row[data-act="play"]').forEach(el=>{const l=lists[el.dataset.l];el.classList.toggle('cur',!!id&&l?.[+el.dataset.i]?.id===id)})};
function playList(l,i){if(!l.length)return;errStreak=0;Q=l.slice();qi=i;load()}
function load(){
  const t=Q[qi];if(!t)return;
  const prevId=currentId&&currentId!==t.id?currentId:'';
  currentId=t.id;
  loadSeq++;endSeq++;clearTimeout(typeof endTimer!=='undefined'?endTimer:0);
  userPaused=false;unmuteAttemptAt=0;unmuteRetries=0;
  const now=performance.now();
  // Toujours muet au chargement (pub pré-roll comprise) : le son revient quand
  // le garde a confirmé la vraie piste, sur tous les appareils.
  guard=createGuard(now,0,{startMuted:true,prevVideoId:prevId,isLive:!!t.live});
  guard.realDur=realDurs[t.id]||0;    // avance la protection anti-pub dès le 1er démarrage
  guard.endedAt=0;
  lastRate=1;try{P?.setPlaybackRate?.(1)}catch{}
  /* Sonde d'activité de l'iframe remise à zéro à chaque titre : sinon un rAF
     ralenti sur le titre précédent (économie d'énergie) garderait le nouveau
     titre « silencieux » et retarderait encore plus le démarrage du son. */
  iframeRafCount=0;iframeRafAt=0;iframeBusy=false;iframeLowStreak=0;
  applyMute(true,true,now,false,true);
  $('#vid').classList.add('on');document.body.classList.add('has');
  $('#cov').src=t.th;$('#cov').hidden=false;$('#tt').textContent=t.t;$('#ar').textContent=t.a;document.title=t.t+' · LITCHIFY';
  const nc=$('#npcov');if(nc){nc.src=t.th;$('#npbgimg').src=t.th;$('#nptt').textContent=t.t;$('#npar').textContent=t.a;$('#npdur').textContent=fmt(t.d);$('#npcur').textContent='0:00';$('#npseek').value=0}
  $('#seek').value=0;$('#cur').textContent='0:00';$('#dur').textContent=fmt(t.d);setPlayIcons(false);setLoading(true);
  if(ready){try{P.loadVideoById(t.id)}catch{}}
  if(!t.d&&!t.live){ // durée absente (anciens favoris/historique) : on la récupère en arrière-plan
    const id=t.id;
    vids([id]).then(([v])=>{if(!v)return;if(v.live){t.live=true;if(Q[qi]?.id===id)guard.isLive=true}else if(v.d){t.d=v.d;if(Q[qi]?.id===id){setText('#dur',fmt(v.d));setText('#npdur',fmt(v.d))}}}).catch(()=>{});
  }
  S.recents=[t,...S.recents.filter(x=>x.id!==t.id)].slice(0,100);save();favnow();syncCurRows();
  if('mediaSession' in navigator){navigator.mediaSession.metadata=new MediaMetadata({title:t.t,artist:t.a,artwork:[{src:t.th}]})}
}
function next(auto){
  if(!Q.length)return;
  if(shuf&&Q.length>1){let n;do n=Math.random()*Q.length|0;while(n===qi);qi=n}
  else{qi++;if(qi>=Q.length){if(rep===1||!auto)qi=0;else{qi=Q.length-1;setLoading(false);setPlayIcons(false);return}}}
  load()}
function prev(){if(!Q.length)return;if(ready&&guard.verified&&!guard.adActive&&guard.lastGoodTime>3)return seekSec(0);qi=Math.max(0,qi-1);load()}
const toggle=()=>{
  if(!ready||!Q.length)return;
  const st=P.getPlayerState();
  if(st===1){
    if(guard.verified&&!guard.muted&&isPlayerMuted()===true){applyMute(false,true,performance.now(),true,true);return}
    userPaused=true;P.pauseVideo();
  }else{
    userPaused=false;
    if(!guard.adActive){
      if(guard.verified&&!guard.muted)applyMute(false,true,performance.now(),false,true);
    }
    P.playVideo();
  }
};
const openNP=()=>{if(!Q[qi])return;$('#np').hidden=false};
const closeNP=()=>{$('#np').hidden=true};
function seekSec(target){
  if(!ready||!Q[qi])return;
  const d=guard.realDur||Q[qi].d||(!guard.adActive?P.getDuration():0)||0;
  const to=Math.max(0,d?Math.min(target,d-0.2):target);
  const cancelAd=guard.adActive;
  const now=performance.now();
  guardSeek(guard,to,now,cancelAd);
  if(cancelAd){
    // Pendant une pub : recharge le titre à la position choisie (compté comme
    // contournement pour que le moteur ne boucle pas).
    const start=markReload(guard,to,now);
    applyMute(guard.muted,true,now,false,true);
    try{P.loadVideoById({videoId:Q[qi].id,startSeconds:start})}catch{}
  }else{
    try{P.seekTo(to,true)}catch{}
    updateProgress({duration:d,displayTime:to,verified:guard.verified,ad:false});
  }
}
const seekPct=pct=>{const d=guard.realDur||Q[qi]?.d||(ready&&!guard.adActive?P.getDuration():0)||0;if(d)seekSec(d*pct/100)};
const setVol=v=>{
  $('#volr').value=v;const n=$('#npvolr');if(n)n.value=v;
  if(!ready||guard.adActive||guard.muted)return;
  try{if(v>0)applyMute(false,true,performance.now(),false,true);P.setVolume(v)}catch{}
};
$('#play').onclick=toggle;$('#next').onclick=()=>next();$('#prev').onclick=prev;
$('#shuf').onclick=e=>{shuf=!shuf;e.currentTarget.classList.toggle('on',shuf);$('#npshuf')?.classList.toggle('on',shuf)};
$('#rep').onclick=e=>{rep=(rep+1)%3;const h=ic(rep===2?'repeat1':'repeat');e.currentTarget.innerHTML=h;e.currentTarget.classList.toggle('on',rep>0);const b=$('#nprep');if(b){b.innerHTML=h;b.classList.toggle('on',rep>0)}};
$('#volr').oninput=e=>setVol(+e.target.value);
$('#seek').oninput=()=>drag=true;
$('#seek').onchange=e=>{drag=false;seekPct(+e.target.value)};
/* Écran "Lecture en cours" : mêmes commandes que la barre, en grand */
$('#npplay').onclick=toggle;$('#npnext').onclick=()=>next();$('#npprev').onclick=prev;
$('#npshuf').onclick=e=>{shuf=!shuf;e.currentTarget.classList.toggle('on',shuf);$('#shuf').classList.toggle('on',shuf)};
$('#nprep').onclick=e=>{rep=(rep+1)%3;const h=ic(rep===2?'repeat1':'repeat');e.currentTarget.innerHTML=h;e.currentTarget.classList.toggle('on',rep>0);const b=$('#rep');b.innerHTML=h;b.classList.toggle('on',rep>0)};
$('#npvolr').oninput=e=>setVol(+e.target.value);
$('#npseek').oninput=()=>npdrag=true;
$('#npseek').onchange=e=>{npdrag=false;seekPct(+e.target.value)};
$('#npfav').onclick=()=>{if(Q[qi]){tog(Q[qi]);favnow()}};
$('#npclose').onclick=closeNP;
$('#expand').onclick=openNP;$('#cov').onclick=openNP;
document.querySelector('.now .txt')?.addEventListener('click',openNP);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!$('#np').hidden)closeNP();
  if(e.code==='Space'&&Q.length&&!/INPUT|TEXTAREA|BUTTON|A/.test(document.activeElement?.tagName||'')){e.preventDefault();toggle()}
});
setInterval(tickGuard,80);

/* ---------- lecture en arrière-plan (téléphone) ----------
   Deux causes distinctes ont été identifiées (issues GitHub nakout-radio#25,
   Schengatto/youtube-player, PlayerYT) :
   1. l'OS suspend/bride l'onglet caché → nos timers ralentissent et le garde
      anti-pub croyait à une horloge figée (donc pub) et coupait/rechargeait.
   2. l'écran se verrouille → l'iframe YouTube est suspendue par le navigateur.
   Correctifs : détecteurs insensibles au throttling quand la page est cachée,
   Screen Wake Lock pendant la lecture, et reprise automatique au retour. */
let wasPlayingBeforeHide=false,wakeSentinel=null,wakeWanted=false;
async function keepScreenAwake(on){
  wakeWanted=!!on;
  try{
    if(!('wakeLock' in navigator))return;
    if(on){
      if(wakeSentinel||document.hidden)return;
      wakeSentinel=await navigator.wakeLock.request('screen');
      wakeSentinel.addEventListener?.('release',()=>{wakeSentinel=null});
    }else if(wakeSentinel){
      const s=wakeSentinel;wakeSentinel=null;await s.release?.();
    }
  }catch{}
}
/* Au retour au premier plan : si l'OS avait mis le lecteur en pause, on
   reprend là où le morceau en était (le son reste géré par le garde). */
function resumeAfterHide(){
  if(!ready||!P||!Q[qi])return;
  let st=-1;try{st=P.getPlayerState()}catch{}
  if(userPaused)return;
  if(st===1)return;
  if(st===0){
    /* Le morceau s'est terminé pendant la veille : on enchaîne, on ne rejoue pas. */
    const d=guard.realDur||Q[qi].d||0,t=guard.lastGoodTime||0;
    if(d>0&&t>=d-4){next(true);return}
  }
  if(st===2||st===5||st===-1||st===0){
    try{
      const d=guard.realDur||Q[qi].d||0;
      const t=guard.lastGoodTime||0;
      if(d&&t>0&&t<d-2)P.seekTo(t,true);
      P.playVideo();
    }catch{}
  }
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
    wasPlayingBeforeHide=!!(ready&&P&&(P.getPlayerState?.()===1));
    /* Les wake locks sont libérés automatiquement quand la page est cachée ;
       on garde l'intention pour les redemander au retour. */
    wakeSentinel=null;
    return;
  }
  if(wakeWanted)keepScreenAwake(true);
  if(wasPlayingBeforeHide)resumeAfterHide();
});
/* Sécurité supplémentaire sur mobile : refuser la mise en veille pendant la
   lecture (utile quand l'utilisateur pose le téléphone sans le verrouiller). */
setInterval(()=>{
  const playing=ready&&P&&P.getPlayerState?.()===1;
  if(playing!==wakeWanted)keepScreenAwake(playing);
},4000);
/* Chien de garde d'arrière-plan : certains navigateurs Android mettent
   l'iframe en pause au verrouillage ou au changement d'app. Tant que
   l'utilisateur n'a pas mis en pause, on relance (le son reste piloté par le
   garde anti-pub : aucune pub ne devient audible). */
setInterval(()=>{
  if(!document.hidden||!ready||!P||!Q[qi]||userPaused||guard.adActive)return;
  let st=-1;try{st=P.getPlayerState()}catch{return}
  if(st===1||st===3)return;
  try{P.playVideo()}catch{}
},1500);

if('mediaSession' in navigator){const m=navigator.mediaSession;[['play',()=>{if(!ready)return;userPaused=false;if(!guard.adActive&&guard.verified&&!guard.muted)applyMute(false,true,performance.now(),false,true);P.playVideo()}],['pause',()=>{if(!ready)return;userPaused=true;P.pauseVideo()}],['nexttrack',()=>next()],['previoustrack',prev],['seekto',e=>{if(e.seekTime!=null)seekSec(e.seekTime)}]].forEach(([a,f])=>{try{m.setActionHandler(a,f)}catch{}})}
new ResizeObserver(()=>document.documentElement.style.setProperty('--bh',$('#bar').offsetHeight+($('#tabs').offsetHeight||0)+12+'px')).observe($('#bar'));

/* ---------- composants ---------- */
const row=(t,i,n,x)=>`<div class="row${Q[qi]?.id===t.id?' cur':''}" data-act="play" data-l="${n}" data-i="${i}"><img loading="lazy" src="${esc(t.th)}" alt=""><div class="m"><b>${esc(t.t)}</b><a data-act="art" data-n="${esc(t.a)}">${esc(t.a)}</a></div><span class="d">${t.d?fmt(t.d):''}</span><button data-act="fav" data-id="${t.id}" class="${isFav(t.id)?'on':''}" aria-label="Favori">${ic(isFav(t.id)?'hearton':'heart')}</button><button data-act="add" data-id="${t.id}" aria-label="Ajouter à une playlist">${ic('plus')}</button>${x?x(t):''}</div>`;
const rows=(l,n,x)=>l.length?`<div class="list">${l.map((t,i)=>row(t,i,n,x)).join('')}</div>`:'';
const grid=(l,n)=>l.length?`<div class="grid">${l.map((t,i)=>`<div class="card" data-act="play" data-l="${n}" data-i="${i}"><div class="img"><img loading="lazy" src="${esc(t.th)}" alt=""><i>${ic('play')}</i></div><b>${esc(t.t)}</b><small>${esc(t.a)}</small></div>`).join('')}</div>`:'';
const pcards=(items,type)=>`<div class="grid">${items.map(i=>{const s=i.snippet,ch=type==='channel';return`<div class="card ${type}" data-act="${ch?'chan':'ypl'}" data-id="${ch?i.id.channelId:i.id.playlistId}" data-n="${esc(s.title)}"><div class="img"><img loading="lazy" src="${esc((s.thumbnails.high||s.thumbnails.medium).url)}" alt=""><i>${ic('play')}</i></div><b>${esc(s.title)}</b><small>${ch?'Artiste':esc(s.channelTitle)}</small></div>`}).join('')}</div>`;
const empty=m=>`<p class="empty">${m}</p>`;
const sec=(h,b)=>`<section><h2>${h}</h2>${b}</section>`;
const searchChips=()=>S.searches.map(q=>`<button class="chip" data-act="art" data-n="${esc(q)}">${esc(q)}</button>`).join('');
const artChips=()=>S.artists.map(a=>`<span class="chip"><a data-act="${a.id?'chan':'art'}" data-id="${a.id}" data-n="${esc(a.n)}">${esc(a.n)}</a><button data-act="artrm" data-n="${esc(a.n)}" aria-label="Retirer">${ic('close')}</button></span>`).join('');
const side=()=>$('#sidepl').innerHTML=S.playlists.map(p=>`<a href="#/playlist/${p.id}">${esc(p.name)}</a>`).join('')||'<p class="empty" style="padding:8px 12px;font-size:13px">Aucune playlist</p>';

/* ---------- vues ---------- */
let rt=0,st='video',cq='';
async function home(r){
  $('#view').innerHTML=`<h1>${new Date().getHours()<18?'Bonjour':'Bonsoir'}</h1>`
  +sec('Écoutés récemment',grid(reg('rec',S.recents.slice(0,12)),'rec')||empty('Tes écoutes apparaîtront ici.'))
  +`<div id="pop">${sec('Titres populaires',empty('Chargement…'))}</div><div id="rpl">${sec('Playlists recommandées',empty('Chargement…'))}</div>`
  +sec('Derniers artistes recherchés',searchChips()||empty('Fais une recherche pour la retrouver ici.'))
  +sec('Favoris',grid(reg('fav',S.favs.slice(0,12)),'fav')||empty('Ajoute un titre aux favoris avec l’icône cœur.'));
  const [a,b]=await Promise.allSettled([
    cached('pop',async()=>(await api('videos',{part:'snippet,contentDetails,status',chart:'mostPopular',videoCategoryId:'10',regionCode:'FR',maxResults:20})).items.filter(v=>v.status?.embeddable).map(mapV)),
    cached('rpl',()=>searchOther('top hits playlist','playlist'))]);
  if(r!==rt)return;
  $('#pop').innerHTML=sec('Titres populaires',a.status==='fulfilled'?grid(reg('pop',a.value.slice(0,12)),'pop'):`<p class="empty err">${esc(a.reason.message)}</p>`);
  $('#rpl').innerHTML=sec('Playlists recommandées',b.status==='fulfilled'?pcards(b.value,'playlist'):`<p class="empty err">${esc(b.reason.message)}</p>`);
}
async function vSearch(t,q,r){
  const v=$('#view');st=t;cq=q;$('#q').value=q;
  const tabs=`<div class="tabs">${[['video','Titres'],['playlist','Albums'],['channel','Artistes']].map(([k,n])=>`<button class="chip${k===t?' on':''}" data-act="stype" data-t="${k}">${n}</button>`).join('')}</div>`;
  if(!q){v.innerHTML=`<h1>Recherche</h1>${tabs}`+sec('Dernières recherches',searchChips()||empty('Tape un titre, un artiste ou un album.'));return}
  v.innerHTML=`<h1>${esc(q)}</h1>${tabs}${empty('Recherche…')}`;
  S.searches=[q,...S.searches.filter(x=>x!==q)].slice(0,12);save();
  const res=t==='video'?reg('s',await searchTracks(q)):await searchOther(t==='playlist'?q+' album':q,t);
  if(r!==rt)return;
  v.innerHTML=`<h1>${esc(q)}</h1>${tabs}`+(t==='video'?`<div class="acts"><button class="ghost" data-act="artfav" data-n="${esc(q)}">${ic('star')} Ajouter aux artistes préférés</button></div>`:'')
    +(res.length?(t==='video'?rows(res,'s'):pcards(res,t)):empty('Aucun résultat.'));
}
async function chView(id,n,r){
  const v=$('#view');v.innerHTML=`<h1>${esc(n)}</h1>${empty('Chargement…')}`;
  const l=reg('ch',await chanTop(id));if(r!==rt)return;
  v.innerHTML=`<h1>${esc(n)}</h1><div class="acts"><button class="pill" data-act="play" data-l="ch" data-i="0">${ic('play')} Lire</button><button class="ghost" data-act="artfav" data-n="${esc(n)}" data-id="${id}">${ic('star')} Artiste préféré</button></div>`+(rows(l,'ch')||empty('Aucun titre lisible.'));
}
function lib(){
  reg('lf',S.favs);reg('lh',S.recents);
  $('#view').innerHTML='<h1>Bibliothèque</h1>'
  +sec(`Mes playlists <button class="ghost" data-act="pnew">${ic('plus')} Nouvelle</button>`,S.playlists.length?`<div class="grid">${S.playlists.map(p=>`<a class="card" href="#/playlist/${p.id}"><div class="img">${p.tracks[0]?`<img loading="lazy" src="${esc(p.tracks[0].th)}" alt="">`:''}</div><b>${esc(p.name)}</b><small>${p.tracks.length} titre(s)</small></a>`).join('')}</div>`:empty('Crée ta première playlist avec « Nouvelle ».'))
  +sec('Mes favoris',rows(S.favs,'lf')||empty('Aucun favori.'))
  +sec('Mes artistes préférés',artChips()||empty('Ajoute un artiste depuis une recherche.'))
  +sec('Historique d’écoute <button class="ghost" data-act="hclear">Vider</button>',rows(S.recents,'lh')||empty('Historique vide.'));
}
function plView(id){
  const p=S.playlists.find(x=>x.id===id);if(!p){location.hash='#/library';return}
  reg('pl',p.tracks);
  $('#view').innerHTML=`<h1>${esc(p.name)}</h1><p class="empty">${p.tracks.length} titre(s)</p><div class="acts"><button class="pill" data-act="play" data-l="pl" data-i="0">${ic('play')} Lire</button><button class="ghost" data-act="prename" data-p="${id}">${ic('edit')} Renommer</button><button class="ghost" data-act="pdel" data-p="${id}">${ic('trash')} Supprimer</button></div>`
  +(rows(p.tracks,'pl',t=>`<button data-act="rm" data-p="${id}" data-id="${t.id}" aria-label="Retirer">${ic('close')}</button>`)||empty('Playlist vide : utilise le bouton + sur un titre.'));
}
async function route(){
  const r=++rt,p=location.hash.slice(2).split('/').map(decodeURIComponent),k=p[0]||'home';
  document.querySelectorAll('[data-r]').forEach(a=>a.classList.toggle('on',a.dataset.r===(k==='playlist'||k==='channel'?'library':k)));
  side();$('#main').scrollTo(0,0);
  try{
    if(k==='home')await home(r);else if(k==='search')await vSearch(p[1]||'video',p[2]||'',r);
    else if(k==='library')lib();else if(k==='playlist')plView(p[1]);else if(k==='channel')await chView(p[1],p[2]||'',r);
  }catch(e){if(r===rt)$('#view').innerHTML=`<p class="empty err">${esc(e.message)}</p>`}
}
const go=h=>location.hash===h?route():location.hash=h;
window.addEventListener('hashchange',route);
$('#sf').onsubmit=e=>{e.preventDefault();const q=$('#q').value.trim();if(q)go(`#/search/${st}/${encodeURIComponent(q)}`)};

/* ---------- actions ---------- */
const tog=t=>{S.favs=isFav(t.id)?S.favs.filter(x=>x.id!==t.id):[t,...S.favs];save()};
const dlg=$('#dlg');dlg.onclick=e=>e.target===dlg&&dlg.close();
function openAdd(id){
  dlg.innerHTML=`<h3>Ajouter à une playlist</h3>${S.playlists.map(p=>`<button data-act="addto" data-p="${p.id}" data-id="${id}">${esc(p.name)}</button>`).join('')}<button class="pill" data-act="pnew" data-id="${id}">${ic('plus')} Nouvelle playlist</button><button class="ghost" data-act="close">Fermer</button>`;
  dlg.showModal()}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-act]');if(!b)return;const d=b.dataset,pl=()=>S.playlists.find(p=>p.id===d.p);
  try{switch(d.act){
    case'play':return playList(lists[d.l]||[],+d.i);
    case'fav':{tog(T[d.id]);const on=isFav(d.id);b.innerHTML=ic(on?'hearton':'heart');b.classList.toggle('on',on);return favnow()}
    case'fav-now':if(Q[qi]){tog(Q[qi]);favnow()}return;
    case'add':return openAdd(d.id);
    case'close':return dlg.close();
    case'addto':{const p=pl();if(!p.tracks.some(t=>t.id===d.id))p.tracks.push(T[d.id]);save();dlg.close();return toast('Ajouté à « '+p.name+' »')}
    case'pnew':{const n=prompt('Nom de la playlist');if(!n?.trim())return;const p={id:'p'+Date.now().toString(36),name:n.trim().slice(0,60),tracks:[]};if(d.id&&T[d.id])p.tracks.push(T[d.id]);S.playlists.push(p);save();if(dlg.open)dlg.close();toast('Playlist créée');return route()}
    case'prename':{const p=pl(),n=prompt('Nouveau nom',p.name);if(!n?.trim())return;p.name=n.trim().slice(0,60);save();return route()}
    case'pdel':if(confirm('Supprimer cette playlist ?')){S.playlists=S.playlists.filter(p=>p.id!==d.p);save();location.hash='#/library'}return;
    case'rm':{const p=pl();p.tracks=p.tracks.filter(t=>t.id!==d.id);save();return route()}
    case'art':return go('#/search/video/'+encodeURIComponent(d.n));
    case'chan':return go(`#/channel/${d.id}/${encodeURIComponent(d.n)}`);
    case'artfav':if(!S.artists.some(a=>a.n===d.n))S.artists.push({n:d.n,id:d.id||''});save();return toast('Artiste ajouté');
    case'artrm':S.artists=S.artists.filter(a=>a.n!==d.n);save();return route();
    case'hclear':if(confirm('Vider l’historique ?')){S.recents=[];save();route()}return;
    case'stype':return cq?go(`#/search/${d.t}/${encodeURIComponent(cq)}`):(st=d.t,vSearch(st,'',rt));
    case'ypl':toast('Chargement…');return playList(await plItems(d.id),0);
  }}catch(err){toast(err.message)}
});
if(!FIREBASE.apiKey)route();
