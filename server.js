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
app.get('/', (q, r) => r.sendFile(__dirname + '/index.html'));
app.get('/manifest.json', (q, r) => r.sendFile(__dirname + '/manifest.json'));
app.use((err, q, r, next) => {
  if (err) return r.status(400).json({ e: 'Datos no válidos' });
  next();
});

// ---- Base de datos (Upstash Redis si hay variables; si no, archivo local) ----
const F = __dirname + '/data.json';
const UR = process.env.UPSTASH_URL;
const UT = process.env.UPSTASH_TOKEN;
let db = { users: {}, rooms: {}, tokens: {} };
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

function save() {
  clearTimeout(tm);
  tm = setTimeout(() => {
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
  }, 800);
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
  n: u.n,
  e: u.e || '',
  c: u.c || 0,
  photo: typeof u.photo === 'string' ? u.photo : '',
  frame: typeof u.frame === 'string' ? u.frame : 'none'
});
const MEDIA_URL = /https?:\/\/[^"'\s<>\\]+?\.(?:m3u8|mp4|webm|m4v|mov)(?:\?[^"'\s<>\\]*)?/i;
const FB_HOST = /^https?:\/\/(?:[\w-]+\.)?(?:facebook\.com|fb\.watch)\//i;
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
  db.users[k] = { n, h: '', rooms: [], e: '', c: 0, photo: '', frame: 'none' };
  r.json({ t: tok(k), ...prof(db.users[k]) });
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

function go(id, i) {
  const r = db.rooms[id];
  if (!r || !Number.isInteger(i) || i < 0 || i >= r.q.length) return;
  r.cur = i;
  r.st = { playing: true, t: 0, at: Date.now() };
  save();
  io.to(id).emit('go', { cur: i, at: r.st.at });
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
      rr.st = { playing: true, t, at: Date.now() };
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
    u.n = n;
    u.e = [...str(d.e, 60)].slice(0, 20).join('');
    u.c = [0, 1, 2, 3, 4, 5].includes(+d.c) ? +d.c : 0;
    if (typeof d.photo === 'string') u.photo = okPhoto(d.photo) ? d.photo : '';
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
      st: { playing: false, t: 0, at: Date.now() },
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

  // Videos de YouTube ({id,t}), Facebook embebido ({fb,t}) o directos ({u,t})
  s.on('add', (items, p) => {
    const r = rm();
    if (!r || !Array.isArray(items)) return;
    const n0 = r.q.length;
    for (const x of items.slice(0, 500)) {
      if (r.q.length >= 5000) break;
      if (!isObj(x)) continue;
      const raw = str(x.u || x.fb || x.id, 600).trim();
      if (!raw) continue;
      const isUrl = /^https?:\/\//i.test(raw);
      const media = isUrl && MEDIA_URL.test(raw);
      const page = isUrl && !media;
      // Solo se aceptan páginas de Facebook como embebido.
      if (page && !FB_HOST.test(raw)) continue;
      const id = media ? 'mp4' : page ? 'fb' : raw;
      if (!media && !page && !YT_ID.test(id)) continue;
      const it = { id, t: str(x.t, 100) };
      if (media) it.u = raw;
      if (page) it.fb = raw;
      r.q.push(it);
    }
    save();
    qq(s.room);
    if (r.q.length > n0 && (p || r.cur < 0)) go(s.room, n0);
  });

  s.on('play', (i) => go(s.room, Number(i)));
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
        r.st = { playing: false, t: 0, at: Date.now() };
        save();
        io.to(s.room).emit('stop');
      }
    }
  });

  s.on('st', (d) => {
    const r = rm();
    if (!r || !isObj(d)) return;
    const at = Math.abs((+d.at || 0) - Date.now()) < 4000 ? +d.at : Date.now();
    const t = Math.max(0, Math.min(+d.t || 0, 86400));
    r.st = { playing: !!d.playing, t, at };
    save();
    s.to(s.room).emit('st', r.st);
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
    const raw = str(x.id || x.fb, 600).trim();
    if (!raw) return;
    if (/^https?:\/\//i.test(raw)) {
      if (!MEDIA_URL.test(raw) && !FB_HOST.test(raw)) return;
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
    const isUrl = /^https?:\/\//i.test(v.id);
    const media = isUrl && MEDIA_URL.test(v.id);
    const it = { id: media ? 'mp4' : isUrl ? 'fb' : v.id.slice(0, 11), t: v.t };
    if (media) it.u = v.id.slice(0, 600);
    if (isUrl && !media) it.fb = v.id.slice(0, 600);
    r.q.push(it);
    return r.q.length - 1;
  };

  s.on('pick', (id, p) => {
    const r = rm();
    if (!r || r.owner !== s.k || !r.votes) return;
    const n = take(r, id);
    if (n < 0) return;
    save();
    qq(s.room);
    sendVotes(s.room);
    if (p || r.cur < 0) go(s.room, n);
  });

  s.on('win', () => {
    const r = rm();
    if (!r || r.owner !== s.k || !r.votes || !r.votes.length) return;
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
    if (r.cur < 0) return reply(a, { e: 'Primero agrega un video a la lista' });
    const t = r.st.t + (r.st.playing ? (Date.now() - r.st.at) / 1000 : 0);
    const token = crypto.randomBytes(8).toString('hex');
    r.waitToken = token;
    r.wait = { r: [s.k], t, token };
    r.st = { playing: false, t, at: Date.now() };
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
  if (d) db = { users: d.users || {}, rooms: d.rooms || {}, tokens: d.tokens || {} };
  srv.listen(process.env.PORT || 3000, () => console.log('Listo'));
})();
