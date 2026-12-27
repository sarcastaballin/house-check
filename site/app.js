'use strict';
const $ = s => document.querySelector(s);
const PAGE = location.origin + location.pathname;
const DRAFT = 'https://tiledimageservices2.arcgis.com/nLl0k0Mja5hnSeSl/arcgis/rest/services/MAAPNext_FloodHazardZones/ImageServer/tile/';
const FEMA = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer';
const COUNTY = 'https://services2.arcgis.com/nLl0k0Mja5hnSeSl/arcgis/rest/services/FEMA_Effective_Floodplains/FeatureServer/0/query';
const PARCEL = 'https://www.gis.hctx.net/arcgis/rest/services/HCAD/Parcels/MapServer/0/query';
const PLACE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer/4/query';
const EPA = 'https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/FAC_Superfund_Site_Boundaries_EPA_Public/FeatureServer/0/query';
const GEO = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates';

// Zones, worst first by rank
const Z = {
  4: {t: 'Floodway', d: 'The channel itself in a flood: deep, fast water.', c: 'bad', rgb: [122, 1, 119]},
  3: {t: '100-year floodplain', d: 'At least a 1% chance of flooding every year.', c: 'bad', rgb: [33, 102, 172]},
  2: {t: '500-year floodplain', d: 'A 0.2% to 1% chance of flooding every year.', c: 'warn', rgb: [103, 169, 207]},
  1: {t: 'Community flooding area', d: 'The draft\'s category for street and neighborhood flooding.', c: 'warn', rgb: [230, 159, 0]},
  0: {t: 'Not in a mapped flood zone', d: 'It can still flood; mapped zones miss a lot of street flooding.', c: 'ok'}
};
const DRAFT_RANK = {2: 4, 1: 3, 3: 2, 4: 1};   // service's cell value -> rank
// FBI, offenses per 1,000 residents a year, 2023-2025
const RATES = {'Houston':[10.5,42.4],'Humble':[9.2,98.5],'Pasadena':[5.5,23.2],'Webster':[5,57.1],'Baytown':[4.2,28.4],'Stafford':[4.2,32.1],'Tomball':[3.4,21.4],'Richmond':[3.1,20.1],'Conroe':[2.5,15.9],'Jersey Village':[2.4,28.4],'Rosenberg':[2.1,14.7],'Katy':[2.1,33],'Hedwig Village':[2,48.3],'La Porte':[1.7,9.5],'Galena Park':[1.6,11],'Bellaire':[1.5,24.2],'Missouri City':[1.5,9.7],'Deer Park':[1.3,12.9],'Pearland':[1,14.2],'League City':[.9,11.6],'Jacinto City':[.9,26.6],'Friendswood':[.8,5.6],'Sugar Land':[.7,13],'Spring Valley Village':[.6,15.9],'West University Place':[.6,10.6],'Southside Place':[.5,12.1]};
const VILLAGES = ['Bunker Hill Village', 'Hunters Creek Village', 'Piney Point Village'];
const COUNTY_RATE = {'Harris County': [4.5, 22.8], 'Montgomery County': [2, 9.4], 'Fort Bend County': [1.3, 8.3], 'Brazoria County': [1.5, 9], 'Galveston County': [3.6, 10.5]};

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const card = (id, ...kids) => $('#c-' + id + ' .body').replaceChildren(...kids);
const big = (t, c) => el('p', 'big ' + (c || ''), t);
const small = t => el('p', 'small', t);
const fmt = n => n.toLocaleString('en-US');
const enc = o => new URLSearchParams(o).toString();

async function getJson(url, ms = 15000) {
  const r = await fetch(url, {signal: AbortSignal.timeout(ms)});
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'service error');
  return j;
}
const retry = async (f) => { try { return await f(); } catch { return f(); } };

// ---------- input
function readInput(s) {
  s = s.trim();
  const m = s.match(/https?:\/\/[^\s]+/i);
  if (!m) return s;
  let u; try { u = new URL(m[0]); } catch { return ''; }
  if (!/(^|\.)har\.com$/i.test(u.hostname)) return '';
  const part = u.pathname.split('/').map(p => { try { return decodeURIComponent(p); } catch { return p; } })
    .find(p => /^\d+[a-z]?-.*[a-z]/i.test(p));
  if (part) return part.replace(/-/g, ' ');
  const rest = s.replace(m[0], ' ').match(/\d+\s+[^\n]*?(\b7\d{4}\b|$)/);   // address typed beside a short link
  return rest ? rest[0].trim() : '';
}

async function geocode(text) {
  const j = await retry(() => getJson(GEO + '?' + enc({SingleLine: text, outFields: 'Match_addr,Addr_type,City,Subregion,Region', maxLocations: 1, countryCode: 'USA', location: '-95.37,29.76', f: 'json'})));
  const c = j.candidates && j.candidates[0];
  if (!c || c.score < 85 || !/Address|Subaddress/.test(c.attributes.Addr_type)) return null;
  return {addr: c.attributes.Match_addr.replace(', Texas,', ', TX'), lat: c.location.y, lon: c.location.x, county: c.attributes.Subregion, state: c.attributes.Region,
    exact: /^(PointAddress|Subaddress)$/.test(c.attributes.Addr_type)};
}

// ---------- geometry
const R = 6378137, rad = Math.PI / 180;
const merc = (lat, lon) => [lon * rad * R, R * Math.log(Math.tan(Math.PI / 4 + lat * rad / 2))];
function inside(x, y, rings) {
  let hit = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
function metresTo(lat, lon, rings) {          // to the nearest edge, 0 if inside
  if (inside(lon, lat, rings)) return 0;
  const kx = R * rad * Math.cos(lat * rad), ky = R * rad;
  let best = Infinity;
  for (const r of rings) for (let i = 1; i < r.length; i++) {
    const ax = (r[i - 1][0] - lon) * kx, ay = (r[i - 1][1] - lat) * ky, dx = (r[i][0] - lon) * kx - ax, dy = (r[i][1] - lat) * ky - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
async function getLot(h) {
  const j = await getJson(PARCEL + '?' + enc({geometry: h.lon + ',' + h.lat, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'HCAD_NUM', returnGeometry: true, outSR: 4326, f: 'json'}), 10000);
  const g = j.features && j.features[0] && j.features[0].geometry;
  return g && g.rings ? g.rings : null;
}

// ---------- draft flood map (stored as numbered image tiles)
const ORIGIN = [-10682310.0906, 3525532.0364], tiles = new Map();
let lercReady;
function draftTile(level, row, col) {
  const k = level + '/' + row + '/' + col;
  if (!tiles.has(k)) {
    const p = (async () => {
      lercReady = lercReady || Lerc.load({locateFile: () => 'vendor/lerc-wasm.wasm'});
      const [r] = await Promise.all([fetch(DRAFT + k, {signal: AbortSignal.timeout(20000)}), lercReady]);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const b = await r.arrayBuffer();
      return b.byteLength ? Lerc.decode(b) : null;
    })();
    p.catch(() => tiles.delete(k));
    tiles.set(k, p);
  }
  return tiles.get(k);
}
const cellRank = (t, px, py) => { if (!t) return 0; const i = py * t.width + px; return t.mask && !t.mask[i] ? 0 : DRAFT_RANK[t.pixels[0][i]] || 0; };
async function draftAt(lat, lon) {
  const [x, y] = merc(lat, lon), cx = Math.floor(x - ORIGIN[0]), cy = Math.floor(ORIGIN[1] - y);
  return cellRank(await draftTile(9, Math.floor(cy / 256), Math.floor(cx / 256)), cx % 256, cy % 256);
}
async function nearestHigh(h) {               // metres from the house to the draft 100-year zone, within 300 m
  const [x, y] = merc(h.lat, h.lon), cx = Math.floor(x - ORIGIN[0]), cy = Math.floor(ORIGIN[1] - y), k = Math.cos(h.lat * rad), n = Math.ceil(300 / k), need = new Map();
  for (let c = (cx - n) >> 8; c <= (cx + n) >> 8; c++) for (let r = (cy - n) >> 8; r <= (cy + n) >> 8; r++) need.set(r + '/' + c, await draftTile(9, r, c));
  let best = Infinity;
  for (let j = -n; j <= n; j += 2) for (let i = -n; i <= n; i += 2) {
    const d = i * i + j * j;
    if (d < best && cellRank(need.get(((cy + j) >> 8) + '/' + ((cx + i) >> 8)), (cx + i) & 255, (cy + j) & 255) >= 3) best = d;
  }
  return Math.sqrt(best) * k <= 300 ? Math.sqrt(best) * k : null;
}
async function draftFor(h) {
  const house = await retry(() => draftAt(h.lat, h.lon));
  const out = {house, lot: house, share: null, near: house < 3 ? await nearestHigh(h).catch(() => null) : null};
  if (h.lot) {
    const xs = h.lot.flat().map(p => p[0]), ys = h.lot.flat().map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), seen = [], N = 24;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const lon = x0 + (i + .5) / N * (x1 - x0), lat = y0 + (j + .5) / N * (y1 - y0);
      if (inside(lon, lat, h.lot)) seen.push(draftAt(lat, lon));
    }
    const got = await Promise.all(seen);
    if (got.length) { out.lot = Math.max(house, ...got); out.share = got.filter(r => r === out.lot).length / got.length; }
  }
  return out;
}

// ---------- flood map in force
function femaRank(a) {
  if (/FLOODWAY/i.test(a.ZONE_SUBTY || '')) return 4;
  if (a.SFHA_TF === 'T') return 3;
  if (/0\.2 ?PCT|1 PCT|LEVEE/i.test(a.ZONE_SUBTY || '')) return 2;
  return 0;
}
function countyRank(a) {
  const t = a.FloodPlainType || '';
  return /floodway/i.test(t) ? 4 : /1%|100-year/i.test(t) && !/0\.2%/.test(t) ? 3 : /0\.2%|500/.test(t) ? 2 : 0;
}
async function nowFor(h) {
  const ask = (url, fields, geom, ms) => getJson(url + '?' + enc({...geom, inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: fields, returnGeometry: false, f: 'json'}), ms);
  const pt = {geometry: h.lon + ',' + h.lat, geometryType: 'esriGeometryPoint'};
  const ring = h.lot && h.lot[0].length <= 60 ? {geometry: JSON.stringify({rings: [h.lot[0].map(p => p.map(v => +v.toFixed(6)))], spatialReference: {wkid: 4326}}), geometryType: 'esriGeometryPolygon'} : null;
  const run = async (url, fields, rank, ms) => {
    const [a, b] = await Promise.all([ask(url, fields, pt, ms), ring ? ask(url, fields, ring, ms) : null]);
    if (!a.features.length) return null;
    const house = Math.max(...a.features.map(f => rank(f.attributes)));
    return {house, lot: b ? Math.max(house, ...b.features.map(f => rank(f.attributes))) : house, zone: a.features[0].attributes.FLD_ZONE};
  };
  try { const r = await run(FEMA + '/28/query', 'FLD_ZONE,ZONE_SUBTY,SFHA_TF', femaRank, 9000); if (r) return {...r, src: 'FEMA'}; } catch { /* use the county copy */ }
  const r = await retry(() => run(COUNTY, 'FloodPlainType', countyRank, 15000));
  if (!r) throw new Error('outside the mapped area');
  return {...r, src: 'county'};
}
function showFlood(id, r, foot) {
  const w = Z[r.house], kids = [big(w.t, w.c), el('p', '', w.d)];
  if (r.lot > r.house) kids.push(el('p', Z[r.lot].c, 'Part of the lot is in the ' + Z[r.lot].t.toLowerCase() + (r.share ? ' (about ' + Math.max(1, Math.round(r.share * 100)) + '% of it).' : '.')));
  if (r.near != null) kids.push(el('p', 'warn', 'The draft 100-year floodplain comes within about ' + fmt(Math.max(10, Math.round(r.near * 3.281 / 10) * 10)) + ' ft of the house. Check whether nearby streets flood.'));
  if (foot) kids.push(small(foot));
  card(id, ...kids);
}

// ---------- crime
let crimeData;
function loadCrime() {
  crimeData = crimeData || getJson('data/crime.json', 30000).then(d => {
    d.at = new Map();
    for (let i = 0; i < d.cells.length; i += 5) d.at.set(d.cells[i] * 10000 + d.cells[i + 1], d.cells.slice(i + 2, i + 5));
    return d;
  });
  crimeData.catch(() => { crimeData = null; });
  return crimeData;
}
function crimeNear(d, h) {
  const HALF = 804.67, my = 110850, mx = 96500, out = [0, 0, 0];
  const cx = Math.floor((h.lon - d.lon0) / d.cell), cy = Math.floor((h.lat - d.lat0) / d.cell);
  for (let i = -9; i <= 9; i++) for (let j = -9; j <= 9; j++) {
    if ((i * d.cell * mx) ** 2 + (j * d.cell * my) ** 2 > HALF * HALF) continue;
    const c = d.at.get((cx + i) * 10000 + cy + j);
    if (c) c.forEach((n, k) => { out[k] += n; });
  }
  return out;
}
const below = (q, n) => Math.min(99, q.filter(v => v < n).length);
const month = s => new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', {month: 'short', year: 'numeric', timeZone: 'UTC'});
const tone = p => p >= 75 ? 'bad' : p >= 40 ? 'warn' : 'ok';

async function crimeFor(h) {
  const rate = VILLAGES.includes(h.city) ? [.1, 5.3] : h.city ? RATES[h.city] : COUNTY_RATE[h.county];
  if (h.cityKnown && h.city !== 'Houston') {
    const where = h.city || 'Unincorporated ' + h.county;
    if (rate) {
      card('crime', big('Not covered by Houston police'), el('p', '', where + ' as a whole: ' + rate[0] + ' violent and ' + rate[1] + ' property offenses a year per 1,000 residents. Houston: ' + RATES.Houston[0] + ' and ' + RATES.Houston[1] + '.'),
        small('Area-wide FBI rate, 2023–2025, not for this street.'));
      return {v: rate[0] + '/1,000 area rate', p: rate[1] + '/1,000 area rate'};
    }
    card('crime', big('Not covered by Houston police'), el('p', '', 'No figures here for ' + where + '. Use the CommunityCrimeMap link below.'));
    return {v: 'No data', p: 'No data'};
  }
  const d = await loadCrime(), [v, p, b] = crimeNear(d, h), pv = below(d.q.v, v), pp = below(d.q.p, p);
  const box = (n, name, pc) => { const e = el('div'); e.append(big(fmt(n) + ' ' + name, tone(pc)), el('p', '', 'More than ' + pc + '% of Houston blocks')); return e; };
  const nums = el('div', 'nums'); nums.append(box(v, 'violent', pv), box(p, 'property', pp));
  const kids = [nums, el('p', '', fmt(b) + ' of the property offenses were car break-ins.'),
    small('Reported to HPD, ' + month(d.start) + ' to ' + month(d.end) + '. Compared with blocks that had any offense.')];
  if (!h.cityKnown) kids.push(small('Couldn\'t confirm the city limits. Outside Houston these counts are too low.'));
  card('crime', ...kids);
  return {v: v + ' (>' + pv + '%)', p: p + ' (>' + pp + '%)'};
}

// ---------- Superfund
async function superFor(h) {
  const MAX = 16093;
  const j = await retry(() => getJson(EPA + '?' + enc({where: "NPL_STATUS_CODE IN ('F','P','A','D')", geometry: h.lon + ',' + h.lat, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', distance: MAX, units: 'esriSRUnit_Meter', outFields: 'SITE_NAME,NPL_STATUS_CODE', returnGeometry: true, outSR: 4326, maxAllowableOffset: 0.0001, geometryPrecision: 6, f: 'json'}), 20000));
  const by = {};
  for (const f of j.features) if (f.geometry && f.geometry.rings) {
    const name = f.attributes.SITE_NAME, m = metresTo(h.lat, h.lon, f.geometry.rings), cur = by[name];
    if (!cur || m < cur.m) by[name] = {name, m, gone: f.attributes.NPL_STATUS_CODE === 'D'};
  }
  h.sites = j.features;
  const list = Object.values(by).sort((a, b) => a.m - b.m), live = list.filter(s => !s.gone);
  const mi = m => m === 0 ? 'on the site' : (m / 1609.34).toFixed(1) + ' mi';
  const nice = s => s.toLowerCase().replace(/(^|[\s/(-])\w/g, c => c.toUpperCase());
  if (!live.length) { card('super', big('None within 10 miles', 'ok')); return 'None in 10 mi'; }
  const n = live[0], kids = [big(n.m === 0 ? 'On a Superfund site' : mi(n.m) + ' to the nearest', n.m < 1609 ? 'bad' : n.m < 4828 ? 'warn' : 'ok'), el('p', '', nice(n.name))];
  if (live.length > 1) kids.push(small('Next: ' + live.slice(1, 4).map(s => nice(s.name) + ', ' + mi(s.m)).join('; ')));
  const gone = list.find(s => s.gone);
  if (gone && gone.m < 4828) kids.push(small('Taken off the list after cleanup: ' + nice(gone.name) + ', ' + mi(gone.m)));
  card('super', ...kids);
  return mi(n.m);
}

// ---------- map
let map, houseLayer, siteLayer, overlay, view = 'draft';
const DraftLayer = L.GridLayer.extend({
  createTile(co, done) {
    const c = document.createElement('canvas'), s = this.getTileSize(); c.width = c.height = 256;
    const res = 2 * Math.PI * R / 256 / 2 ** co.z, x0 = co.x * 256 * res - Math.PI * R, y0 = Math.PI * R - co.y * 256 * res;
    const lev = Math.max(0, Math.min(9, 9 - Math.floor(Math.log2(Math.max(1, res))))), step = 2 ** (9 - lev);
    const need = new Map(), X = [], Y = [];
    for (let i = 0; i < 256; i++) { X.push(Math.floor((x0 + (i + .5) * res - ORIGIN[0]) / step)); Y.push(Math.floor((ORIGIN[1] - y0 + (i + .5) * res) / step)); }
    for (const col of new Set(X.map(v => v >> 8))) for (const row of new Set(Y.map(v => v >> 8))) if (row >= 0 && col >= 0) need.set(row + '/' + col, draftTile(lev, row, col).catch(() => null));
    Promise.all([...need].map(async ([k, p]) => [k, await p])).then(all => {
      const t = new Map(all), g = c.getContext('2d'), im = g.createImageData(256, 256);
      for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
        const r = cellRank(t.get((Y[j] >> 8) + '/' + (X[i] >> 8)), X[i] & 255, Y[j] & 255);
        if (r) im.data.set([...Z[r].rgb, 135], (j * 256 + i) * 4);
      }
      g.putImageData(im, 0, 0); done(null, c);
    });
    return c;
  }
});
const FemaLayer = L.TileLayer.extend({
  getTileUrl(co) {
    const s = 2 * Math.PI * R / 2 ** co.z, x = co.x * s - Math.PI * R, y = Math.PI * R - co.y * s;
    return FEMA + '/export?' + enc({bbox: [x, y - s, x + s, y].join(), bboxSR: 3857, imageSR: 3857, size: '256,256', layers: 'show:28', transparent: true, format: 'png32', f: 'image'});
  }
});
const RAMP = ['#fee5d9', '#fcae91', '#fb6a4a', '#de2d26', '#a50f15'], CUTS = {v: [1, 3, 6, 12, 25], p: [1, 10, 25, 60, 150]};
function crimeLayer(d, kind) {
  const g = L.layerGroup(), k = kind === 'v' ? 0 : 1, draw = L.canvas({padding: .3}), S = 3, sum = new Map();
  for (let i = 0; i < d.cells.length; i += 5) { const n = d.cells[i + 2 + k]; if (n) { const q = Math.floor(d.cells[i] / S) * 10000 + Math.floor(d.cells[i + 1] / S); sum.set(q, (sum.get(q) || 0) + n); } }
  const paint = () => {
    g.clearLayers(); if (map.getZoom() < 12) return;
    const b = map.getBounds().pad(.1), w = d.cell * S;
    for (const [q, n] of sum) {
      const x = d.lon0 + Math.floor(q / 10000) * w, y = d.lat0 + q % 10000 * w;
      if (x + w < b.getWest() || x > b.getEast() || y + w < b.getSouth() || y > b.getNorth()) continue;
      const lvl = CUTS[kind].filter(c => n >= c).length - 1;
      L.rectangle([[y, x], [y + w, x + w]], {renderer: draw, stroke: false, fillColor: RAMP[lvl], fillOpacity: .55}).bindTooltip(fmt(n) + (kind === 'v' ? ' violent' : ' property')).addTo(g);
    }
  };
  g.on('add', () => { paint(); map.on('moveend', paint); }); g.on('remove', () => map.off('moveend', paint));
  return g;
}
async function showLayer(v) {
  view = v;
  document.querySelectorAll('#layers button').forEach(b => b.setAttribute('aria-pressed', b.dataset.l === v));
  if (overlay) { overlay.remove(); overlay = null; }
  const leg = [], key = (c, t) => { const s = el('span'), i = el('i'); i.style.background = c; s.append(i, t); leg.push(s); };
  if (v === 'draft') { overlay = new DraftLayer({minZoom: 11, maxZoom: 19}); [4, 3, 2, 1].forEach(r => key('rgba(' + Z[r].rgb + ',.65)', Z[r].t)); }
  else if (v === 'now') {
    overlay = new FemaLayer('', {minZoom: 13, maxZoom: 19, opacity: .6}); leg.push(el('span', '', 'FEMA\'s own colors: blue is the 100-year zone, orange the 500-year.'));
    overlay.once('tileerror', () => { $('#legend').textContent = 'FEMA\'s map picture didn\'t load. The card still has the answer.'; });
  } else {
    try {
      const d = await loadCrime(); if (view !== v) return;
      overlay = crimeLayer(d, v); CUTS[v].forEach((c, i) => key(RAMP[i], c + (CUTS[v][i + 1] ? '–' + (CUTS[v][i + 1] - 1) : '+')));
      leg.push(el('span', '', 'offenses per square, ' + month(d.start) + ' to ' + month(d.end) + '. Houston police area only.'));
    } catch { leg.push(el('span', '', 'Crime data isn\'t available right now.')); }
  }
  $('#legend').replaceChildren(...leg);
  if (overlay) overlay.addTo(map);
}
function drawMap(h) {
  if (!map) {
    map = L.map('map', {scrollWheelZoom: false});
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · HCFCD · FEMA · EPA · HPD'}).addTo(map);
    houseLayer = L.layerGroup().addTo(map); siteLayer = L.layerGroup().addTo(map);
  }
  map.setView([h.lat, h.lon], 15); houseLayer.clearLayers(); siteLayer.clearLayers();
  L.circle([h.lat, h.lon], {radius: 804.67, color: '#444', weight: 1.5, dashArray: '5 5', fill: false, interactive: false}).addTo(houseLayer);
  L.circleMarker([h.lat, h.lon], {radius: 8, color: '#fff', weight: 3, fillColor: '#111', fillOpacity: 1}).bindTooltip(h.addr).addTo(houseLayer);
  showLayer(view);
}
const flip = r => r.map(p => [p[1], p[0]]);

// ---------- saved houses
const KEY = 'house-check';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const store = a => { try { localStorage.setItem(KEY, JSON.stringify(a)); return true; } catch { return false; } };
function drawSaved() {
  const a = load(); $('#savedbox').hidden = !a.length;
  $('#saved').replaceChildren(...a.map(s => {
    const tr = el('tr'), td = el('td'), link = el('a', '', s.addr); link.href = '#q=' + encodeURIComponent(s.addr); td.append(link); tr.append(td);
    for (const k of ['draft', 'now', 'v', 'p', 'sf']) tr.append(el('td', '', s[k] || 'No answer'));
    const x = el('td'), b = el('button', '', 'Remove'); b.type = 'button'; b.setAttribute('aria-label', 'Remove ' + s.addr);
    b.onclick = () => { store(load().filter(o => o.addr !== s.addr)); drawSaved(); syncSave(); }; x.append(b); tr.append(x); return tr;
  }));
}
let current;
function syncSave() { const on = current && load().some(s => s.addr === current.addr); $('#save').textContent = on ? 'Saved' : 'Save house'; $('#save').disabled = !current || !current.sum || on; }
$('#save').onclick = () => {
  if (!store([...load(), {addr: current.addr, ...current.sum}])) say('This browser is blocking storage, so the house can\'t be saved.', true);
  drawSaved(); syncSave();
};

// ---------- run a check
let turn = 0;
function say(t, err) { $('#msg').textContent = t; $('#msg').className = err ? 'err' : ''; }
async function check(raw) {
  const me = ++turn, text = readInput(raw);
  $('#report').hidden = true; current = null;
  if (!text) return say('That link doesn\'t contain an address. Paste the street address instead.', true);
  $('#q').value = text; say('Finding the address…');
  let h; try { h = await geocode(text); } catch { if (me === turn) say('The address lookup didn\'t answer. Try again in a minute.', true); return; }
  if (me !== turn) return;
  if (!h || h.state !== 'Texas') return say('Couldn\'t find that address in Texas. Check the street number and ZIP.', true);
  current = h; $('#addr').textContent = h.addr; document.title = h.addr.split(',')[0] + ' · House Check';
  $('#place').textContent = h.exact ? '' : 'Location estimated from the street, not the exact building. Check the dot on the map.';
  for (const id of ['draft', 'now', 'crime', 'super']) card(id, small('Checking…'));
  $('#report').hidden = false; say(''); syncSave(); drawMap(h);

  const [lot, place] = await Promise.allSettled([/Harris/.test(h.county) ? getLot(h) : null,
    retry(() => getJson(PLACE + '?' + enc({geometry: h.lon + ',' + h.lat, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'BASENAME', returnGeometry: false, f: 'json'})))]);
  if (me !== turn) return;
  h.lot = lot.value || null;
  h.cityKnown = place.status === 'fulfilled'; h.city = h.cityKnown && place.value.features.length ? place.value.features[0].attributes.BASENAME : '';
  if (h.lot) L.polygon(h.lot.map(flip), {color: '#111', weight: 2, fill: false, interactive: false}).addTo(houseLayer);
  const sum = {}, fail = id => () => { if (me === turn) card(id, big('No answer'), el('p', '', 'The source didn\'t respond, so this is unknown, not clear. Press Check to retry.')); };
  const live = f => r => { if (me === turn) f(r); };
  await Promise.all([
    /Harris/.test(h.county) ? draftFor(h).then(live(r => { sum.draft = Z[r.lot].t; showFlood('draft', r, 'Draft, not final. Could change before FEMA adopts it.'); })).catch(fail('draft'))
      : (sum.draft = 'Harris only', card('draft', big('Not covered'), el('p', '', 'The new draft maps only cover Harris County.'))),
    nowFor(h).then(live(r => { sum.now = Z[r.lot].t; showFlood('now', r, r.src === 'FEMA' ? (r.zone ? 'FEMA zone ' + r.zone + '. ' : '') + 'Sets flood insurance rules today.' : 'FEMA didn\'t answer. From the county\'s February 2026 copy of its map.'); })).catch(fail('now')),
    crimeFor(h).then(live(r => { sum.v = r.v; sum.p = r.p; })).catch(live(() => card('crime', big('No answer'), el('p', '', 'Crime data isn\'t available right now. Use the CommunityCrimeMap link below.')))),
    superFor(h).then(live(r => { sum.sf = r; for (const f of h.sites) if (f.geometry && f.geometry.rings) L.polygon(f.geometry.rings.map(flip), {color: '#7a3b00', weight: 2, fillOpacity: .25}).bindTooltip('Superfund: ' + f.attributes.SITE_NAME).addTo(siteLayer); })).catch(fail('super'))
  ]);
  if (me === turn) { h.sum = sum; syncSave(); }
}

const fromHash = () => { const m = location.hash.match(/^#q=(.*)$/s); if (m) { let t = m[1]; try { t = decodeURIComponent(t); } catch { /* use as is */ } $('#q').value = t; check(t); } };
$('#form').onsubmit = e => { e.preventDefault(); $('#q').blur(); const h = '#q=' + encodeURIComponent($('#q').value.trim()); if (location.hash === h) fromHash(); else location.hash = h; };
document.querySelectorAll('#layers button').forEach(b => { b.onclick = () => showLayer(b.dataset.l); });
$('#base').textContent = PAGE + '#q=';
$('#bm').href = "javascript:void(window.open('" + PAGE + "#q='+encodeURIComponent(location.href)))";
window.addEventListener('hashchange', fromHash);
drawSaved(); fromHash();
