constexpress=require('express'),http=require('http'),crypto=require('crypto'),fs=require('fs');
const{ Server }=require('socket.io');
constapp=express(),srv=http.createServer(app);
constio=newServer(srv,{maxHttpBufferSize: 1e7});
app.use(express.json({limit: '6mb'}));
app.get('/',(q,r)=>r.sendFile(__dirname+'/index.html'));

// ---- Base de datos (Upstash Redis si hay variables; si no, archivo local) ----
constF=__dirname+'/data.json';
constUR=process.env.UPSTASH_URL,UT=process.env.UPSTASH_TOKEN;
letdb={users: {},rooms: {},tokens: {}},tm;
asyncfunctionload(){
  try{
    if(UR){
      constr=awaitfetch(UR+'/get/db',{headers: {Authorization: 'Bearer '+UT}});
      constj=awaitr.json();
      if(j.result)returnJSON.parse(j.result);
    }elsereturnJSON.parse(fs.readFileSync(F));
  }catch(e){}
  returnnull;
}
functionsave(){
  clearTimeout(tm);
  tm=setTimeout(()=>{
    consts=JSON.stringify(db);
    if(UR)fetch(UR+'/set/db',{method: 'POST',headers: {Authorization: 'Bearer '+UT},body: s}).catch(()=>{});
    elsetry{fs.writeFileSync(F,s);}catch(e){}
  },800);
}

// ---- Utilidades ----
consthash=(p,s=crypto.randomBytes(8).toString('hex'))=>s+':'+crypto.scryptSync(p,s,32).toString('hex');
constok=(p,h)=>!!h&&hash(p,h.split(':')[0])===h;
consttok=k=>{constt=crypto.randomBytes(24).toString('hex');db.tokens[t]=k;save();returnt;};
constE=(r,m)=>r.status(400).json({e: m});
constent=s=>String(s).replace(/&amp;/g,'&').replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>');
constprof=u=>({
  n: u.n,
  e: u.e||'',
  c: u.c||0,
  photo: typeofu.photo==='string' ? u.photo : '',
  frame: typeofu.frame==='string' ? u.frame : 'rgb-spin'
});

// ---- Invitados (sin usuario ni clave) ----
app.post('/api/guest',(q,r)=>{
  if(Object.keys(db.users).length>5000)returnE(r,'Hay demasiados usuarios, intenta más tarde');
  constn=String(q.body.n||'').trim().slice(0,20)||('Invitado'+Math.floor(1000+Math.random()*9000));
  constk='u:'+crypto.randomBytes(8).toString('hex');
  db.users[k]={ n,h: '',rooms: [],e: '',c: 0,photo: '',frame: 'rgb-spin'};
  r.json({t: tok(k), ...prof(db.users[k])});
});

// ---- Listas y búsqueda de YouTube (necesita YOUTUBE_API_KEY) ----
app.get('/api/playlist',async(q,r)=>{
  constkey=process.env.YOUTUBE_API_KEY,list=String(q.query.list||'');
  if(!db.tokens[q.headers['x-t']])returnE(r,'Sin sesión');
  if(!key)returnr.json({nokey: true});
  if(!/^[\w-]+$/.test(list))returnE(r,'Lista no válida');
  constitems=[];
  letpage='';
  try{
    do{
      constu='https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId='+list+
        '&key='+key+(page ? '&pageToken='+page : '');
      constj=await(awaitfetch(u)).json();
      if(j.error)returnE(r,j.error.code===404 ? 'No encontré esa lista (¿es privada?)' : 'YouTube dijo: '+String(j.error.message||'').slice(0,80));
      for(constxofj.items||[]){
        consts=x.snippet;
        if(s&&s.resourceId&&s.title!=='Private video'&&s.title!=='Deleted video')
          items.push({id: s.resourceId.videoId,t: String(s.title).slice(0,100)});
      }
      page=j.nextPageToken||'';
    }while(page&&items.length<2000);
    r.json({ items });
  }catch(e){E(r,'No pude leer la lista');}
});

constcache=newMap();
app.get('/api/search',async(q,r)=>{
  constkey=process.env.YOUTUBE_API_KEY,s=String(q.query.q||'').trim().slice(0,80);
  if(!db.tokens[q.headers['x-t']])returnE(r,'Sin sesión');
  if(!key)returnr.json({nokey: true});
  if(!s)returnr.json({items: []});
  constc=cache.get(s);
  if(c&&Date.now()-c.ts<36e5)returnr.json({items: c.items});
  try{
    constu='https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&videoDuration=long&maxResults=20&relevanceLanguage=es&q='+
      encodeURIComponent(s)+'&key='+key;
    constj=await(awaitfetch(u)).json();
    if(j.error)returnE(r,'YouTube dijo: '+String(j.error.message||'').slice(0,80));
    constitems=(j.items||[]).filter(x=>x.id&&x.id.videoId).map(x=>({
      id: x.id.videoId,t: ent(x.snippet.title).slice(0,100),ch: ent(x.snippet.channelTitle||'').slice(0,40)
    }));
    cache.set(s,{ts: Date.now(), items });
    if(cache.size>500)cache.clear();
    r.json({ items });
  }catch(e){E(r,'No pude buscar');}
});

// ---- Resolver páginas externas (Cuevana y similares) a un .m3u8 / .mp4 ----
constUA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
constrc=newMap();
constMEDIA_URL=/https?:\/\/[^"'\s<>\\]+?\.(?:m3u8|mp4)(?:\?[^"'\s<>\\]*)?/i;
constfindMedia=h=>{
  constm=String(h).replace(/\\\//g,'/').match(MEDIA_URL);
  returnm?m[0]:null;
};
asyncfunctiongrab(u){
  constc=rc.get(u);
  if(c&&Date.now()-c.ts<36e5)returnc.src;
  constres=awaitfetch(u,{redirect: 'follow',signal: AbortSignal.timeout(12000),headers: {
    'User-Agent': UA,'Accept': 'text/html,application/xhtml+xml,*/*','Accept-Language': 'es-AR,es;q=0.9'
  }});
  if(!res.ok)thrownewError('http'+res.status);
  letsrc=findMedia(awaitres.text());
  if(!src){
    consthtml=awaitres.text();
    for(constmofhtml.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)){
      lets=m[1];
      if(s.startsWith('//'))s='https:'+s;
      if(!/^https?:/i.test(s))continue;
      try{
        constr2=awaitfetch(s,{redirect: 'follow',signal: AbortSignal.timeout(9000),headers: {'User-Agent': UA,'Referer': u}});
        src=findMedia(awaitr2.text());
        if(src)break;
      }catch(e){}
    }
  }
  if(!src)returnnull;
  rc.set(u,{ts: Date.now(),src});
  if(rc.size>300)rc.clear();
  returnsrc;
}
app.get('/api/resolve',async(q,r)=>{
  if(!db.tokens[q.headers['x-t']])returnE(r,'Sin sesión');
  constu=String(q.query.u||'').slice(0,600);
  if(!/^https?:\/\//i.test(u))returnE(r,'Enlace no válido');
  try{
    constsrc=awaitgrab(u);
    if(!src)returnr.json({e: 'no'});
    r.json({src});
  }catch(e){E(r,'No pude abrir la página');}
});

// ---- Salas ----
io.use((s,n)=>{
  constk=db.tokens[s.handshake.auth.t];
  if(!k||!db.users[k])returnn(newError('auth'));
  s.k=k;n();
});

constmembers=id=>[...(io.sockets.adapter.rooms.get(id)||[])];
constsocks=id=>members(id).map(i=>io.sockets.sockets.get(i)).filter(Boolean);
constkeys=id=>[...newSet(socks(id).map(x=>x.k))];
constpeople=id=>{
  constrm=db.rooms[id];
  if(!rm)return[];
  constseen=newSet();
  returnsocks(id).filter(x=>!seen.has(x.k)&&seen.add(x.k)).map(x=>{
    constu=db.users[x.k];
    return{
      n: u.n,
      e: u.e||'',
      c: u.c||0,
      photo: typeofu.photo==='string' ? u.photo : '',
      frame: typeofu.frame==='string' ? u.frame : 'rgb-spin',
      o: x.k===rm.owner
    };
  });
};
constpub=id=>{constr=db.rooms[id];return{ id,name: r.name,priv: r.priv,n: keys(id).length,sch: r.sch ? r.sch.ts : 0};};
constqq=id=>{constr=db.rooms[id];if(r)io.to(id).emit('q',{q: r.q,cur: r.cur});};

functionsendVotes(id){
  constr=db.rooms[id];
  if(!r)return;
  for(constxofsocks(id))x.emit('votes',(r.votes||[]).map(v=>({id: v.id,t: v.t,by: v.by,n: v.v.length,me: v.v.includes(x.k)})));
}

functiongo(id,i){
  constr=db.rooms[id];
  if(!r||i<0||i>=r.q.length)return;
  r.cur=i;r.st={playing: true,t: 0,at: Date.now()};
  save();io.to(id).emit('go',{cur: i,at: r.st.at});
}

constrdyInfo=id=>{
  constr=db.rooms[id];
  if(!r||!r.wait)return{on: false};
  constks=keys(id);
  return{on: true,n: ks.filter(k=>r.wait.r.includes(k)).length,total: ks.length};
};

functioncheckWait(id){
  constr=db.rooms[id];
  if(!r||!r.wait)return;
  constks=keys(id);
  if(ks.length&&ks.every(k=>r.wait.r.includes(k))){
    constt=r.wait.t;
    r.wait=null;
    io.to(id).emit('rdy',{on: false});
    io.to(id).emit('cd');
    setTimeout(()=>{
      constrr=db.rooms[id];
      if(!rr)return;
      rr.st={playing: true, t,at: Date.now()};
      io.to(id).emit('st',rr.st);
    },3000);
  }elseio.to(id).emit('rdy',rdyInfo(id));
}

io.on('connection',s=>{
  constme=()=>db.users[s.k];
  constrm=()=>db.rooms[s.room];
  s.on('now',a=>a(Date.now()));
  s.on('whoami',a=>a(prof(me())));

  s.on('prof',(d,a)=>{
    if(!d||typeofd!=='object')return;
    constn=String(d.n||'').trim().slice(0,20);
    if(!n)returna&&a({e: 1});
    constu=me();
    u.n=n;
    u.e=[...String(d.e||'')].slice(0,20).join('');
    u.c=[0,1,2,3,4,5].includes(+d.c) ? +d.c : 0;
    if(typeofd.photo==='string')u.photo=d.photo.slice(0,3500000);
    if(typeofd.frame==='string')u.frame=d.frame.slice(0,40);
    save();
    if(s.room&&db.rooms[s.room])io.to(s.room).emit('ppl',people(s.room));
    a&&a(prof(u));
  });

  s.on('my',a=>a(me().rooms.filter(i=>db.rooms[i]).map(i=>({ ...pub(i),own: db.rooms[i].owner===s.k}))));

  s.on('create',(d,a)=>{
    if(d.priv&&!String(d.pass||'').trim())returna({e: 'Pon una clave para la sala privada'});
    letid;
    do{ id=crypto.randomBytes(3).toString('hex').toUpperCase(); }while(db.rooms[id]);
    db.rooms[id]={
      name: String(d.name||'Sala').slice(0,30),owner: s.k,priv: !!d.priv,
      pass: d.priv ? hash(String(d.pass)) : '',q: [],cur: -1,st: {playing: false,t: 0,at: Date.now()},
      votes: [],sch: null,wait: null
    };
    me().rooms.push(id);save();a({ id });
  });

  s.on('join',(d,a)=>{
    constid=String(d.id||'').toUpperCase(),r=db.rooms[id];
    if(!r)returna({e: 'No existe esa sala'});
    constmine=me().rooms.includes(id);
    if(r.priv&&!mine&&!(d.pass&&ok(String(d.pass),r.pass)))returna({e: 'Clave incorrecta'});
    if(!mine){me().rooms.push(id);save();}
    if(s.room)s.leave(s.room);
    s.join(id);s.room=id;
    a({ id,name: r.name,own: r.owner===s.k,priv: r.priv,q: r.q,cur: r.cur,st: r.st,sch: r.sch||null});
    io.to(id).emit('ppl',people(id));
    sendVotes(id);
    if(r.wait)checkWait(id);
  });

  s.on('chat',m=>{if(rm())io.to(s.room).emit('chat',{n: me().n,e: me().e||'',m: String(m).slice(0,500)});});

  // Videos de YouTube ({id,t}), páginas embebidas ({fb,t}) o videos directos ({u,t})
  s.on('add',(items,p)=>{
    constr=rm();
    if(!r||!Array.isArray(items))return;
    constn0=r.q.length;
    for(constxofitems){
      if(r.q.length>=5000)break;
      if(!x)continue;
      constraw=String(x.u||x.fb||x.id||'').trim();
      if(!raw)continue;
      constisUrl=/^https?:\/\//i.test(raw);
      constmedia=isUrl&&MEDIA_URL.test(raw);
      constpage=isUrl&&!media;
      constid=media ? 'mp4' : page ? 'fb' : raw.slice(0,11);
      if(!id)continue;
      constit={id,t: String(x.t||'').slice(0,100)};
      if(media)it.u=raw.slice(0,600);
      if(page)it.fb=raw.slice(0,600);
      r.q.push(it);
    }
    save();qq(s.room);
    if(r.q.length>n0&&(p||r.cur<0))go(s.room,n0);
  });

  s.on('play',i=>go(s.room,i));
  s.on('next',from=>{constr=rm();if(r&&r.cur===from)go(s.room,r.cur+1);});

  s.on('rm',i=>{
    constr=rm();
    constn=parseInt(i,10);
    if(!r||!r.q[n])return;
    constwas=n===r.cur;
    r.q.splice(n,1);
    if(n<r.cur)r.cur--;
    save();qq(s.room);
    if(was)r.q.length ? go(s.room,Math.min(n,r.q.length-1)) : (r.cur=-1);
  });

  // Estado de reproducción: el que lo manda trae su hora ya calibrada con el servidor
  s.on('st',d=>{
    constr=rm();
    if(!r)return;
    constat=Math.abs((+d.at||0)-Date.now())<4000 ? +d.at : Date.now();
    r.st={playing: !!d.playing,t: +d.t||0, at };
    s.to(s.room).emit('st',r.st);
  });

  s.on('ti',d=>{
    constr=rm();
    if(r&&r.q[d.i]&&!r.q[d.i].t){r.q[d.i].t=String(d.t).slice(0,100);save();qq(s.room);}
  });

  // ---- Votación ----
  s.on('prop',x=>{
    constr=rm();
    if(!r||!x)return;
    constraw=String(x.id||x.fb||'').trim();
    if(!raw)return;
    r.votes=r.votes||[];
    constid=raw.slice(0,600);
    if(r.votes.length>=50||r.votes.some(v=>v.id===id))return;
    r.votes.push({ id,t: String(x.t||'').slice(0,100),by: me().n,v: [s.k]});
    save();sendVotes(s.room);
  });

  s.on('vote',id=>{
    constr=rm();
    constv=r&&r.votes&&r.votes.find(x=>x.id===id);
    if(!v)return;
    constj=v.v.indexOf(s.k);
    j<0 ? v.v.push(s.k) : v.v.splice(j,1);
    save();sendVotes(s.room);
  });

  consttake=(r,id)=>{
    consti=r.votes.findIndex(v=>v.id===id);
    if(i<0)return-1;
    constv=r.votes.splice(i,1)[0];
    constisUrl=/^https?:\/\//i.test(v.id);
    constmedia=isUrl&&MEDIA_URL.test(v.id);
    constit={id: media ? 'mp4' : isUrl ? 'fb' : v.id.slice(0,11),t: v.t};
    if(media)it.u=v.id.slice(0,600);
    if(isUrl&&!media)it.fb=v.id.slice(0,600);
    r.q.push(it);
    returnr.q.length-1;
  };

  s.on('pick',(id,p)=>{
    constr=rm();
    if(!r||r.owner!==s.k||!r.votes)return;
    constn=take(r,id);
    if(n<0)return;
    save();qq(s.room);sendVotes(s.room);
    if(p||r.cur<0)go(s.room,n);
  });

  s.on('win',()=>{
    constr=rm();
    if(!r||r.owner!==s.k||!r.votes||!r.votes.length)return;
    constbest=r.votes.reduce((a,b)=>b.v.length>a.v.length ? b : a);
    constn=take(r,best.id);
    save();qq(s.room);sendVotes(s.room);go(s.room,n);
  });

  // ---- Empezar juntos ----
  s.on('wait',a=>{
    constr=rm();
    if(!r)return;
    if(r.cur<0)returna&&a({e: 'Primero agrega un video a la lista'});
    constt=r.st.t+(r.st.playing ? (Date.now()-r.st.at)/1000 : 0);
    r.wait={r: [s.k], t };
    r.st={playing: false, t,at: Date.now()};
    io.to(s.room).emit('st',r.st);
    checkWait(s.room);
  });

  s.on('ready',()=>{
    constr=rm();
    if(r&&r.wait&&!r.wait.r.includes(s.k)){r.wait.r.push(s.k);checkWait(s.room);}
  });

  s.on('nowait',()=>{
    constr=rm();
    if(r&&r.wait){r.wait=null;io.to(s.room).emit('rdy',{on: false});}
  });

  // ---- Programar función ----
  s.on('sched',d=>{
    constr=rm();
    if(!r||r.owner!==s.k)return;
    r.sch=d&&+d.ts ? {ts: +d.ts,t: String(d.t||'').slice(0,40)} : null;
    save();io.to(s.room).emit('sch',r.sch);
  });

  s.on('del',id=>{
    constr=db.rooms[id];
    if(r&&r.owner===s.k){
      io.to(id).emit('gone');
      deletedb.rooms[id];
      for(constuofObject.values(db.users))u.rooms=u.rooms.filter(x=>x!==id);
      save();
    }
  });

  s.on('out',()=>{
    constid=s.room;
    if(id){s.leave(id);s.room=null;io.to(id).emit('ppl',people(id));checkWait(id);}
  });

  s.on('disconnect',()=>{
    constid=s.room;
    if(id&&db.rooms[id]){io.to(id).emit('ppl',people(id));checkWait(id);}
  });
});

(async()=>{
  constd=awaitload();
  if(d)db={users: d.users||{},rooms: d.rooms||{},tokens: d.tokens||{}};
  srv.listen(process.env.PORT||3000,()=>console.log('Listo'));
})();
