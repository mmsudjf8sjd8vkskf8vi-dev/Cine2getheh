const express = require('express'), http = require('http'), crypto = require('crypto'), fs = require('fs');
const { Server } = require('socket.io');
const app = express(), srv = http.createServer(app);
const io = new Server(srv, { maxHttpBufferSize: 1e7 });
app.use(express.json({ limit: '6mb' }));
app.get('/', (q, r) => r.sendFile(__dirname + '/index.html'));

// ---- Base de datos (Upstash Redis si hay variables; si no, archivo local) ----
const F = __dirname + '/data.json';
const UR = process.env.UPSTASH_URL, UT = process.env.UPSTASH_TOKEN;
let db = { users: {}, rooms: {}, tokens: {} }, tm;
async function load() {
  try {
    if (UR) {
      const r = await fetch(UR + '/get/db', { headers: { Authorization: 'Bearer ' + UT } });
      const j = await r.json();
      if (j.result) return JSON.parse(j.result);
    } else return JSON.parse(fs.readFileSync(F));
  } catch (e) {}
  return null;
}
function save() {
  clearTimeout(tm);
  tm = setTimeout(() => {
    const s = JSON.stringify(db);
    if (UR) fetch(UR + '/set/db', { method: 'POST', headers: { Authorization: 'Bearer ' + UT }, body: s }).catch(() => {});
    else try { fs.writeFileSync(F, s); } catch (e) {}
  }, 800);
}

// ---- Utilidades ----
const hash = (p, s = crypto.randomBytes(8).toString('hex')) => s + ':' + crypto.scryptSync(p, s, 32).toString('hex');
const ok = (p, h) => !!h && hash(p, h.split(':')[0]) === h;
const tok = k => { const t = crypto.randomBytes(24).toString('hex'); db.tokens[t] = k; save(); return t; };
const E = (r, m) => r.status(400).json({ e: m });
const ent = s => String(s).replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const prof = u => ({
  n: u.n,
  e: u.e || '',
  c: u.c || 0,
  photo: typeof u.photo === 'string' ? u.photo : '',
  frame: typeof u.frame === 'string' ? u.frame : 'rgb-spin'
});

// ---- Invitados (sin usuario ni clave) ----
app.post('/api/guest', (q, r) => {
  if (Object.keys(db.users).length > 5000) return E(r, 'Hay demasiados usuarios, intenta más tarde');
  const n = String(q.body.n || '').trim().slice(0, 20) || ('Invitado' + Math.floor(1000 + Math.random() * 9000));
  const k = 'u:' + crypto.randomBytes(8).toString('hex');
  db.users[k] = { n, h: '', rooms: [], e: '', c: 0, photo: '', frame: 'rgb-spin' };
  r.json({ t: tok(k), ...prof(db.users[k]) });
});

// ---- Listas y búsqueda de YouTube (necesita YOUTUBE_API_KEY) ----
app.get('/api/playlist', async (q, r) => {
  const key = process.env.YOUTUBE_API_KEY, list = String(q.query.list || '');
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
      if (j.error) return E(r, j.error.code === 404 ? 'No encontré esa lista (¿es privada?)' : 'YouTube dijo: ' + String(j.error.message || '').slice(0, 80));
      for (const x of j.items || []) {
        const s = x.snippet;
        if (s && s.resourceId && s.title !== 'Private video' && s.title !== 'Deleted video')
          items.push({ id: s.resourceId.videoId, t: String(s.title).slice(0, 100) });
      }
      page = j.nextPageToken || '';
    } while (page && items.length < 2000);
    r.json({ items });
  } catch (e) { E(r, 'No pude leer la lista'); }
});

const cache = new Map();
app.get('/api/search', async (q, r) => {
  const key = process.env.YOUTUBE_API_KEY, s = String(q.query.q || '').trim().slice(0, 80);
  if (!db.tokens[q.headers['x-t']]) return E(r, 'Sin sesión');
  if (!key) return r.json({ nokey: true });
  if (!s) return r.json({ items: [] });
  const c = cache.get(s);
  if (c && Date.now() - c.ts < 36e5) return r.json({ items: c.items });
  try {
    const u = 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&videoDuration=long&maxResults=20&relevanceLanguage=es&q=' +
      encodeURIComponent(s) + '&key=' + key;
    const j = await (await fetch(u)).json();
    if (j.error) return E(r, 'YouTube dijo: ' + String(j.error.message || '').slice(0, 80));
    const items = (j.items || []).filter(x => x.id && x.id.videoId).map(x => ({
      id: x.id.videoId, t: ent(x.snippet.title).slice(0, 100), ch: ent(x.snippet.channelTitle || '').slice(0, 40)
    }));
    cache.set(s, { ts: Date.now(), items });
    r.json({ items });
  } catch (e) { E(r, 'No pude buscar'); }
});

// ---- Salas ----
io.use((s, n) => {
  const k = db.tokens[s.handshake.auth.t];
  if (!k || !db.users[k]) return n(new Error('auth'));
  s.k = k; n();
});
const members = id => [...(io.sockets.adapter.rooms.get(id) || [])];
const socks = id => members(id).map(i => io.sockets.sockets.get(i)).filter(Boolean);
const keys = id => [...new Set(socks(id).map(x => x.k))];
const people = id => {
  const rm = db.rooms[id];
  if (!rm) return [];
  const seen = new Set();
  return socks(id).filter(x => !seen.has(x.k) && seen.add(x.k)).map(x => {
    const u = db.users[x.k];
    return {
      n: u.n,
      e: u.e || '',
      c: u.c || 0,
      photo: typeof u.photo === 'string' ? u.photo : '',
      frame: typeof u.frame === 'string' ? u.frame : 'rgb-spin',
      o: x.k === rm.owner
    };
  });
};
const pub = id => { const r = db.rooms[id]; return { id, name: r.name, priv: r.priv, n: keys(id).length, sch: r.sch ? r.sch.ts : 0 }; };
const qq = id => { const r = db.rooms[id]; if (r) io.to(id).emit('q', { q: r.q, cur: r.cur }); };

function sendVotes(id) {
  const r = db.rooms[id];
  if (!r) return;
  for (const x of socks(id)) x.emit('votes', (r.votes || []).map(v => ({ id: v.id, t: v.t, by: v.by, n: v.v.length, me: v.v.includes(x.k) })));
}
function go(id, i) {
  const r = db.rooms[id];
  if (!r || i < 0 || i >= r.q.length) return;
  r.cur = i; r.st = { playing: true, t: 0, at: Date.now() };
  save(); io.to(id).emit('go', { cur: i, at: r.st.at });
}
const rdyInfo = id => {
  const r = db.rooms[id];
  if (!r || !r.wait) return { on: false };
  const ks = keys(id);
  return { on: true, n: ks.filter(k => r.wait.r.includes(k)).length, total: ks.length };
};
function checkWait(id) {
  const r = db.rooms[id];
  if (!r || !r.wait) return;
  const ks = keys(id);
  if (ks.length && ks.every(k => r.wait.r.includes(k))) {
    const t = r.wait.t;
    r.wait = null;
    io.to(id).emit('rdy', { on: false });
    io.to(id).emit('cd');
    setTimeout(() => {
      const rr = db.rooms[id];
      if (!rr) return;
      rr.st = { playing: true, t, at: Date.now() };
      io.to(id).emit('st', rr.st);
    }, 3000);
  } else io.to(id).emit('rdy', rdyInfo(id));
}

io.on('connection', s => {
  const me = () => db.users[s.k];
  const rm = () => db.rooms[s.room];

  s.on('now', a => a(Date.now()));
  s.on('whoami', a => a(prof(me())));

  s.on('prof', (d, a) => {
    if (!d || typeof d !== 'object') return;
    const n = String(d.n || '').trim().slice(0, 20);
    if (!n) return a && a({ e: 1 });
    const u = me();
    u.n = n;
    u.e = [...String(d.e || '')].slice(0, 2).join('');
    u.c = [0, 1, 2, 3, 4, 5].includes(+d.c) ? +d.c : 0;
    if (typeof d.photo === 'string') u.photo = d.photo.slice(0, 3500000);
    if (typeof d.frame === 'string') u.frame = d.frame.slice(0, 40);
    save();
    if (s.room && db.rooms[s.room]) io.to(s.room).emit('ppl', people(s.room));
    a && a(prof(u));
  });

  s.on('my', a => a(me().rooms.filter(i => db.rooms[i]).map(i => ({ ...pub(i), own: db.rooms[i].owner === s.k }))));

  s.on('create', (d, a) => {
    if (d.priv && !String(d.pass || '').trim()) return a({ e: 'Pon una clave para la sala privada' });
    const id = crypto.randomBytes(3).toString('hex').toUpperCase();
    db.rooms[id] = {
      name: String(d.name || 'Sala').slice(0, 30), owner: s.k, priv: !!d.priv,
      pass: d.priv ? hash(String(d.pass)) : '', q: [], cur: -1, st: { playing: false, t: 0, at: Date.now() },
      votes: [], sch: null, wait: null
    };
    me().rooms.push(id); save(); a({ id });
  });

  s.on('join', (d, a) => {
    const id = String(d.id || '').toUpperCase(), r = db.rooms[id];
    if (!r) return a({ e: 'No existe esa sala' });
    const mine = me().rooms.includes(id);
    if (r.priv && !mine && !(d.pass && ok(String(d.pass), r.pass))) return a({ e: 'Clave incorrecta' });
    if (!mine) { me().rooms.push(id); save(); }
    if (s.room) s.leave(s.room);
    s.join(id); s.room = id;
    a({ id, name: r.name, own: r.owner === s.k, priv: r.priv, q: r.q, cur: r.cur, st: r.st, sch: r.sch || null });
    io.to(id).emit('ppl', people(id));
    sendVotes(id);
    if (r.wait) checkWait(id);
  });

  s.on('chat', m => { if (rm()) io.to(s.room).emit('chat', { n: me().n, e: me().e || '', m: String(m).slice(0, 500) }); });

  // Videos de YouTube ({id,t}) o videos directos ({u,t})
  s.on('add', (items, p) => {
    const r = rm();
    if (!r || !Array.isArray(items)) return;
    const n0 = r.q.length;
    for (const x of items) {
      if (r.q.length >= 5000) break;
      if (!x) continue;
      const u = /^https?:\/\/\S+$/i.test(String(x.u || '')) ? String(x.u).slice(0, 600) : '';
      const id = u ? 'mp4' : String(x.id || '').slice(0, 11);
      if (!id) continue;
      const it = { id, t: String(x.t || '').slice(0, 100) };
      if (u) it.u = u;
      r.q.push(it);
    }
    save(); qq(s.room);
    if (r.q.length > n0 && (p || r.cur < 0)) go(s.room, n0);
  });

  s.on('play', i => go(s.room, i));
  s.on('next', from => { const r = rm(); if (r && r.cur === from) go(s.room, r.cur + 1); });

  s.on('rm', i => {
    const r = rm();
    if (!r || !r.q[i]) return;
    const was = i === r.cur;
    r.q.splice(i, 1);
    if (i < r.cur) r.cur--;
    save(); qq(s.room);
    if (was) r.q.length ? go(s.room, Math.min(i, r.q.length - 1)) : (r.cur = -1);
  });

  // Estado de reproducción: el que lo manda trae su hora ya calibrada con el servidor
  s.on('st', d => {
    const r = rm();
    if (!r) return;
    const at = Math.abs((+d.at || 0) - Date.now()) < 4000 ? +d.at : Date.now();
    r.st = { playing: !!d.playing, t: +d.t || 0, at };
    s.to(s.room).emit('st', r.st);
  });

  s.on('ti', d => {
    const r = rm();
    if (r && r.q[d.i] && !r.q[d.i].t) { r.q[d.i].t = String(d.t).slice(0, 100); save(); qq(s.room); }
  });

  // ---- Votación ----
  s.on('prop', x => {
    const r = rm();
    if (!r || !x || !x.id) return;
    r.votes = r.votes || [];
    const id = String(x.id).slice(0, 11);
    if (r.votes.length >= 50 || r.votes.some(v => v.id === id)) return;
    r.votes.push({ id, t: String(x.t || '').slice(0, 100), by: me().n, v: [s.k] });
    save(); sendVotes(s.room);
  });
  s.on('vote', id => {
    const r = rm();
    const v = r && r.votes && r.votes.find(x => x.id === id);
    if (!v) return;
    const j = v.v.indexOf(s.k);
    j < 0 ? v.v.push(s.k) : v.v.splice(j, 1);
    save(); sendVotes(s.room);
  });
  const take = (r, id) => {
    const i = r.votes.findIndex(v => v.id === id);
    if (i < 0) return -1;
    const v = r.votes.splice(i, 1)[0];
    r.q.push({ id: v.id, t: v.t });
    return r.q.length - 1;
  };
  s.on('pick', (id, p) => {
    const r = rm();
    if (!r || r.owner !== s.k || !r.votes) return;
    const n = take(r, id);
    if (n < 0) return;
    save(); qq(s.room); sendVotes(s.room);
    if (p || r.cur < 0) go(s.room, n);
  });
  s.on('win', () => {
    const r = rm();
    if (!r || r.owner !== s.k || !r.votes || !r.votes.length) return;
    const best = r.votes.reduce((a, b) => b.v.length > a.v.length ? b : a);
    const n = take(r, best.id);
    save(); qq(s.room); sendVotes(s.room); go(s.room, n);
  });

  // ---- Empezar juntos ----
  s.on('wait', a => {
    const r = rm();
    if (!r) return;
    if (r.cur < 0) return a && a({ e: 'Primero agrega un video a la lista' });
    const t = r.st.t + (r.st.playing ? (Date.now() - r.st.at) / 1000 : 0);
    r.wait = { r: [s.k], t };
    r.st = { playing: false, t, at: Date.now() };
    io.to(s.room).emit('st', r.st);
    checkWait(s.room);
  });
  s.on('ready', () => {
    const r = rm();
    if (r && r.wait && !r.wait.r.includes(s.k)) { r.wait.r.push(s.k); checkWait(s.room); }
  });
  s.on('nowait', () => {
    const r = rm();
    if (r && r.wait) { r.wait = null; io.to(s.room).emit('rdy', { on: false }); }
  });

  // ---- Programar función ----
  s.on('sched', d => {
    const r = rm();
    if (!r || r.owner !== s.k) return;
    r.sch = d && +d.ts ? { ts: +d.ts, t: String(d.t || '').slice(0, 40) } : null;
    save(); io.to(s.room).emit('sch', r.sch);
  });

  s.on('del', id => {
    const r = db.rooms[id];
    if (r && r.owner === s.k) {
      io.to(id).emit('gone');
      delete db.rooms[id];
      for (const u of Object.values(db.users)) u.rooms = u.rooms.filter(x => x !== id);
      save();
    }
  });

  s.on('out', () => {
    const id = s.room;
    if (id) { s.leave(id); s.room = null; io.to(id).emit('ppl', people(id)); checkWait(id); }
  });
  s.on('disconnect', () => {
    const id = s.room;
    if (id && db.rooms[id]) { io.to(id).emit('ppl', people(id)); checkWait(id); }
  });
});

(async () => {
  const d = await load();
  if (d) db = { users: d.users || {}, rooms: d.rooms || {}, tokens: d.tokens || {} };
  srv.listen(process.env.PORT || 3000, () => console.log('Listo'));
})();
