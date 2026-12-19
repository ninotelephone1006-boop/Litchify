// Génère music-catalog.js à partir du dossier Music/ (tags ID3 réels + pochettes intégrées).
// Usage : node tools/build-music.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const DIR = "Music";
const OUT = "music-catalog.js";
const COVER_PX = 300;

function decode(bytes, enc) {
  try {
    if (enc === 0) return new TextDecoder("windows-1252").decode(bytes);
    if (enc === 3) return new TextDecoder("utf-8").decode(bytes);
    if (enc === 1 || enc === 2) {
      let data = bytes, big = enc === 2;
      if (enc === 1 && bytes.length >= 2) {
        if (bytes[0] === 0xfe && bytes[1] === 0xff) { big = true; data = bytes.subarray(2); }
        else if (bytes[0] === 0xff && bytes[1] === 0xfe) { big = false; data = bytes.subarray(2); }
      }
      if (big) { const s = new Uint8Array(data.length - (data.length % 2)); for (let i = 0; i + 1 < data.length; i += 2) { s[i] = data[i + 1]; s[i + 1] = data[i]; } data = s; }
      return new TextDecoder("utf-16le").decode(data);
    }
    return new TextDecoder("utf-8").decode(bytes);
  } catch { return ""; }
}
const clean = (s) => String(s || "").replace(/\u0000+$/g, "").replace(/\u0000/g, " ").trim();
const ID3_GENRES = [];
const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");

function parseID3(file) {
  const fd = fs.openSync(file, "r");
  const head = Buffer.alloc(10);
  fs.readSync(fd, head, 0, 10, 0);
  if (head.toString("latin1", 0, 3) !== "ID3") { fs.closeSync(fd); return { tags: {}, cover: null, audioStart: 0 }; }
  const ver = head[3];
  const flags = head[5];
  const size = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
  const audioStart = 10 + size + (flags & 0x10 ? 10 : 0);
  const buf = Buffer.alloc(Math.min(size + 10, 4 * 1024 * 1024));
  fs.readSync(fd, buf, 0, buf.length, 0);
  fs.closeSync(fd);
  const tags = {};
  let cover = null;
  let pos = 10;
  while (pos + 10 <= buf.length) {
    const id = buf.toString("latin1", pos, pos + 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    let fsize;
    if (ver === 4) fsize = ((buf[pos + 4] & 0x7f) << 21) | ((buf[pos + 5] & 0x7f) << 14) | ((buf[pos + 6] & 0x7f) << 7) | (buf[pos + 7] & 0x7f);
    else fsize = buf.readUInt32BE(pos + 4);
    pos += 10;
    if (fsize <= 0 || pos + fsize > buf.length) break;
    const data = buf.subarray(pos, pos + fsize);
    if (id === "TIT2" || id === "TPE1" || id === "TALB" || id === "TCON") {
      const v = clean(decode(data.subarray(1), data[0]));
      if (id === "TIT2") tags.title = v;
      else if (id === "TPE1") tags.artist = v;
      else if (id === "TALB") tags.album = v;
      else if (id === "TCON") tags.genre = v.replace(/^\(\d+\)/, "");
    } else if (id === "APIC" && !cover) {
      const enc = data[0];
      const mimeEnd = data.indexOf(0, 1);
      if (mimeEnd > 0) {
        const mime = data.toString("latin1", 1, mimeEnd);
        let p = mimeEnd + 2;
        if (enc === 1 || enc === 2) { let i = p; while (i + 1 < data.length && !(data[i] === 0 && data[i + 1] === 0)) i += 2; p = i + 2; }
        else { const z = data.indexOf(0, p); p = z >= 0 ? z + 1 : data.length; }
        if (data.length - p > 200) cover = { buf: Buffer.from(data.subarray(p)), mime };
      }
    }
    pos += fsize;
  }
  return { tags, cover, audioStart };
}

function estimateDuration(file, audioStart) {
  const fd = fs.openSync(file, "r");
  const total = fs.fstatSync(fd).size;
  const buf = Buffer.alloc(Math.min(16384, total - audioStart));
  fs.readSync(fd, buf, 0, buf.length, audioStart);
  fs.closeSync(fd);
  const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
  const BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
  const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
  for (let i = 0; i + 4 < buf.length; i++) {
    if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) continue;
    const verBits = (buf[i + 1] >> 3) & 3;
    const layerBits = (buf[i + 1] >> 1) & 3;
    if (verBits === 1 || layerBits !== 1) continue; // Layer III seulement
    const brIdx = (buf[i + 2] >> 4) & 15;
    const srIdx = (buf[i + 2] >> 2) & 3;
    if (brIdx === 0 || brIdx === 15 || srIdx === 3) continue;
    const mpeg1 = verBits === 3;
    const bitrate = (mpeg1 ? BR1[brIdx] : BR2[brIdx]) * 1000;
    const sr = SR[verBits][srIdx];
    const spf = mpeg1 ? 1152 : 576;
    const mono = ((buf[i + 3] >> 6) & 3) === 3;
    const side = mpeg1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
    const x = i + 4 + side;
    if (x + 12 <= buf.length && (buf.toString("latin1", x, x + 4) === "Xing" || buf.toString("latin1", x, x + 4) === "Info")) {
      const flags = buf.readUInt32BE(x + 4);
      if (flags & 1) {
        const frames = buf.readUInt32BE(x + 8);
        if (frames > 0) return Math.round((frames * spf) / sr);
      }
    }
    const audioBytes = total - audioStart;
    return Math.round((audioBytes * 8) / bitrate);
  }
  return null;
}

const files = fs.readdirSync(DIR).filter((f) => /\.mp3$/i.test(f));
const raw = [];
for (const file of files) {
  const full = path.join(DIR, file);
  const { tags, cover, audioStart } = parseID3(full);
  const fallback = file.replace(/\.[^.]+$/, "").replace(/_spotdown\.org$/i, "").replace(/_/g, " ");
  const title = tags.title || fallback;
  const artist = tags.artist || "Artiste inconnu";
  raw.push({
    file, full, size: fs.statSync(full).size,
    title, artist: clean(artist), album: tags.album || "", genre: tags.genre || "",
    duration: estimateDuration(full, audioStart),
    cover,
  });
}

// Doublons (même titre + même artiste) : on garde le fichier le plus lourd.
const seen = new Map();
for (const t of raw) {
  const key = norm(t.title) + "|" + norm(t.artist.split(",")[0]);
  const prev = seen.get(key);
  if (!prev || t.size > prev.size) seen.set(key, t);
}
let tracks = Array.from(seen.values()).sort((a, b) =>
  a.artist.localeCompare(b.artist, "fr") || a.title.localeCompare(b.title, "fr")
);
const skipped = raw.filter((t) => !tracks.includes(t));
if (skipped.length) console.log("Doublons ignorés :", skipped.map((t) => t.file).join(", "));

// Pochettes : redimensionnées en JPEG 300px puis dédoublonnées.
const tmpIn = "/tmp/litchy-cover-in", tmpOut = "/tmp/litchy-cover-out";
fs.rmSync(tmpIn, { recursive: true, force: true });
fs.rmSync(tmpOut, { recursive: true, force: true });
fs.mkdirSync(tmpIn, { recursive: true });
fs.mkdirSync(tmpOut, { recursive: true });
tracks.forEach((t, i) => {
  if (t.cover) {
    const ext = /png/i.test(t.cover.mime) ? "png" : "jpg";
    fs.writeFileSync(`${tmpIn}/${i}.${ext}`, t.cover.buf);
    t.coverPath = `${tmpIn}/${i}.${ext}`;
  }
});
execFileSync("python3", ["-c", `
import sys, os
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
for name in os.listdir(src):
    im = Image.open(os.path.join(src, name)).convert("RGB")
    im.thumbnail((300, 300))
    im.save(os.path.join(dst, os.path.splitext(name)[0] + ".jpg"), "JPEG", quality=80, optimize=True)
`, tmpIn, tmpOut]);

const coverList = [];
const coverIndex = new Map();
const outTracks = tracks.map((t, i) => {
  let cover = -1;
  if (t.coverPath) {
    const outPath = `${tmpOut}/${i}.jpg`;
    if (fs.existsSync(outPath)) {
      const b = fs.readFileSync(outPath);
      const hash = crypto.createHash("md5").update(b).digest("hex");
      if (!coverIndex.has(hash)) {
        coverIndex.set(hash, coverList.length);
        coverList.push("data:image/jpeg;base64," + b.toString("base64"));
      }
      cover = coverIndex.get(hash);
    }
  }
  return {
    id: "cat-" + crypto.createHash("md5").update(t.file).digest("hex").slice(0, 10),
    title: t.title,
    artist: t.artist,
    album: t.album,
    genre: t.genre,
    duration: t.duration,
    cover,
    src: "Music/" + encodeURIComponent(t.file),
  };
});

const js = "/* Généré par tools/build-music.mjs — ne pas modifier à la main. */\n" +
  "window.LITCHY_CATALOG = " + JSON.stringify({ covers: coverList, tracks: outTracks }) + ";\n";
fs.writeFileSync(OUT, js);
fs.rmSync(tmpIn, { recursive: true, force: true });
fs.rmSync(tmpOut, { recursive: true, force: true });
const kb = (n) => Math.round(n / 1024) + " Ko";
console.log(outTracks.length + " titres, " + coverList.length + " pochettes, " + kb(js.length) + " → " + OUT);
console.log(outTracks.slice(0, 5).map((t) => `- ${t.title} — ${t.artist} (${t.duration}s)`).join("\n"));
