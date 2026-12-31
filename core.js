/* Fonctions de calcul : zones, coups de rame, exports FIT et GPX */
(function (g) {
  const ZONES = [
    { id:'B1', nom:'Endurance fondamentale', cad:[16,20], fc:[70,75],  reps:1, dur:60,  unit:'min', rec:0,   format:'45–90 min continu' },
    { id:'B2', nom:'Endurance active / force', cad:[18,22], fc:[75,85], reps:3, dur:15, unit:'min', rec:180, format:'2–3 × 15–20 min' },
    { id:'B3', nom:'Seuil anaérobie', cad:[22,26], fc:[85,92],          reps:3, dur:10, unit:'min', rec:180, format:'3 × 10 min' },
    { id:'B4', nom:'VO2 max / puissance aérobie', cad:[24,null], fc:[90,97], reps:4, dur:6, unit:'min', rec:240, format:'3–4 × 6–8 min' },
    { id:'B5', nom:'Allure course / lactique', cad:[32,null], fc:[95,100], reps:3, dur:500, unit:'m', rec:300, format:'2–3 × 500–1000 m' },
    { id:'B6', nom:'Départs / vitesse lancée', cad:null, fc:null,       reps:8, dur:20,  unit:'s',   rec:100, format:'6–10 × 15–30 s' },
    { id:'B7', nom:'Explosivité pure / alactique', cad:null, fc:null,   reps:8, dur:8,   unit:'s',   rec:90,  format:'6–10 × 5–10 s' }
  ];

  /* Détection des coups : marche quelle que soit l'orientation du téléphone */
  function StrokeDetector(opts) {
    let grav, lp = [0,0,0], cov = [1,0,0,0,1,0,0,0,1].map(v => v * 1e-3), axis = [0.577,0.577,0.577];
    let last = null, lastT = -1e9, armed = true, rms = 0, ints = [];
    const o = Object.assign({ threshold: 0.35 }, opts);
    return {
      set threshold(v) { o.threshold = v; },
      push(x, y, z, t) { /* t en secondes ; renvoie true à chaque nouveau coup */
        const a = [x,y,z];
        if (last === null) { grav = a.slice(); last = t; return false; }
        const dt = Math.min(0.2, Math.max(0.001, t - last)); last = t;
        const kg = dt / (2.5 + dt), kl = dt / (0.12 + dt), kc = dt / (6 + dt);
        for (let i = 0; i < 3; i++) { grav[i] += kg * (a[i] - grav[i]); lp[i] += kl * (a[i] - grav[i] - lp[i]); }
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i*3+j] += kc * (lp[i]*lp[j] - cov[i*3+j]);
        const v = [0,1,2].map(i => cov[i*3]*axis[0] + cov[i*3+1]*axis[1] + cov[i*3+2]*axis[2]);
        const n = Math.hypot(...v);
        if (n > 1e-9) axis = v.map(c => c / n);
        const s = lp[0]*axis[0] + lp[1]*axis[1] + lp[2]*axis[2];
        rms += kc * (s*s - rms);
        const th = Math.max(o.threshold, 0.8 * Math.sqrt(rms));
        if (s < -0.3 * th) armed = true;
        if (armed && s > th && t - lastT >= 1.15) { /* 52 coups/min au maximum */
          armed = false;
          const d = t - lastT; lastT = t;
          if (d < 6) { ints.push(d); if (ints.length > 4) ints.shift(); } else ints = [];
          return true;
        }
        return false;
      },
      rate(t) {
        if (!ints.length || t - lastT > 6) return 0;
        const s = ints.slice().sort((a,b) => a-b), m = s.length >> 1;
        const med = s.length % 2 ? s[m] : (s[m-1] + s[m]) / 2;
        return 60 / Math.max(med, t - lastT - 1);
      }
    };
  }

  /* ---------- FIT ---------- */
  const T = { enum:[0x00,1,0xFF], u8:[0x02,1,0xFF], u16:[0x84,2,0xFFFF], s32:[0x85,4,0x7FFFFFFF], u32:[0x86,4,0xFFFFFFFF], u32z:[0x8C,4,0] };
  const CRC = [0,0xCC01,0xD801,0x1400,0xF001,0x3C00,0x2800,0xE401,0xA001,0x6C00,0x7800,0xB401,0x5000,0x9C01,0x8801,0x4400];
  function crc16(bytes) {
    let c = 0;
    for (const b of bytes) {
      let t = CRC[c & 15]; c = (c >> 4) & 0x0FFF; c ^= t ^ CRC[b & 15];
      t = CRC[c & 15]; c = (c >> 4) & 0x0FFF; c ^= t ^ CRC[(b >> 4) & 15];
    }
    return c;
  }
  const fitTime = ms => Math.round(ms / 1000) - 631065600;
  const has = v => v !== null && v !== undefined && isFinite(v);

  function stats(samples) {
    const col = k => samples.map(s => s[k]).filter(v => has(v) && v > 0);
    const avg = a => a.length ? a.reduce((x,y) => x+y, 0) / a.length : null;
    const max = a => a.length ? a.reduce((x,y) => Math.max(x,y)) : null;
    const hr = col('hr'), cad = col('cad');
    return { avgHr: avg(hr), maxHr: max(hr), avgCad: avg(cad), maxCad: max(cad), maxSpeed: max(col('speed')) };
  }

  function encodeFit(session) {
    const out = [], defs = [];
    const put = (v, size) => { for (let i = 0; i < size; i++) out.push(Math.floor(v / 2 ** (8*i)) & 0xFF); };
    function msg(local, global, fields) { /* [numéro, type, valeur] */
      const sig = global + ':' + fields.map(f => f[0]).join(',');
      if (defs[local] !== sig) {
        defs[local] = sig;
        out.push(0x40 | local, 0, 0); put(global, 2); out.push(fields.length);
        for (const [num, type] of fields) out.push(num, T[type][1], T[type][0]);
      }
      out.push(local);
      for (const [, type, val] of fields) put(has(val) ? (Math.round(val) >>> 0) : T[type][2], T[type][1]);
    }
    const S = session.samples, t0 = fitTime(session.start), t1 = fitTime(session.end);
    const semi = d => has(d) ? d * (2147483648 / 180) : null;
    const scale = (v, k) => has(v) ? v * k : null;
    const elapsed = Math.max(0, (session.end - session.start));

    msg(0, 0, [[0,'enum',4],[1,'u16',255],[2,'u16',1],[3,'u32z',(t0 >>> 0) || 1],[4,'u32',t0]]);
    msg(1, 21, [[253,'u32',t0],[0,'enum',0],[1,'enum',0]]);
    for (const s of S) msg(2, 20, [
      [253,'u32',fitTime(s.t)], [0,'s32',semi(s.lat)], [1,'s32',semi(s.lon)],
      [2,'u16',has(s.ele) ? (s.ele + 500) * 5 : null],
      [3,'u8',s.hr || null], [4,'u8',has(s.cad) ? Math.min(254, s.cad) : null],
      [5,'u32',scale(s.dist,100)], [6,'u16',scale(s.speed,1000)], [19,'u32',s.strokes]
    ]);
    msg(1, 21, [[253,'u32',t1],[0,'enum',0],[1,'enum',4]]);

    const totals = (samples, start, end, dist, strokes) => {
      const st = stats(samples), dur = Math.max(0, end - start);
      return { st, dur, dist, strokes, speed: dur ? dist / (dur/1000) : 0 };
    };
    /* un tour par phase (effort, récupération) */
    const laps = [];
    S.forEach((s, i) => { if (!laps.length || s.lap !== S[laps[laps.length-1]].lap) laps.push(i); });
    if (!laps.length) laps.push(0);
    laps.forEach((from, k) => {
      const to = k + 1 < laps.length ? laps[k+1] : S.length;
      const start = k === 0 ? session.start : S[from].t;
      const end = k + 1 < laps.length ? S[to].t : session.end;
      const base = k === 0 ? { dist:0, strokes:0 } : S[from-1];
      const top = S[to-1] || { dist:0, strokes:0 };
      const x = totals(S.slice(from, to), start, end, top.dist - base.dist, top.strokes - base.strokes);
      msg(3, 19, [[254,'u16',k],[253,'u32',fitTime(end)],[0,'enum',9],[1,'enum',1],[2,'u32',fitTime(start)],
        [7,'u32',x.dur],[8,'u32',x.dur],[9,'u32',x.dist*100],[10,'u32',x.strokes],
        [13,'u16',x.speed*1000],[14,'u16',scale(x.st.maxSpeed,1000)],
        [15,'u8',x.st.avgHr],[16,'u8',x.st.maxHr],[17,'u8',x.st.avgCad],[18,'u8',x.st.maxCad],[25,'enum',15]]);
    });
    const all = totals(S, session.start, session.end, session.distance, session.strokes);
    msg(4, 18, [[254,'u16',0],[253,'u32',t1],[0,'enum',8],[1,'enum',1],[2,'u32',t0],[5,'enum',15],[6,'enum',0],
      [7,'u32',elapsed],[8,'u32',elapsed],[9,'u32',session.distance*100],[10,'u32',session.strokes],
      [14,'u16',all.speed*1000],[15,'u16',scale(all.st.maxSpeed,1000)],
      [16,'u8',all.st.avgHr],[17,'u8',all.st.maxHr],[18,'u8',all.st.avgCad],[19,'u8',all.st.maxCad],
      [25,'u16',0],[26,'u16',laps.length]]);
    msg(5, 34, [[253,'u32',t1],[0,'u32',elapsed],[1,'u16',1],[2,'enum',0],[3,'enum',26],[4,'enum',1]]);

    const head = [14, 0x10, 0x54, 0x08];
    for (let i = 0; i < 4; i++) head.push((out.length >>> (8*i)) & 0xFF);
    head.push(0x2E, 0x46, 0x49, 0x54);
    const hc = crc16(head); head.push(hc & 0xFF, hc >> 8);
    const body = head.concat(out), c = crc16(body); body.push(c & 0xFF, c >> 8);
    return new Uint8Array(body);
  }

  function encodeGpx(session) {
    const pts = session.samples.filter(s => has(s.lat)).map(s =>
      `<trkpt lat="${s.lat.toFixed(7)}" lon="${s.lon.toFixed(7)}">${has(s.ele)?`<ele>${s.ele.toFixed(1)}</ele>`:''}<time>${new Date(s.t).toISOString()}</time>` +
      `<extensions><gpxtpx:TrackPointExtension>${s.hr?`<gpxtpx:hr>${s.hr}</gpxtpx:hr>`:''}<gpxtpx:cad>${Math.round(s.cad||0)}</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions></trkpt>`);
    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Aviron KATCAR" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
<trk><name>Aviron ${session.zone || 'libre'}</name><type>rowing</type><trkseg>
${pts.join('\n')}
</trkseg></trk></gpx>`;
  }

  /* ---------- Ponts, écluses, barrages (données OpenStreetMap) ---------- */
  const M = 111195; /* mètres par degré */
  const toXY = (p, o) => [(p[1] - o[1]) * M * Math.cos(o[0] * Math.PI / 180), (p[0] - o[0]) * M];
  const dist = (a, b) => Math.hypot(...toXY(b, a));
  const obstacleQuery = (lat, lon) => `[out:json][timeout:25];
way(around:5000,${lat},${lon})["waterway"~"^(river|canal|fairway)$"]->.w;
.w out geom;
(way(around:5000,${lat},${lon})["bridge"]["highway"]; way(around:5000,${lat},${lon})["bridge"]["railway"];); out geom;
(nwr(around:5000,${lat},${lon})["waterway"~"^(weir|dam|lock_gate)$"]; nwr(around:5000,${lat},${lon})["lock"="yes"];); out geom;`;

  function crossing(a, b, c, d) { /* intersection de deux segments [lat,lon] */
    const x = [b[0]-a[0], b[1]-a[1]], y = [d[0]-c[0], d[1]-c[1]], den = x[0]*y[1] - x[1]*y[0];
    if (!den) return null;
    const t = ((c[0]-a[0])*y[1] - (c[1]-a[1])*y[0]) / den, u = ((c[0]-a[0])*x[1] - (c[1]-a[1])*x[0]) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0]+t*x[0], a[1]+t*x[1]] : null;
  }
  function densify(pts) { /* un point tous les 10 m au plus */
    const out = pts.slice(0, 1);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i-1], b = pts[i], n = Math.max(1, Math.ceil(dist(a, b) / 10));
      for (let k = 1; k <= n; k++) out.push([a[0] + (b[0]-a[0])*k/n, a[1] + (b[1]-a[1])*k/n]);
    }
    return out;
  }
  function parseObstacles(json) {
    const geo = e => (e.geometry || (e.members || []).flatMap(m => m.geometry || (m.lat ? [m] : [])) || []).filter(Boolean).map(p => [p.lat, p.lon]);
    const water = json.elements.filter(e => /^(river|canal|fairway)$/.test(e.tags?.waterway) && !e.tags.bridge).map(geo);
    const found = [];
    for (const e of json.elements) {
      const t = e.tags || {}, pts = e.type === 'node' ? [[e.lat, e.lon]] : geo(e);
      if (!pts.length) continue;
      if (/^(weir|dam)$/.test(t.waterway)) found.push({ type:'barrage', name:t.name || '', pts:densify(pts) });
      else if (t.waterway === 'lock_gate' || t.lock === 'yes') found.push({ type:'écluse', name:t.lock_name || t.name || '', pts:densify(pts) });
      else if (t.bridge && t.bridge !== 'no' && (t.highway || t.railway)) {
        const hits = [];
        for (let i = 1; i < pts.length; i++) for (const w of water) for (let j = 1; j < w.length; j++) {
          const p = crossing(pts[i-1], pts[i], w[j-1], w[j]);
          if (p) hits.push(p);
        }
        if (hits.length) found.push({ type:'pont', name:t['bridge:name'] || t.name || '', pts:hits });
      }
    }
    /* regroupe les éléments voisins (deux voies d'un pont, portes d'une écluse) */
    const list = [];
    for (const f of found) {
      const same = list.find(g => g.type === f.type && g.pts.some(a => f.pts.some(b => dist(a, b) < 40)));
      if (same) { same.pts.push(...f.pts); same.name = same.name || f.name; } else list.push(f);
    }
    list.forEach((o, i) => o.id = i);
    return list;
  }
  /* obstacle le plus urgent devant le bateau ; heading = null à l'arrêt */
  function nextObstacle(list, pos, heading) {
    let best = null;
    for (const o of list) {
      let d = Infinity, near;
      for (const p of o.pts) { const x = dist(pos, p); if (x < d) { d = x; near = p; } }
      const danger = o.type !== 'pont';
      if (d > (danger ? 300 : 200)) continue;
      let ahead = false;
      if (heading !== null) {
        const [x, y] = toXY(near, pos), diff = Math.abs(((Math.atan2(x, y) * 180 / Math.PI - heading + 540) % 360) - 180);
        ahead = diff < 70 || d < 15;
      }
      if (!ahead && !(danger && d <= 200)) continue; /* barrage proche : toujours signalé */
      const rank = d - (danger ? 1000 : 0);
      if (!best || rank < best.rank) best = { o, d, rank, danger };
    }
    return best;
  }

  g.Core = { obstacleQuery, parseObstacles, nextObstacle, ZONES, StrokeDetector, encodeFit, encodeGpx, stats };
})(typeof window !== 'undefined' ? window : globalThis);
