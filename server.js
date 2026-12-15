const express = require('express');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const { Server } = require('socket.io');

const app = express();
const srv = http.createServer(app);
const io = new Server(srv, { maxHttpBufferSize: 1e7 });

app.use(express.json({ limit: '6mb' }));
app.use((q, r, next) => { r.set('X-Content-Type-Options', 'nosniff'); r.set('Referrer-Policy', 'same-origin'); next(); });
// Versión del cliente: debe coincidir con APP_V en index.html. Si un teléfono
// trae una copia vieja en caché (APK WebView / Safari), el cliente detecta la
// diferencia contra /version y se recarga solo una vez.
const APP_VERSION = 'despierta1-20261214';

// Acepta que en Render peguen el texto completo de Upstash, no solo el valor:
//   UPSTASH_REDIS_REST_URL="https://...upstash.io"
//   UPSTASH_REDIS_REST_TOKEN="..."
// con comillas, espacios o las dos líneas juntas en cualquiera de las variables.
function upstashUrl(raw) {
  const t = String(raw || '');
  const m = t.match(/https?:\/\/[^\s"'<>]+/i) || t.match(/[a-z0-9.-]+\.upstash\.io/i);
  if (!m) return '';
  let u = m[0].replace(/[),.;]+$/, '');
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  return u.replace(/\/+$/, '');
}
function upstashToken(raw) {
  const t = String(raw || '');
  const named = t.match(/UPSTASH_(?:REDIS_REST_)?TOKEN\s*=\s*"?([^"\s]+)"?/i);
  if (named) return named[1].replace(/^["']+|["']+$/g, '');
  // Valor suelto: quita comillas/espacios y cualquier URL pegada junto.
  const clean = t.replace(/https?:\/\/[^\s"'<>]+/gi, ' ').replace(/["']/g, ' ');
  const parts = clean.split(/\s+/).map(x => x.replace(/^[^A-Za-z0-9._~+/=-]+|[^A-Za-z0-9._~+/=-]+$/g, '')).filter(x => x.length >= 12 && !/UPSTASH|TOKEN|REST/i.test(x));
  return parts.sort((a, b) => b.length - a.length)[0] || '';
}
const UR = upstashUrl(process.env.UPSTASH_URL || process.env.UPSTASH_REDIS_REST_URL || process.env.UPSTASH_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN);
const UT = upstashToken(process.env.UPSTASH_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || process.env.UPSTASH_URL || process.env.UPSTASH_REDIS_REST_URL);

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate', Pragma: 'no-cache', Expires: '0' };
// La página y el manifest NUNCA se cachean: sin esto el WebView del APK y
// Safari podían seguir corriendo un index.html viejo (con el ping-pong
// play/pausa ya corregido en el servidor) aunque Render sirviera el nuevo.
app.get(['/', '/index.html'], (q, r) => r.sendFile(__dirname + '/index.html', { headers: NO_STORE }));
app.get('/manifest.json', (q, r) => r.sendFile(__dirname + '/manifest.json', { headers: NO_STORE }));
app.get('/version', (q, r) => { r.set(NO_STORE); r.json({ v: APP_VERSION, store: (UR && UT) ? 'upstash' : 'file' }); });
app.get('/sw.js', (q, r) => r.sendFile(__dirname + '/sw.js', { headers: { ...NO_STORE, 'Service-Worker-Allowed': '/' } }));
// Iconos propios (sin depender de sitios externos): iPhone/Android los usan al instalar
const ICONS = {
  '/icon-192.png': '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',
  '/icon-512.png': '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',
  '/apple-touch-icon.png': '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'
};
for (const [p, b] of Object.entries(ICONS)) {
  const buf = Buffer.from(b, 'base64');
  app.get(p, (q, r) => { r.set('Content-Type', 'image/png'); r.set('Cache-Control', 'public,max-age=604800'); r.send(buf); });
}
app.get('/icon.svg', (q, r) => { r.set('Content-Type', 'image/svg+xml'); r.set('Cache-Control', 'public,max-age=604800'); r.send("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512 512\"><rect width=\"512\" height=\"512\" fill=\"#0c0d10\"/><rect x=\"106\" y=\"106\" width=\"300\" height=\"300\" rx=\"85\" fill=\"rgba(255,255,255,.10)\" stroke=\"rgba(255,255,255,.35)\" stroke-width=\"3\"/><polygon points=\"216,191 216,321 334,256\" fill=\"#fff\"/></svg>"); });

app.use((err, q, r, next) => {
  if (err) return r.status(400).json({ e: 'Datos no válidos' });
  next();
});

// ---- Base de datos (Upstash Redis si hay variables; si no, archivo local) ----
const F = __dirname + '/data.json';
let db = { users: {}, rooms: {}, tokens: {}, meta: {} };
let tm = null;
let saving = Promise.resolve();

async function load() {
  try {
    if (UR) {
      const r = await fetch(UR + '/get/db', { headers: { Authorization: 'Bearer ' + UT } });
      const j = await r.json();
      if (j.result) return JSON.parse(j.result);
    } else {
      return JSON.parse(fs.readFileSync(F, 'utf8'));
    }
  } catch (e) { /* sin datos previos */ }
  return null;
}

function persist() {
  const s = JSON.stringify(db);
  // Serializa los guardados para que no se crucen entre sí.
  saving = saving.then(async () => {
    if (UR) {
      await fetch(UR + '/set/db', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + UT },
        body: s
      }).catch(() => {});
    } else {
      // Escritura atómica: primero a un temporal y luego renombrar.
      try {
        fs.writeFileSync(F + '.tmp', s);
        fs.renameSync(F + '.tmp', F);
      } catch (e) { /* disco no disponible */ }
    }
  }).catch(() => {});
  return saving;
}
function save() {
  clearTimeout(tm);
  tm = setTimeout(persist, 800);
}
// Para login Google: persistir YA (token + vinculación) antes de responder,
// si no un reinicio de Render en esos 800 ms dejaba la sesión sin guardar.
async function saveNow() {
  clearTimeout(tm);
  await persist();
}

// ---- Utilidades ----
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, n) => String(v == null ? '' : v).slice(0, n);
const hash = (p, s = crypto.randomBytes(8).toString('hex')) =>
  s + ':' + crypto.scryptSync(String(p), s, 32).toString('hex');
const ok = (p, h) => {
  if (!h || typeof h !== 'string' || !h.includes(':')) return false;
  const a = Buffer.from(hash(p, h.split(':')[0]));
  const b = Buffer.from(h);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const tok = (k) => {
  const t = crypto.randomBytes(24).toString('hex');
  db.tokens[t] = k;
  save();
  return t;
};
const E = (r, m) => r.status(400).json({ e: m });
const ent = (s) => String(s)
  .replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const prof = (u) => ({
  google: !!(u.googleUid || u.googleSub),
  n: u.n,
  e: u.e || '',
  c: u.c || 0,
  photo: typeof u.photo === 'string' ? u.photo : '',
  frame: typeof u.frame === 'string' ? u.frame : 'none'
});
const MEDIA_URL = /https?:\/\/[^\"'\s<>\\]+?\.mp4(?:\?[^\"'\s<>\\]*)?/i;
const FB_HOST = /^https?:\/\/(?:[\w-]+\.)?(?:facebook\.com|fb\.watch)\//i;
const FB_MSG = 'Facebook ya no está en Cinema Together. Usa YouTube o un .mp4';
const M3U8_MSG = 'El .m3u8 ya no está en Cinema Together. Usa YouTube o un .mp4';
const M3U8_URL = /\.m3u8(?:\?|$)/i;
const isFbItem = (x) => !!x && (typeof x.fb === 'string' || x.id === 'fb' || FB_HOST.test(String(x.u || x.id || '')));
// Salas viejas pueden traer Facebook/.m3u8 u otros formatos en cola/votos:
// se quitan al cargar/entrar sin romper cur ni el estado de reproducción.
// Quedan YouTube y .mp4 directo.
const isUnsupportedItem = (x) => {
  if (!x) return true;
  if (isFbItem(x)) return true;
  const u = String(x.u || '');
  if (u) return !MEDIA_URL.test(u);
  const id = String(x.id || '');
  if (/^https?:\/\//i.test(id)) return !MEDIA_URL.test(id);
  return id === 'mp4' || !/^[\w-]{11}$/.test(id);
};
const isUnsupportedVote = (v) => {
  if (!v) return true;
  const id = String(v.id || '');
  if (FB_HOST.test(id) || M3U8_URL.test(id)) return true;
  if (/^https?:\/\//i.test(id)) return !MEDIA_URL.test(id);
  return !/^[\w-]{11}$/.test(id);
};
function fixDropboxUrl(u) {
  try {
    const x = new URL(u);
    if (/(^|\.)dropbox\.com$/i.test(x.hostname)) {
      x.searchParams.delete('dl');
      x.searchParams.set('raw', '1');
      return x.toString();
    }
  } catch (e) { /* URL ya validada antes */ }
  return u;
}
function cleanRoom(r) {
  if (!r || !Array.isArray(r.q)) return false;
  const oldQ = r.q, oldCur = r.cur;
  const kept = [];
  let newCur = -1;
  oldQ.forEach((x, i) => {
    if (isUnsupportedItem(x)) return;
    if (i === oldCur) newCur = kept.length;
    kept.push(x);
  });
  const oldVotes = Array.isArray(r.votes) ? r.votes : [];
  const votes = oldVotes.filter((v) => !isUnsupportedVote(v));
  const changed = kept.length !== oldQ.length || votes.length !== oldVotes.length;
  if (!changed) return false;
  r.q = kept;
  r.votes = votes;
  if (oldCur >= 0 && newCur < 0) {
    r.cur = kept.length ? Math.min(oldCur, kept.length - 1) : -1;
    r.st = { playing: false, t: 0, at: Date.now(), seq: ((r.st && r.st.seq) || 0) + 1, by: '' };
    r.wait = null; r.waitToken = null;
  } else {
    r.cur = newCur;
  }
  return true;
}
const YT_ID = /^[\w-]{11}$/;
const FRAMES = ['neon', 'gold', 'double', 'red', 'blue', 'green', 'purple', 'cyan', 'pink', 'none'];
const okPhoto = (p) => typeof p === 'string' && p.length <= 600000 &&
  (/^https?:\/\/[^\s"'<>]+$/i.test(p) || /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(p));

// ---- Invitados (sin usuario ni clave) ----
app.post('/api/guest', (q, r) => {
  if (Object.keys(db.users).length > 5000) return E(r, 'Hay demasiados usuarios, intenta más tarde');
  const body = isObj(q.body) ? q.body : {};
  const n = str(body.n, 20).trim() || ('Invitado' + Math.floor(1000 + Math.random() * 9000));
  const k = 'u:' + crypto.randomBytes(8).toString('hex');
  db.users[k] = { n, h: '', rooms: [], e: '', c: 0, photo: '', frame: 'none', friends: [], reqIn: [], reqOut: [], blocked: [], invites: [], pushSubs: [], fcmTokens: [] };
  ensureUser(db.users[k]);
  r.json({ t: tok(k), ...prof(db.users[k]) });
});


// ---- Iniciar sesión con Google (Firebase Auth) ----
// La config WEB de Firebase no viene en google-services.json (ese archivo es
// solo Android). Se activa pegando en Render FIREBASE_WEB_CONFIG con el
// firebaseConfig de la app Web, o las variables FIREBASE_API_KEY,
// FIREBASE_AUTH_DOMAIN, FIREBASE_PROJECT_ID y FIREBASE_APP_ID.
// Sin eso, el botón muestra la guía y el modo invitado sigue igual.
const FIREBASE_PROJECT = str(process.env.FIREBASE_PROJECT_ID || process.env.FCM_PROJECT_ID || 'velvet-screen-83dbd', 80);
function firebaseWebConfig() {
  // Tolerante a lo que Firebase muestra para copiar: JSON, o el código JS
  // completo (imports + const firebaseConfig = { apiKey: "...", ... };),
  // con comillas simples/dobles/backticks, claves sin comillas y comas finales.
  const raw = String(process.env.FIREBASE_WEB_CONFIG || '');
  let cfg = {};
  try { cfg = JSON.parse(raw || '{}') || {}; } catch (e) { cfg = {}; }
  if (!isObj(cfg)) cfg = {};
  if (!cfg.apiKey) {
    const grab = (key) => {
      const m = raw.match(new RegExp('["\']?' + key + '["\']?\\s*[:=]\\s*["\'`]([^"\'`]+)["\'`]'));
      return m ? m[1].trim() : '';
    };
    ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId', 'measurementId']
      .forEach((k) => { const v = grab(k); if (v) cfg[k] = v; });
  }
  const pick = (a, b) => str(cfg[a] || process.env[b] || '', 300).trim();
  const out = {
    apiKey: pick('apiKey', 'FIREBASE_API_KEY'),
    authDomain: pick('authDomain', 'FIREBASE_AUTH_DOMAIN'),
    projectId: pick('projectId', 'FIREBASE_PROJECT_ID') || FIREBASE_PROJECT,
    appId: pick('appId', 'FIREBASE_APP_ID'),
    messagingSenderId: pick('messagingSenderId', 'FIREBASE_MESSAGING_SENDER_ID'),
    storageBucket: pick('storageBucket', 'FIREBASE_STORAGE_BUCKET')
  };
  Object.keys(out).forEach((k) => { if (!out[k]) delete out[k]; });
  const okCfg = out.apiKey && out.authDomain && out.projectId && out.appId &&
    /^[A-Za-z0-9_-]{10,}$/.test(out.apiKey) && /^[a-z0-9.-]+$/i.test(out.authDomain) &&
    /^[a-z0-9-]+$/i.test(out.projectId) && /^1:\d+:web:[a-z0-9]+$/i.test(out.appId);
  return okCfg ? out : null;
}
const GOOGLE_WEB_CLIENT_ID = () => {
  const v = str(process.env.GOOGLE_WEB_CLIENT_ID || process.env.FIREBASE_WEB_CLIENT_ID || '', 200).trim();
  return /^[\w-]+\.apps\.googleusercontent\.com$/.test(v) ? v : '';
};
app.get('/api/firebase-config', (q, r) => {
  r.set(NO_STORE);
  const config = firebaseWebConfig();
  r.json({ enabled: !!config, config, projectId: FIREBASE_PROJECT, webClientId: GOOGLE_WEB_CLIENT_ID() });
});
let fbCerts = { exp: 0, certs: null };
async function firebaseCerts() {
  if (fbCerts.certs && Date.now() < fbCerts.exp) return fbCerts.certs;
  const r = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!r.ok) throw new Error('certs');
  const certs = await r.json();
  const cc = String(r.headers.get('cache-control') || '');
  const m = cc.match(/max-age=(\d+)/);
  fbCerts = { certs, exp: Date.now() + Math.min((m ? +m[1] : 3600), 86400) * 1000 };
  return certs;
}
const b64urlJson = (x) => JSON.parse(Buffer.from(String(x).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
async function verifyFirebaseToken(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3 || idToken.length > 5000) throw new Error('token');
  const head = b64urlJson(parts[0]), body = b64urlJson(parts[1]);
  const now = Math.floor(Date.now() / 1000);
  if (head.alg !== 'RS256' || !head.kid) throw new Error('alg');
  if (body.aud !== FIREBASE_PROJECT || body.iss !== 'https://securetoken.google.com/' + FIREBASE_PROJECT) throw new Error('aud');
  if (!body.sub || typeof body.sub !== 'string' || body.sub.length > 128) throw new Error('sub');
  if (!(body.exp > now) || !(body.iat <= now + 300) || !(body.auth_time <= now + 300)) throw new Error('time');
  const certs = await firebaseCerts();
  const cert = certs[head.kid];
  if (!cert) throw new Error('kid');
  const sig = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const okSig = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), cert, sig);
  if (!okSig) throw new Error('sig');
  return body;
}
// Vincula/fusiona la cuenta de invitado actual con la cuenta Google para
// que el usuario NO pierda amigos/salas ni quede como invitado: si ya
// existía una cuenta Google, lo del invitado se pasa a esa cuenta.
function mergeGuestInto(targetKey, guestKey) {
  if (!targetKey || !guestKey || targetKey === guestKey) return;
  const t = db.users[targetKey], g = db.users[guestKey];
  if (!t || !g) return;
  ensureUser(t); ensureUser(g);
  const union = (a, b) => [...new Set([...(a || []), ...(b || [])])];
  t.rooms = union(t.rooms, g.rooms);
  t.friends = union(t.friends, g.friends).filter((x) => x !== targetKey && x !== guestKey);
  t.reqIn = union(t.reqIn, g.reqIn).filter((x) => x !== targetKey && x !== guestKey);
  t.reqOut = union(t.reqOut, g.reqOut).filter((x) => x !== targetKey && x !== guestKey);
  t.blocked = union(t.blocked, g.blocked);
  t.invites = [...(t.invites || []), ...(g.invites || [])];
  const pushKey = (x) => JSON.stringify(x && (x.endpoint || x));
  const seenPush = new Set((t.pushSubs || []).map(pushKey));
  for (const x of g.pushSubs || []) if (!seenPush.has(pushKey(x))) t.pushSubs.push(x);
  t.fcmTokens = union(t.fcmTokens, g.fcmTokens);
  if (!t.photo && g.photo) t.photo = g.photo;
  if ((!t.n || /^invitado/i.test(t.n)) && g.n && !/^invitado/i.test(g.n)) t.n = g.n;
  // Amigos que apuntaban al invitado ahora apuntan a la cuenta Google.
  for (const [ok2, u] of Object.entries(db.users)) {
    if (!u) continue;
    for (const f of ['friends', 'reqIn', 'reqOut', 'blocked']) {
      if (Array.isArray(u[f])) u[f] = [...new Set(u[f].map((x) => x === guestKey ? targetKey : x))]
        .filter((x) => x !== ok2);
    }
  }
  t.friends = t.friends.filter((x) => x !== targetKey);
  for (const [tk, uk] of Object.entries(db.tokens)) if (uk === guestKey) db.tokens[tk] = targetKey;
  for (const room of Object.values(db.rooms)) if (room && room.owner === guestKey) room.owner = targetKey;
  delete db.users[guestKey];
}
function googleUserKey(claims, guestKey) {
  const email = str(claims.email, 200).trim().toLowerCase();
  let k = Object.keys(db.users).find((x) => db.users[x] &&
    ((claims.firebaseUid && db.users[x].googleUid === claims.firebaseUid) ||
     (claims.sub && db.users[x].googleSub === claims.sub) ||
     (email && str(db.users[x].googleEmail, 200).toLowerCase() === email)));
  if (!k) {
    if (guestKey && db.users[guestKey] && !db.users[guestKey].googleUid && !db.users[guestKey].googleSub) {
      k = guestKey; // el mismo invitado queda conectado con Google
    } else {
      if (Object.keys(db.users).length > 5000) return null;
      k = 'u:' + crypto.randomBytes(8).toString('hex');
      db.users[k] = { n: '', h: '', rooms: [], e: '', c: 0, photo: '', frame: 'none', friends: [], reqIn: [], reqOut: [], blocked: [], invites: [], pushSubs: [], fcmTokens: [] };
    }
  }
  if (claims.firebaseUid) db.users[k].googleUid = claims.firebaseUid;
  if (claims.sub) db.users[k].googleSub = claims.sub;
  if (email) db.users[k].googleEmail = email;
  if (guestKey && guestKey !== k) mergeGuestInto(k, guestKey);
  const u = ensureUser(db.users[k]);
  const gName = str(claims.name, 20).trim();
  if (gName) u.n = gName; // elegir/cambiar cuenta actualiza el perfil, no deja Invitado
  if (!u.n) u.n = 'Invitado' + Math.floor(1000 + Math.random() * 9000);
  if (okPhoto(str(claims.picture, 500))) u.photo = str(claims.picture, 500);
  save();
  return k;
}
// Flujo APK respaldo (Chrome): el estado se guarda en la base (sobrevive
// reinicios de Render) y amarrado al usuario del APK, no al invitado que
// Chrome crea. La app guarda el estado y retoma el poll al volver/abrir.
function googleStatesDb() {
  if (!isObj(db.googleStates)) db.googleStates = {};
  const now = Date.now();
  for (const [k, v] of Object.entries(db.googleStates)) if (!v || v.exp < now) delete db.googleStates[k];
  return db.googleStates;
}
app.post('/api/google-start', (q, r) => {
  const body = isObj(q.body) ? q.body : {};
  const states = googleStatesDb();
  if (Object.keys(states).length > 500) return E(r, 'Inténtalo en un momento');
  const state = crypto.randomBytes(18).toString('hex');
  states[state] = { exp: Date.now() + 10 * 60 * 1000, result: null,
    guestKey: db.tokens[str(body.currentToken, 100)] || '' };
  save();
  r.json({ state });
});
app.get('/api/google-poll', (q, r) => {
  r.set(NO_STORE);
  const states = googleStatesDb();
  const st = states[str(q.query.state, 64)];
  if (!st) return r.json({ pending: false, expired: true });
  if (!st.result) return r.json({ pending: true });
  delete states[str(q.query.state, 64)];
  save();
  r.json({ pending: false, ...st.result });
});
app.post('/api/google-login', async (q, r) => {
  try {
    const body = isObj(q.body) ? q.body : {};
    const claims = await verifyFirebaseToken(body.idToken);
    const st = googleStatesDb()[str(body.state, 64)];
    // Prioridad: el usuario del APK (state), no el invitado de Chrome.
    const guestKey = (st && st.guestKey) || db.tokens[str(body.currentToken, 100)] || '';
    const k = googleUserKey({ ...claims, firebaseUid: claims.sub, sub: '' }, guestKey);
    if (!k) return E(r, 'Hay demasiados usuarios, intenta más tarde');
    const out = { t: tok(k), ...prof(db.users[k]), google: true };
    if (st && st.exp > Date.now()) st.result = out;
    await saveNow();
    r.json(out);
  } catch (e) {
    r.status(401).json({ error: 'No pude confirmar tu cuenta de Google. Inténtalo otra vez.', e: 'No pude confirmar tu cuenta de Google. Inténtalo otra vez.' });
  }
});
// Login NATIVO dentro del APK (selector de cuenta de Android, sin Chrome):
// el APK manda el ID token de Google y aquí se verifica contra las llaves
// públicas de Google; la audiencia debe ser el cliente Web de Firebase.
let googleCerts = { exp: 0, keys: null };
async function verifyGoogleIdToken(idToken) {
  const aud = GOOGLE_WEB_CLIENT_ID();
  if (!aud) { const e = new Error('no-web-client'); e.code = 'no-web-client'; throw e; }
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3 || idToken.length > 5000) throw new Error('token');
  const head = b64urlJson(parts[0]), body = b64urlJson(parts[1]);
  const now = Math.floor(Date.now() / 1000);
  if (head.alg !== 'RS256' || !head.kid) throw new Error('alg');
  if (body.aud !== aud) throw new Error('aud');
  if (body.iss !== 'accounts.google.com' && body.iss !== 'https://accounts.google.com') throw new Error('iss');
  if (!body.sub || typeof body.sub !== 'string' || body.sub.length > 128) throw new Error('sub');
  if (!(body.exp > now) || !(body.iat <= now + 300)) throw new Error('time');
  if (!googleCerts.keys || Date.now() > googleCerts.exp) {
    const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
    if (!r.ok) throw new Error('certs');
    const j = await r.json();
    const cc = String(r.headers.get('cache-control') || '');
    const m = cc.match(/max-age=(\d+)/);
    googleCerts = { keys: j.keys || [], exp: Date.now() + Math.min((m ? +m[1] : 3600), 86400) * 1000 };
  }
  const jwk = googleCerts.keys.find((x) => x.kid === head.kid);
  if (!jwk) throw new Error('kid');
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const sig = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (!crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), key, sig)) throw new Error('sig');
  return body;
}
app.post('/api/google-native-login', async (q, r) => {
  try {
    const body = isObj(q.body) ? q.body : {};
    const claims = await verifyGoogleIdToken(body.idToken);
    const guestKey = db.tokens[str(body.currentToken, 100)] || '';
    const k = googleUserKey(claims, guestKey);
    if (!k) return E(r, 'Hay demasiados usuarios, intenta más tarde');
    const out = { t: tok(k), ...prof(db.users[k]), google: true };
    await saveNow();
    r.json(out);
  } catch (e) {
    if (e && e.code === 'no-web-client')
      return r.status(501).json({ error: 'Falta activar el cliente web de Google.', e: 'Falta activar el cliente web de Google.', code: 'no-web-client' });
    r.status(401).json({ error: 'No pude confirmar tu cuenta de Google. Inténtalo otra vez.', e: 'No pude confirmar tu cuenta de Google. Inténtalo otra vez.' });
  }
});

// ---- Listas y búsqueda de YouTube (necesita YOUTUBE_API_KEY) ----
app.get('/api/playlist', async (q, r) => {
  const key = process.env.YOUTUBE_API_KEY;
  const list = str(q.query.list, 100);
  if (!db.tokens[q.headers['x-t']]) return E(r, 'Sin sesión');
  if (!key) return r.json({ nokey: true });
  if (!/^[\w-]+$/.test(list)) return E(r, 'Lista no válida');
  const items = [];
  let page = '';
  try {
    do {
      const u = 'https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=' + list +
        '&key=' + key + (page ? '&pageToken=' + page : '');
      const j = await (await fetch(u)).json();
      if (j.error) return E(r, j.error.code === 404 ? 'No encontré esa lista (¿es privada?)' : 'YouTube dijo: ' + str(j.error.message, 80));
      for (const x of j.items || []) {
        const s = x.snippet;
        if (s && s.resourceId && s.title !== 'Private video' && s.title !== 'Deleted video') {
          items.push({ id: s.resourceId.videoId, t: str(s.title, 100) });
        }
      }
      page = j.nextPageToken || '';
    } while (page && items.length < 2000);
    r.json({ items });
  } catch (e) { E(r, 'No pude leer la lista'); }
});

const cache = new Map();
app.get('/api/search', async (q, r) => {
  const key = process.env.YOUTUBE_API_KEY;
  const s = str(q.query.q, 80).trim();
  if (!db.tokens[q.headers['x-t']]) return E(r, 'Sin sesión');
  if (!key) return r.json({ nokey: true });
  if (!s) return r.json({ items: [] });
  const c = cache.get(s);
  if (c && Date.now() - c.ts < 36e5) return r.json({ items: c.items });
  try {
    const u = 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&videoDuration=long&maxResults=20&relevanceLanguage=es&q=' +
      encodeURIComponent(s) + '&key=' + key;
    const j = await (await fetch(u)).json();
    if (j.error) return E(r, 'YouTube dijo: ' + str(j.error.message, 80));
    const items = (j.items || []).filter((x) => x.id && x.id.videoId).map((x) => ({
      id: x.id.videoId,
      t: ent(x.snippet.title).slice(0, 100),
      ch: ent(x.snippet.channelTitle || '').slice(0, 40)
    }));
    cache.set(s, { ts: Date.now(), items });
    if (cache.size > 500) cache.clear();
    r.json({ items });
  } catch (e) { E(r, 'No pude buscar'); }
});


// ---- Amigos, invitaciones y notificaciones (Web Push + FCM preparado) ----
// La clave privada VAPID NUNCA va en el repo (es público): se lee de
// VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY en Render o, si no hay, se genera una
// vez y se guarda solo en la persistencia del servidor (Upstash/data.json).
let webpush = null;
try { webpush = require('web-push'); } catch (e) { /* sin dependencia: push web desactivado */ }
let vapid = null;
function ensureVapid() {
  if (vapid) return vapid;
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (pub && priv) { vapid = { publicKey: pub, privateKey: priv }; return vapid; }
  if (!webpush) return null;
  if (!db.meta) db.meta = {};
  if (!db.meta.vapid || !db.meta.vapid.publicKey) {
    db.meta.vapid = webpush.generateVAPIDKeys();
    save();
  }
  vapid = db.meta.vapid;
  return vapid;
}
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function ensureUser(u) {
  if (!u) return u;
  if (!Array.isArray(u.rooms)) u.rooms = [];
  if (!Array.isArray(u.friends)) u.friends = [];
  if (!Array.isArray(u.reqIn)) u.reqIn = [];
  if (!Array.isArray(u.reqOut)) u.reqOut = [];
  if (!Array.isArray(u.blocked)) u.blocked = [];
  if (!Array.isArray(u.invites)) u.invites = [];
  if (!Array.isArray(u.pushSubs)) u.pushSubs = [];
  if (!Array.isArray(u.fcmTokens)) u.fcmTokens = [];
  if (!u.code || typeof u.code !== 'string') {
    const base = (u.n || 'CINEMA').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5) || 'CINEMA';
    let code;
    do {
      let suf = '';
      for (let i = 0; i < 3; i++) suf += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
      code = base + '-' + suf;
    } while (Object.values(db.users).some((x) => x && x.code === code));
    u.code = code;
    save();
  }
  // Invitaciones vencidas (2 h) fuera.
  const cut = Date.now() - 2 * 3600e3;
  u.invites = u.invites.filter((i) => i && i.ts > cut && db.rooms[i.room]);
  return u;
}
const byCode = (code) => {
  const c = str(code, 20).trim().toUpperCase();
  if (!/^[A-Z]{2,10}-[A-Z0-9]{3}$/.test(c)) return null;
  for (const [k, u] of Object.entries(db.users)) if (u && u.code === c) return k;
  return null;
};
const userSocks = (k) => [...io.sockets.sockets.values()].filter((x) => x.k === k);
const isOnline = (k) => userSocks(k).length > 0;
const frPub = (k) => {
  const u = ensureUser(db.users[k]) || {};
  return { code: u.code || '', n: u.n || 'Invitado', e: u.e || '', c: u.c || 0,
    photo: typeof u.photo === 'string' ? u.photo : '', frame: u.frame || 'none', online: isOnline(k) };
};
function frState(k) {
  const u = ensureUser(db.users[k]);
  return {
    code: u.code,
    friends: u.friends.filter((f) => db.users[f]).map(frPub),
    reqIn: u.reqIn.filter((f) => db.users[f]).map(frPub),
    reqOut: u.reqOut.filter((f) => db.users[f]).map(frPub),
    blocked: u.blocked.filter((f) => db.users[f]).map(frPub),
    invites: u.invites.map((i) => ({ id: i.id, from: i.fromName, fromCode: i.fromCode, room: i.room, roomName: i.roomName, ts: i.ts }))
  };
}
const emitFr = (k) => { for (const x of userSocks(k)) x.emit('fr:state', frState(k)); };

async function sendWebPush(k, title, body, url) {
  const u = db.users[k];
  const v = ensureVapid();
  if (!u || !webpush || !v || !u.pushSubs || !u.pushSubs.length) return 0;
  try {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:velvet@example.com', v.publicKey, v.privateKey);
  } catch (e) { return 0; }
  let sent = 0;
  const keep = [];
  for (const sub of u.pushSubs.slice(0, 5)) {
    try {
      await webpush.sendNotification(sub, JSON.stringify({ title, body, url: url || '/' }), { TTL: 3600 });
      sent++; keep.push(sub);
    } catch (e) {
      if (!(e && (e.statusCode === 404 || e.statusCode === 410))) keep.push(sub);
    }
  }
  if (keep.length !== u.pushSubs.length) { u.pushSubs = keep; save(); }
  return sent;
}

// FCM (APK cerrado): preparado, sin credenciales inventadas. Se activa solo
// si en Render existen FCM_PROJECT_ID y FCM_SERVICE_ACCOUNT_JSON (la cuenta
// de servicio de Firebase de Martínez). Sin eso, no hace nada.
let fcmTok = { v: '', exp: 0 };
async function sendFcm(k, title, body, url) {
  const u = db.users[k];
  const proj = process.env.FCM_PROJECT_ID, raw = process.env.FCM_SERVICE_ACCOUNT_JSON;
  if (!u || !proj || !raw || !u.fcmTokens || !u.fcmTokens.length) return 0;
  try {
    if (!fcmTok.v || Date.now() > fcmTok.exp - 60000) {
      const sa = JSON.parse(raw);
      const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const now = Math.floor(Date.now() / 1000);
      const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({
        iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600
      });
      const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
      const r = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + unsigned + '.' + sig
      });
      const j = await r.json();
      if (!j.access_token) return 0;
      fcmTok = { v: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
    }
    let sent = 0;
    for (const token of u.fcmTokens.slice(0, 5)) {
      const r = await fetch('https://fcm.googleapis.com/v1/projects/' + proj + '/messages:send', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + fcmTok.v, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { token, notification: { title, body }, data: { url: url || '/' } } })
      });
      if (r.ok) sent++;
    }
    return sent;
  } catch (e) { return 0; }
}
const notify = (k, title, body, url) => { sendWebPush(k, title, body, url).catch(() => {}); sendFcm(k, title, body, url).catch(() => {}); };

const authUser = (q) => {
  const k = db.tokens[q.headers['x-t']];
  return k && db.users[k] ? k : null;
};
app.get('/api/push/key', (q, r) => {
  if (!authUser(q)) return E(r, 'Sin sesión');
  const v = ensureVapid();
  r.json({ key: v ? v.publicKey : '', push: !!v });
});
const okSub = (sub) => isObj(sub) && typeof sub.endpoint === 'string' &&
  /^https:\/\/[^\s"'<>]{10,500}$/.test(sub.endpoint) && isObj(sub.keys) &&
  /^[A-Za-z0-9_-]{40,200}$/.test(str(sub.keys.p256dh, 200)) &&
  /^[A-Za-z0-9_-]{10,100}$/.test(str(sub.keys.auth, 100));
app.post('/api/push/subscribe', (q, r) => {
  const k = authUser(q);
  if (!k) return E(r, 'Sin sesión');
  const sub = isObj(q.body) ? q.body.sub : null;
  if (!okSub(sub)) return E(r, 'Suscripción no válida');
  const u = ensureUser(db.users[k]);
  const clean = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
  u.pushSubs = [clean, ...u.pushSubs.filter((x) => x.endpoint !== clean.endpoint)].slice(0, 5);
  save();
  r.json({ ok: true });
});
app.post('/api/push/unsubscribe', (q, r) => {
  const k = authUser(q);
  if (!k) return E(r, 'Sin sesión');
  const ep = isObj(q.body) ? str(q.body.endpoint, 600) : '';
  const u = ensureUser(db.users[k]);
  u.pushSubs = u.pushSubs.filter((x) => x.endpoint !== ep);
  save();
  r.json({ ok: true });
});
app.post('/api/fcm/register', (q, r) => {
  const k = authUser(q);
  if (!k) return E(r, 'Sin sesión');
  const token = isObj(q.body) ? str(q.body.token, 500).trim() : '';
  if (!/^[A-Za-z0-9_:.-]{20,500}$/.test(token)) return E(r, 'Token no válido');
  const u = ensureUser(db.users[k]);
  u.fcmTokens = [token, ...u.fcmTokens.filter((x) => x !== token)].slice(0, 5);
  save();
  r.json({ ok: true, fcm: !!(process.env.FCM_PROJECT_ID && process.env.FCM_SERVICE_ACCOUNT_JSON) });
});

// ---- Salas ----
io.use((s, n) => {
  const t = s.handshake.auth && s.handshake.auth.t;
  const k = typeof t === 'string' ? db.tokens[t] : null;
  if (!k || !db.users[k]) return n(new Error('auth'));
  s.k = k;
  n();
});

const members = (id) => [...(io.sockets.adapter.rooms.get(id) || [])];
const socks = (id) => members(id).map((i) => io.sockets.sockets.get(i)).filter(Boolean);
const keys = (id) => [...new Set(socks(id).map((x) => x.k))];
const people = (id) => {
  const rm = db.rooms[id];
  if (!rm) return [];
  const seen = new Set();
  return socks(id).filter((x) => !seen.has(x.k) && seen.add(x.k)).map((x) => {
    const u = db.users[x.k] || {};
    return {
      n: u.n || 'Invitado',
      e: u.e || '',
      c: u.c || 0,
      photo: typeof u.photo === 'string' ? u.photo : '',
      frame: typeof u.frame === 'string' ? u.frame : 'none',
      o: x.k === rm.owner
    };
  });
};
const pub = (id) => {
  const r = db.rooms[id];
  return { id, name: r.name, priv: r.priv, n: keys(id).length, sch: r.sch ? r.sch.ts : 0 };
};
const qq = (id) => {
  const r = db.rooms[id];
  if (r) io.to(id).emit('q', { q: r.q, cur: r.cur });
};

function sendVotes(id) {
  const r = db.rooms[id];
  if (!r) return;
  for (const x of socks(id)) {
    x.emit('votes', (r.votes || []).map((v) => ({
      id: v.id, t: v.t, by: v.by, n: v.v.length, me: v.v.includes(x.k)
    })));
  }
}

// Estado autoritativo de reproducción: el servidor asigna seq creciente y
// sella `at` con su propio reloj. Solo llegan acciones explícitas de botones
// de la app; los cambios automáticos del reproductor ya no se propagan, así
// que no hay ping-pong que rechazar ni resync que reaplicar al emisor.
function setSt(r, playing, t, at, by) {
  const cur = (r.st && Number.isInteger(r.st.seq)) ? r.st.seq : 0;
  const now = Date.now();
  // `at` viene en reloj de servidor (el cliente lo estima con 'now'): si es
  // razonable se respeta, así la posición no se atrasa por el viaje de red.
  // También permite arranques programados unos ms en el futuro (go).
  const stamp = (+at && Math.abs(+at - now) < 10000) ? +at : now;
  r.st = { playing: !!playing, t: Math.max(0, +t || 0), at: stamp, seq: cur + 1, by: by || '' };
  return r.st;
}

function go(id, i) {
  const r = db.rooms[id];
  if (!r) return;
  if (cleanRoom(r)) { save(); qq(id); }
  if (!Number.isInteger(i) || i < 0 || i >= r.q.length) return;
  r.cur = i;
  // Arranque programado: todos cargan el video y salen en el mismo instante
  // de reloj de servidor, en vez de que cada teléfono arranque cuando cargue.
  setSt(r, true, 0, Date.now() + 1500, '');
  save();
  io.to(id).emit('go', { cur: i, at: r.st.at, seq: r.st.seq });
}

const rdyInfo = (id) => {
  const r = db.rooms[id];
  if (!r || !r.wait) return { on: false };
  const ks = keys(id);
  return { on: true, n: ks.filter((k) => r.wait.r.includes(k)).length, total: ks.length };
};

function cancelWait(id, room) {
  if (room && room.wait) {
    room.wait = null;
    io.to(id).emit('rdy', { on: false });
  }
}

function checkWait(id) {
  const r = db.rooms[id];
  if (!r || !r.wait) return;
  const ks = keys(id);
  if (ks.length && ks.every((k) => r.wait.r.includes(k))) {
    const t = r.wait.t;
    const token = r.wait.token;
    r.wait = null;
    io.to(id).emit('rdy', { on: false });
    io.to(id).emit('cd');
    setTimeout(() => {
      const rr = db.rooms[id];
      // Si cancelaron, salieron o se creó otra espera, no dar play.
      if (!rr || rr.waitToken !== token) return;
      rr.waitToken = null;
      setSt(rr, true, t, Date.now(), '');
      save();
      io.to(id).emit('st', rr.st);
    }, 3000);
  } else {
    io.to(id).emit('rdy', rdyInfo(id));
  }
}

io.on('connection', (s) => {
  const me = () => db.users[s.k];
  const rm = () => db.rooms[s.room];
  const reply = (a, v) => { if (typeof a === 'function') a(v); };
  s.on('now', (a) => reply(a, Date.now()));
  s.on('whoami', (a) => { if (me()) reply(a, prof(me())); });

  s.on('prof', (d, a) => {
    if (!isObj(d) || !me()) return;
    const n = str(d.n, 20).trim();
    if (!n) return reply(a, { e: 1 });
    const u = me();
    if (!((u.googleUid || u.googleSub) && /^invitado/i.test(n) && u.n && !/^invitado/i.test(u.n))) u.n = n;
    if (u.code && u.code.startsWith('INVIT-') && !/^invitado/i.test(n)) { delete u.code; ensureUser(u); }
    u.e = [...str(d.e, 60)].slice(0, 20).join('');
    u.c = [0, 1, 2, 3, 4, 5].includes(+d.c) ? +d.c : 0;
    if (typeof d.photo === 'string' && !((u.googleUid || u.googleSub) && !d.photo && u.photo && /^invitado/i.test(n))) u.photo = okPhoto(d.photo) ? d.photo : '';
    if (typeof d.frame === 'string') u.frame = FRAMES.includes(d.frame) ? d.frame : 'none';
    save();
    if (s.room && db.rooms[s.room]) io.to(s.room).emit('ppl', people(s.room));
    reply(a, prof(u));
  });

  s.on('my', (a) => {
    if (!me()) return reply(a, []);
    reply(a, me().rooms.filter((i) => db.rooms[i]).map((i) => ({
      ...pub(i), own: db.rooms[i].owner === s.k
    })));
  });

  s.on('create', (d, a) => {
    if (!isObj(d) || !me()) return reply(a, { e: 'Datos no válidos' });
    if (d.priv && !str(d.pass, 100).trim()) return reply(a, { e: 'Pon una clave para la sala privada' });
    if (me().rooms.length >= 50) return reply(a, { e: 'Ya tienes muchas salas, borra alguna' });
    let id;
    do { id = crypto.randomBytes(3).toString('hex').toUpperCase(); } while (db.rooms[id]);
    db.rooms[id] = {
      name: str(d.name, 30).trim() || 'Sala',
      owner: s.k,
      priv: !!d.priv,
      pass: d.priv ? hash(str(d.pass, 100)) : '',
      q: [], cur: -1,
      st: { playing: false, t: 0, at: Date.now(), seq: 0, by: '' },
      votes: [], sch: null, wait: null, waitToken: null
    };
    me().rooms.push(id);
    save();
    reply(a, { id });
  });

  s.on('join', (d, a) => {
    if (!isObj(d) || !me()) return reply(a, { e: 'Datos no válidos' });
    const id = str(d.id, 20).toUpperCase();
    const r = db.rooms[id];
    if (!r) return reply(a, { e: 'No existe esa sala' });
    if (cleanRoom(r)) save();
    const mine = me().rooms.includes(id);
    if (r.priv && !mine && !(d.pass && ok(str(d.pass, 100), r.pass))) {
      return reply(a, { e: 'Clave incorrecta', needPass: true });
    }
    if (!mine) { me().rooms.push(id); save(); }
    if (s.room) s.leave(s.room);
    s.join(id);
    s.room = id;
    reply(a, {
      id, name: r.name, own: r.owner === s.k, priv: r.priv,
      q: r.q, cur: r.cur, st: r.st, sch: r.sch || null
    });
    io.to(id).emit('ppl', people(id));
    sendVotes(id);
    if (r.wait) checkWait(id);
  });

  s.on('chat', (m) => {
    if (rm() && me()) {
      if (typeof m === 'string' && m.trim()) io.to(s.room).emit('chat', { n: me().n, e: me().e || '', m: str(m, 500) });
    }
  });

  // Videos de YouTube ({id,t}) o directos ({u,t}). Facebook ya no se acepta.
  s.on('add', (items, p) => {
    const r = rm();
    if (!r || !Array.isArray(items)) return;
    if (cleanRoom(r)) { save(); qq(s.room); }
    const n0 = r.q.length;
    let fbRejected = false, m3u8Rejected = false;
    for (const x of items.slice(0, 500)) {
      if (r.q.length >= 5000) break;
      if (!isObj(x)) continue;
      const raw = str(x.u || x.fb || x.id, 600).trim();
      if (!raw) continue;
      if (isFbItem(x) || FB_HOST.test(raw)) { fbRejected = true; continue; }
      if (M3U8_URL.test(raw)) { m3u8Rejected = true; continue; }
      const isUrl = /^https?:\/\//i.test(raw);
      const media = isUrl && MEDIA_URL.test(raw);
      if (isUrl && !media) continue;
      if (!media && !YT_ID.test(raw)) continue;
      const it = { id: media ? 'mp4' : raw, t: str(x.t, 100) };
      if (media) it.u = fixDropboxUrl(raw);
      r.q.push(it);
    }
    if (fbRejected) s.emit('notice', FB_MSG);
    if (m3u8Rejected) s.emit('notice', M3U8_MSG);
    save();
    qq(s.room);
    if (r.q.length > n0 && (p || r.cur < 0)) go(s.room, n0);
  });

  // Cualquiera en la sala puede añadir y cambiar el video (play/next/pick).
  // Play/pausa/adelantar (st) sigue siendo solo del host: un invitado
  // pausado por autoplay (iPhone) tocando botones pausaba la sala entera.
  // Si el dueño está desconectado, se permite a otro para que la sala
  // no quede muerta.
  const canControl = (r) => r && (r.owner === s.k || !keys(s.room).includes(r.owner));
  s.on('play', (i) => { if (rm()) go(s.room, Number(i)); });
  s.on('next', (from) => {
    const r = rm();
    if (r && r.cur === from) go(s.room, r.cur + 1);
  });

  s.on('rm', (i) => {
    const r = rm();
    const n = parseInt(i, 10);
    if (!r || !r.q[n]) return;
    const was = n === r.cur;
    r.q.splice(n, 1);
    if (n < r.cur) r.cur--;
    save();
    qq(s.room);
    if (was) {
      if (r.q.length) {
        go(s.room, Math.min(n, r.q.length - 1));
      } else {
        r.cur = -1;
        setSt(r, false, 0, Date.now(), '');
        save();
        io.to(s.room).emit('stop', { seq: r.st.seq });
      }
    }
  });

  s.on('st', (d) => {
    const r = rm();
    if (!r || !isObj(d) || !canControl(r)) return;
    const t = Math.max(0, Math.min(+d.t || 0, 86400));
    setSt(r, !!d.playing, t, +d.at || Date.now(), s.id);
    save();
    // A todos, incluido el origen: el cliente reconoce su eco por `by` y no lo reaplica.
    io.to(s.room).emit('st', r.st);
  });

  // Latido del host: ancla el estado a su posición REAL cada pocos segundos
  // sin subir seq. Si el host se atora en buffering, la sala no se le escapa:
  // el invitado se frena/acelera suave hacia esa posición (evento 'sync').
  s.on('hb', (d) => {
    const r = rm();
    if (!r || !isObj(d) || !canControl(r) || r.cur < 0) return;
    const now = Date.now();
    if (s._hb && now - s._hb < 2000) return;
    // Un solo ancla: el dueño si está; si no, el primero que lata y siga dentro.
    if (r.owner !== s.k) {
      const cur = r.hbBy && io.sockets.sockets.get(r.hbBy);
      if (cur && cur.room === s.room && r.hbBy !== s.id) return;
      r.hbBy = s.id;
    }
    s._hb = now;
    const t = Math.max(0, Math.min(+d.t || 0, 86400));
    const stamp = (+d.at && Math.abs(+d.at - now) < 10000) ? +d.at : now;
    r.st = { playing: r.st.playing, t, at: stamp, seq: r.st.seq, by: r.st.by };
    s.to(s.room).emit('sync', r.st);
  });

  s.on('ti', (d) => {
    const r = rm();
    if (r && isObj(d) && Number.isInteger(d.i) && r.q[d.i] && !r.q[d.i].t) {
      r.q[d.i].t = str(d.t, 100);
      save();
      qq(s.room);
    }
  });

  // ---- Votación ----
  s.on('prop', (x) => {
    const r = rm();
    if (!r || !isObj(x) || !me()) return;
    if (cleanRoom(r)) { save(); qq(s.room); }
    const raw = str(x.id || x.fb || x.u, 600).trim();
    if (!raw) return;
    if (isFbItem(x) || FB_HOST.test(raw)) return s.emit('notice', FB_MSG);
    if (M3U8_URL.test(raw)) return s.emit('notice', M3U8_MSG);
    if (/^https?:\/\//i.test(raw)) {
      if (!MEDIA_URL.test(raw)) return;
    } else if (!YT_ID.test(raw)) return;
    r.votes = r.votes || [];
    if (r.votes.length >= 50 || r.votes.some((v) => v.id === raw)) return;
    r.votes.push({ id: raw, t: str(x.t, 100), by: me().n, v: [s.k] });
    save();
    sendVotes(s.room);
  });

  s.on('vote', (id) => {
    const r = rm();
    const v = r && r.votes && r.votes.find((x) => x.id === id);
    if (!v) return;
    const j = v.v.indexOf(s.k);
    if (j < 0) v.v.push(s.k); else v.v.splice(j, 1);
    save();
    sendVotes(s.room);
  });

  const take = (r, id) => {
    const i = r.votes.findIndex((v) => v.id === id);
    if (i < 0) return -1;
    const v = r.votes.splice(i, 1)[0];
    if (isUnsupportedVote(v)) return -1;
    const isUrl = /^https?:\/\//i.test(v.id);
    const media = isUrl && MEDIA_URL.test(v.id);
    const it = { id: media ? 'mp4' : v.id.slice(0, 11), t: v.t };
    if (media) it.u = fixDropboxUrl(v.id.slice(0, 600));
    r.q.push(it);
    return r.q.length - 1;
  };

  s.on('pick', (id, p) => {
    const r = rm();
    if (!r || !r.votes) return;
    if (cleanRoom(r)) { save(); qq(s.room); sendVotes(s.room); }
    const n = take(r, id);
    if (n < 0) return;
    save();
    qq(s.room);
    sendVotes(s.room);
    if (p || r.cur < 0) go(s.room, n);
  });

  s.on('win', () => {
    const r = rm();
    if (!r || !r.votes || !r.votes.length) return;
    if (cleanRoom(r)) { save(); qq(s.room); sendVotes(s.room); if (!r.votes.length) return; }
    const best = r.votes.reduce((a, b) => (b.v.length > a.v.length ? b : a));
    const n = take(r, best.id);
    save();
    qq(s.room);
    sendVotes(s.room);
    go(s.room, n);
  });

  // ---- Empezar juntos ----
  s.on('wait', (a) => {
    const r = rm();
    if (!r) return reply(a, { e: 'Sin sala' });
    if (!canControl(r)) return reply(a, { e: 'Solo el host puede empezar juntos' });
    if (r.cur < 0) return reply(a, { e: 'Primero agrega un video a la lista' });
    const t = r.st.t + (r.st.playing ? (Date.now() - r.st.at) / 1000 : 0);
    const token = crypto.randomBytes(8).toString('hex');
    r.waitToken = token;
    r.wait = { r: [s.k], t, token };
    setSt(r, false, t, Date.now(), s.id);
    save();
    io.to(s.room).emit('st', r.st);
    checkWait(s.room);
  });

  s.on('ready', () => {
    const r = rm();
    if (r && r.wait && !r.wait.r.includes(s.k)) {
      r.wait.r.push(s.k);
      checkWait(s.room);
    }
  });

  s.on('nowait', () => {
    const r = rm();
    if (r) {
      r.waitToken = null;
      cancelWait(s.room, r);
    }
  });

  // ---- Programar función ----
  s.on('sched', (d) => {
    const r = rm();
    if (!r || r.owner !== s.k) return;
    r.sch = isObj(d) && Number.isFinite(+d.ts) && +d.ts > 0 && +d.ts < 4102444800000 ? { ts: +d.ts, t: str(d.t, 40) } : null;
    save();
    io.to(s.room).emit('sch', r.sch);
  });

  s.on('del', (id) => {
    const r = db.rooms[id];
    if (r && r.owner === s.k) {
      io.to(id).emit('gone');
      delete db.rooms[id];
      for (const u of Object.values(db.users)) if (Array.isArray(u.rooms)) u.rooms = u.rooms.filter((x) => x !== id);
      save();
    }
  });


  // ---- Amigos e invitaciones ----
  s.on('fr:list', (a) => { if (me()) reply(a, frState(s.k)); });
  s.on('fr:add', (d, a) => {
    if (!me() || !isObj(d)) return reply(a, { e: 'Datos no válidos' });
    const u = ensureUser(me());
    const tk = byCode(d.code);
    if (!tk) return reply(a, { e: 'No encontré ese código de amigo' });
    if (tk === s.k) return reply(a, { e: 'Ese es tu propio código' });
    const t = ensureUser(db.users[tk]);
    if (u.blocked.includes(tk) || t.blocked.includes(s.k)) return reply(a, { e: 'No se puede agregar a esta persona' });
    if (u.friends.includes(tk)) return reply(a, { e: 'Ya son amigos' });
    if (u.reqOut.includes(tk)) return reply(a, { e: 'Ya le mandaste solicitud' });
    if (u.reqIn.includes(tk)) { // se cruzaron las solicitudes: quedan amigos
      u.reqIn = u.reqIn.filter((x) => x !== tk);
      t.reqOut = t.reqOut.filter((x) => x !== s.k);
      u.friends.push(tk); t.friends.push(s.k);
      save(); emitFr(s.k); emitFr(tk);
      notify(tk, 'CINEMA TOGETHER', u.n + ' aceptó tu solicitud de amistad', '/');
      return reply(a, { ok: true, friends: true });
    }
    if (u.reqOut.length >= 50 || t.reqIn.length >= 100) return reply(a, { e: 'Demasiadas solicitudes, espera un poco' });
    u.reqOut.push(tk); t.reqIn.push(s.k);
    save(); emitFr(s.k); emitFr(tk);
    for (const x of userSocks(tk)) x.emit('fr:req', { from: u.n, code: u.code });
    notify(tk, 'CINEMA TOGETHER', u.n + ' te mandó una solicitud de amistad', '/');
    reply(a, { ok: true });
  });
  s.on('fr:accept', (d, a) => {
    if (!me() || !isObj(d)) return reply(a, { e: 'Datos no válidos' });
    const u = ensureUser(me());
    const tk = byCode(d.code);
    if (!tk || !u.reqIn.includes(tk)) return reply(a, { e: 'Esa solicitud ya no está' });
    const t = ensureUser(db.users[tk]);
    u.reqIn = u.reqIn.filter((x) => x !== tk);
    t.reqOut = t.reqOut.filter((x) => x !== s.k);
    if (!u.friends.includes(tk)) u.friends.push(tk);
    if (!t.friends.includes(s.k)) t.friends.push(s.k);
    save(); emitFr(s.k); emitFr(tk);
    for (const x of userSocks(tk)) x.emit('fr:accepted', { from: u.n, code: u.code });
    notify(tk, 'CINEMA TOGETHER', u.n + ' aceptó tu solicitud de amistad', '/');
    reply(a, { ok: true });
  });
  s.on('fr:reject', (d, a) => {
    if (!me() || !isObj(d)) return reply(a, { e: 'Datos no válidos' });
    const u = ensureUser(me());
    const tk = byCode(d.code);
    if (tk) {
      u.reqIn = u.reqIn.filter((x) => x !== tk);
      const t = ensureUser(db.users[tk]);
      t.reqOut = t.reqOut.filter((x) => x !== s.k);
      save(); emitFr(s.k); emitFr(tk);
    }
    reply(a, { ok: true });
  });
  s.on('fr:remove', (d, a) => {
    if (!me() || !isObj(d)) return reply(a, { e: 'Datos no válidos' });
    const u = ensureUser(me());
    const tk = byCode(d.code);
    if (tk) {
      u.friends = u.friends.filter((x) => x !== tk);
      const t = ensureUser(db.users[tk]);
      t.friends = t.friends.filter((x) => x !== s.k);
      save(); emitFr(s.k); emitFr(tk);
    }
    reply(a, { ok: true });
  });
  s.on('fr:block', (d, a) => {
    if (!me() || !isObj(d)) return reply(a, { e: 'Datos no válidos' });
    const u = ensureUser(me());
    const tk = byCode(d.code);
    if (tk && tk !== s.k) {
      const t = ensureUser(db.users[tk]);
      u.friends = u.friends.filter((x) => x !== tk);
      t.friends = t.friends.filter((x) => x !== s.k);
      u.reqIn = u.reqIn.filter((x) => x !== tk);
      u.reqOut = u.reqOut.filter((x) => x !== tk);
      t.reqIn = t.reqIn.filter((x) => x !== s.k);
      t.reqOut = t.reqOut.filter((x) => x !== s.k);
      if (!u.blocked.includes(tk)) u.blocked.push(tk);
      save(); emitFr(s.k); emitFr(tk);
    }
    reply(a, { ok: true });
  });
  s.on('fr:unblock', (d, a) => {
    if (!me() || !isObj(d)) return reply(a, { e: 'Datos no válidos' });
    const u = ensureUser(me());
    const tk = byCode(d.code);
    if (tk) { u.blocked = u.blocked.filter((x) => x !== tk); save(); emitFr(s.k); }
    reply(a, { ok: true });
  });
  s.on('fr:invite', (d, a) => {
    if (!me() || !isObj(d)) return reply(a, { e: 'Datos no válidos' });
    const r = rm();
    if (!r || !s.room) return reply(a, { e: 'Primero entra a tu sala' });
    const u = ensureUser(me());
    const tk = byCode(d.code);
    if (!tk || !u.friends.includes(tk)) return reply(a, { e: 'Solo puedes invitar a tus amigos aceptados' });
    const t = ensureUser(db.users[tk]);
    if (t.blocked.includes(s.k)) return reply(a, { e: 'No se puede invitar a esta persona' });
    const inv = { id: crypto.randomBytes(6).toString('hex'), from: s.k, fromName: u.n, fromCode: u.code,
      room: s.room, roomName: r.name, ts: Date.now() };
    t.invites = [inv, ...t.invites.filter((i) => !(i.from === s.k && i.room === s.room))].slice(0, 20);
    save(); emitFr(tk);
    for (const x of userSocks(tk)) x.emit('fr:invite', { id: inv.id, from: u.n, fromCode: u.code, room: s.room, roomName: r.name, ts: inv.ts });
    notify(tk, 'CINEMA TOGETHER', u.n + ' te está invitando a ver una película', '/?sala=' + encodeURIComponent(s.room));
    reply(a, { ok: true, online: isOnline(tk) });
  });
  s.on('fr:inviteDismiss', (d) => {
    if (!me() || !isObj(d)) return;
    const u = ensureUser(me());
    u.invites = u.invites.filter((i) => i.id !== str(d.id, 30));
    save(); emitFr(s.k);
  });

  const leaveRoom = () => {
    const id = s.room;
    if (!id) return;
    const r = db.rooms[id];
    s.leave(id);
    s.room = null;
    if (r) {
      // Si había cuenta regresiva, al salir alguien se cancela el arranque.
      if (!r.wait && r.waitToken) r.waitToken = null;
      if (r.wait) {
        r.wait.r = r.wait.r.filter((k) => k !== s.k);
        checkWait(id);
      }
      io.to(id).emit('ppl', people(id));
    }
  };

  s.on('out', leaveRoom);
  s.on('disconnect', () => {
    const id = s.room;
    const r = id && db.rooms[id];
    if (r && !r.wait && r.waitToken) r.waitToken = null;
    if (r && r.wait) {
      r.wait.r = r.wait.r.filter((k) => k !== s.k);
      // No cancelar la espera de los demás solo por desconectarse uno:
      // se recalcula con los que quedan conectados.
      checkWait(id);
    }
    if (id && r) io.to(id).emit('ppl', people(id));
  });
});

(async () => {
  const d = await load();
  if (d) db = { users: d.users || {}, rooms: d.rooms || {}, tokens: d.tokens || {}, meta: d.meta || {} };
  for (const u of Object.values(db.users)) ensureUser(u);
  let cleaned = false;
  for (const r of Object.values(db.rooms)) cleaned = cleanRoom(r) || cleaned;
  if (cleaned) save();
  ensureVapid();
  srv.listen(process.env.PORT || 3000, () => console.log('Listo'));
})();
