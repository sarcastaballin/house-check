'use strict';
const $ = s => document.querySelector(s);
const DRAFT = 'https://tiledimageservices2.arcgis.com/nLl0k0Mja5hnSeSl/arcgis/rest/services/MAAPNext_FloodHazardZones/ImageServer/tile/';
const FEMA = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer';
const COUNTY = 'https://services2.arcgis.com/nLl0k0Mja5hnSeSl/arcgis/rest/services/FEMA_Effective_Floodplains/FeatureServer/0/query';
const PARCEL = 'https://www.gis.hctx.net/arcgis/rest/services/HCAD/Parcels/MapServer/0/query';
const BUILDING = 'https://geohwp.houstontx.gov/arcgis/rest/services/03_BaseData_External/Parcels_Current/FeatureServer/2/query';   // city's copy of the appraisal records
const PLACE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer/4/query';
const EPA = 'https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/FAC_Superfund_Site_Boundaries_EPA_Public/FeatureServer/0/query';
const GEO = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates';

// Zones, worst first by rank
const Z = {
  4: {t: 'Floodway', d: 'The channel itself in a flood: deep, fast water.', c: 'bad', rgb: [106, 27, 154]},
  3: {t: '100-year floodplain', d: 'At least a 1% chance of flooding every year.', c: 'bad', rgb: [13, 71, 200]},
  2: {t: '500-year floodplain', d: 'A 0.2% to 1% chance of flooding every year.', c: 'warn', rgb: [0, 172, 193]},
  1: {t: 'Community flooding area', d: 'The draft\'s category for street and neighborhood flooding.', c: 'warn', rgb: [245, 124, 0]},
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

async function getJson(url, ms = 15000, opt = {}) {
  const r = await fetch(url, {...opt, signal: AbortSignal.timeout(ms)});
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
  if (!/(^|\.)(har\.com|hartech\.io)$/i.test(u.hostname)) return '';
  const part = u.pathname.split('/').map(p => { try { return decodeURIComponent(p); } catch { return p; } })
    .find(p => /^\d+[a-z]?-.*[a-z]/i.test(p));
  if (part) return part.replace(/-/g, ' ');
  const rest = s.replace(m[0], ' ').match(/\d+\s+[^\n]*?(\b7\d{4}\b|$)/);   // address typed beside a short link
  return rest ? rest[0].trim() : '';
}

async function geocode(text) {
  const j = await retry(() => getJson(GEO + '?' + enc({SingleLine: text, outFields: 'Match_addr,Addr_type,City,Subregion,Region,StName', maxLocations: 1, countryCode: 'USA', location: '-95.37,29.76', f: 'json'})));
  const c = j.candidates && j.candidates[0];
  if (!c || c.score < 85 || !/Address|Subaddress/.test(c.attributes.Addr_type)) return null;
  return {addr: c.attributes.Match_addr.replace(', Texas,', ', TX'), lat: c.location.y, lon: c.location.x, county: c.attributes.Subregion, state: c.attributes.Region, street: (c.attributes.StName || '').toUpperCase(),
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
  const j = await getJson(PARCEL + '?' + enc({geometry: h.lon + ',' + h.lat, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'HCAD_NUM,tax_year,total_appraised_val,land_value,bld_value,new_owner_date,state_class,land_sqft,owner_name_1,owner_name_2,owner_name_3,mail_addr_1,mail_addr_2,site_str_num,site_str_name', returnGeometry: true, outSR: 4326, f: 'json'}), 10000);
  const f = j.features && j.features[0], g = f && f.geometry;
  if (!g || !g.rings) return null;
  const {owner_name_1: o1, owner_name_2: o2, owner_name_3: o3, mail_addr_1: m1, mail_addr_2: m2, site_str_num: num, site_str_name: street, ...facts} = f.attributes;
  // The mailing address is only used to work out the label below. It is never shown or kept.
  const mail = [m1, m2].map(m => (m || '').trim().toUpperCase()).filter(Boolean), site = (street || '').trim().toUpperCase();
  if (mail.length && num && site) facts.mail = mail.some(m => m.startsWith(num + ' ') && m.includes(site)) ? 'This house' : 'Somewhere else';
  const names = [o1, o2, o3].map(n => (n || '').trim()).filter(Boolean);
  facts.owner = !names.length || /^CURRENT OWNER$/i.test(names[0]) ? 'Not listed' : names.join(', ');
  facts.sqft = facts.land_sqft || area(g.rings);
  return {rings: g.rings, facts};
}
async function getBuilding(id) {                    // year built, size and the earlier value
  if (!/^\d+$/.test(id)) return null;
  const j = await getJson(BUILDING + '?' + enc({where: "PARCEL_ID='" + id + "'", outFields: 'TAX_YEAR,YEAR_BUILT,YR_REMODEL,TOTIMPSQFT,BUILDCOUNT,APP_VALUE', returnGeometry: false, f: 'json'}), 12000);
  return j.features && j.features[0] ? j.features[0].attributes : null;
}
function area(rings) {                              // square feet
  let t = 0; const kx = R * rad * Math.cos(rings[0][0][1] * rad), ky = R * rad, [ox, oy] = rings[0][0];
  for (const r of rings) for (let i = 1; i < r.length; i++) t += (r[i - 1][0] - ox) * (r[i][1] - oy) * kx * ky - (r[i][0] - ox) * (r[i - 1][1] - oy) * kx * ky;
  return Math.abs(t / 2) * 10.7639;
}
const apart = (a, b, c, d) => Math.hypot((b - d) * R * rad * Math.cos(a * rad), (a - c) * R * rad);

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
async function draftFor(h) {
  const house = await retry(() => draftAt(h.lat, h.lon));
  const out = {house, lot: house, share: null};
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
  const r = await retry(() => /Harris/.test(h.county) ? run(COUNTY, 'FloodPlainType', countyRank, 15000) : run(FEMA + '/28/query', 'FLD_ZONE,ZONE_SUBTY,SFHA_TF', femaRank, 12000));   // the map draws the same county data
  if (!r) throw new Error('outside the mapped area');
  return r;
}
// ---------- crime
const TYPES = ['assault', 'robbery', 'murder_sexual', 'breakin', 'cartheft', 'burglary', 'othertheft'];
const PICK = {violent: [0, 1, 2], property: [3, 4, 5, 6]}; TYPES.forEach((t, i) => { PICK[t] = [i]; });
const NAME = {violent: 'Violent crime', assault: 'Serious assault', robbery: 'Robbery', murder_sexual: 'Murder or sexual assault',
  property: 'Property crime', breakin: 'Car break-ins', cartheft: 'Stolen cars', burglary: 'Burglary', othertheft: 'Other theft and arson'};
let crimeData;
function loadCrime() {
  crimeData = crimeData || getJson('data/spots.json?v=2', 45000).then(d => { if (d.v !== 2) throw new Error('old data'); return d; });
  crimeData.catch(() => { crimeData = null; });
  return crimeData;
}
const AS_TYPE = [0, 1, 2, 2, 3, 4, 5, 6, 6, 6, 6];  // offense as published -> row in the card
function crimeNear(d, h) {                          // everything inside the circle: the card and the map both use this
  if (h.crime) return h.crime;
  const inCircle = (lat, lon) => Math.abs(lat - h.lat) < .0075 && Math.abs(lon - h.lon) < .0086 && apart(h.lat, h.lon, lat, lon) <= 804.67;
  const out = {spots: [], c: Array(9).fill(0)};
  for (const s of d.spots) {
    const lat = d.lat0 + s[2] / 1e5, lon = d.lon0 + s[3] / 1e5; if (!inCircle(lat, lon)) continue;
    const rows = []; for (let i = 4; i < s.length; i += 2) { const k = (s[i] >> 2) % 11; rows.push({k, place: Math.floor(s[i] / 44), part: s[i] & 3, n: s[i + 1]}); out.c[AS_TYPE[k]] += s[i + 1]; }
    out.spots.push({lat, lon, num: s[0], st: s[1], rows});
  }
  for (let i = 0; i < d.before.length; i += 4) if (inCircle(d.lat0 + d.before[i] / 1e4, d.lon0 + d.before[i + 1] / 1e4)) { out.c[7] += d.before[i + 2]; out.c[8] += d.before[i + 3]; }
  return h.crime = out;
}
const add = (c, kind) => PICK[kind].reduce((n, k) => n + c[k], 0);
const below = (q, n) => Math.min(99, q.filter(v => v < n).length);
const LEVEL = [[25, 'Low for Houston', 'ok'], [50, 'Below typical for Houston', 'ok'], [75, 'Above typical for Houston', 'warn'], [90, 'High for Houston', 'bad'], [101, 'Very high for Houston', 'bad']];
const level = pc => LEVEL.findIndex(l => pc < l[0]);
const date = (s, o) => new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', {...o, timeZone: 'UTC'});
const span = d => date(d.start, {month: 'short', day: 'numeric', year: 'numeric'}) + ' to ' + date(d.end, {month: 'short', day: 'numeric', year: 'numeric'});

const roadName = ([n, t]) => (n + ' ' + t).trim().toLowerCase().replace(/(^|[\s-])[a-z]/g, c => c.toUpperCase());
function whereBox(d, h, near) {                     // property crime by type of place and by street
  const c = near.c, sum = Array(11).fill(0), road = new Map(), total = add(c, 'property');
  for (const s of near.spots) for (const r of s.rows) {
    if (r.k < 4) continue;
    const g = d.groups[r.place], st = d.streets[s.st], name = st[1];
    sum[g] += r.n; if (r.k === 4) sum[5 + g] += r.n; if (r.k === 6 && g === 0) sum[10] += r.n;
    if (name) { const at = road.get(name) || {n: 0, t: st[2]}; at.n += r.n; at.t = at.t || st[2]; road.set(name, at); }
  }
  if (!total) return null;
  const pct = (n, of) => Math.round(n / of * 100) + '%', box = el('div', 'crime');
  box.append(el('h4', '', 'Where property crime happens'));
  const names = ['Homes and apartments', 'Parking lots and garages', 'Streets', 'Shops and other businesses', 'Other or unknown'];
  names.map((t, i) => [t, sum[i]]).sort((a, b) => b[1] - a[1]).forEach(([t, n]) => {
    const r = el('div', 'bar'), track = el('div', 'track'), fill = el('div', 'fill'); fill.style.width = n / total * 100 + '%'; track.append(fill);
    const top = el('div', 'barlabel'); top.append(el('span', '', t), el('span', '', fmt(n) + ' (' + pct(n, total) + ')')); r.append(top, track); box.append(r);
  });
  const list = el('ul'), li = t => list.append(el('li', '', t));
  const top = [...road].sort((a, b) => b[1].n - a[1].n).slice(0, 3);
  if (top.length) li('Busiest streets: ' + top.map(([s, o]) => roadName([s, o.t]) + ' (' + fmt(o.n) + ')').join(', ') + '. Together, ' + pct(top.reduce((n, r) => n + r[1].n, 0), total) + ' of the total.');
  if (h.street) {
    const st = d.streets.find(s => s[1] === h.street), n = (road.get(h.street) || {n: 0}).n;
    li('On ' + roadName([h.street, st ? st[2] : '']) + ', this house\'s street: ' + fmt(n) + '.');
  }
  if (c[3]) li('Car break-ins: ' + pct(sum[6], c[3]) + ' in parking lots or garages, ' + pct(sum[5], c[3]) + ' at homes.');
  if (c[5]) li('Burglaries: ' + fmt(sum[10]) + ' of ' + fmt(c[5]) + ' at homes.');
  box.append(list); return box;
}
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
  const d = await loadCrime(), near = crimeNear(d, h), c = near.c, kids = [small('12 months: ' + span(d) + ', the newest full year Houston police have posted.')], out = {};
  for (const kind of ['violent', 'property']) {
    const n = add(c, kind), last = c[kind === 'violent' ? 7 : 8], pc = below(d.q[kind], n), l = LEVEL[level(pc)], box = el('div', 'crime');
    const top = el('div', 'crimetop'); top.append(el('h4', '', NAME[kind]), el('span', 'tag ' + l[2], l[1])); box.append(top);
    const change = last >= 10 && n !== last ? (n < last ? 'Down' : 'Up') + ' from ' + fmt(last) + ' the year before.' : 'The year before: ' + fmt(last) + '.';
    box.append(el('p', '', fmt(n) + ' reported, ' + (n >= 18 ? 'about ' + Math.round(n / 12) + ' a month' : 'fewer than 2 a month') + '. ' + change));
    const t = el('table', 'types'), hr = el('tr'); hr.append(el('th', '', 'Type'), el('th', '', 'Here'), el('th', '', 'Typical')); t.append(hr);
    for (const k of PICK[kind]) { const tr = el('tr'); tr.append(el('td', '', NAME[TYPES[k]]), el('td', '', fmt(c[k])), el('td', '', fmt(d.q[TYPES[k]][50]))); t.append(tr); }
    const tot = el('tr', 'tot'); tot.append(el('td', '', 'Total'), el('td', '', fmt(n)), el('td', '', fmt(d.q[kind][50]))); t.append(tot);
    box.append(t); kids.push(box); out[kind[0]] = fmt(n) + ', ' + l[1].replace(' for Houston', '').toLowerCase();
  }
  const box = whereBox(d, h, near); if (box) kids.push(box);
  if (!h.cityKnown) kids.push(small('Couldn\'t confirm the city limits. Outside Houston these counts are too low.'));
  card('crime', ...kids);
  return out;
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
  if (!live.length) { card('super', big('None within 10 miles', 'tag ok')); return 'None in 10 mi'; }
  const n = live[0], kids = [big(n.m === 0 ? 'On a Superfund site' : mi(n.m) + ' to the nearest', n.m < 1609 ? 'tag bad' : n.m < 4828 ? 'tag warn' : 'tag ok'), el('p', '', nice(n.name))];
  if (live.length > 1) kids.push(small('Next: ' + live.slice(1, 4).map(s => nice(s.name) + ', ' + mi(s.m)).join('; ')));
  const gone = list.find(s => s.gone);
  if (gone && gone.m < 4828) kids.push(small('Taken off the list after cleanup: ' + nice(gone.name) + ', ' + mi(gone.m)));
  card('super', ...kids);
  return mi(n.m);
}

// ---------- ground sinking
const SINK = 'https://services8.arcgis.com/7yRcAUzp7kyx5Z0i/arcgis/rest/services/AGOL_SubsRate21_25_view/FeatureServer/0/query';
async function sinkFor(h) {
  const j = await retry(() => getJson(SINK + '?' + enc({where: 'Rate2025 IS NOT NULL', geometry: [h.lon - .25, h.lat - .22, h.lon + .25, h.lat + .22].join(), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'Name,Lat,Long,Rate2025', returnGeometry: true, outSR: 4326, f: 'json'})));
  const s = j.features.map(f => ({r: f.attributes.Rate2025, m: apart(h.lat, h.lon, f.geometry.y, f.geometry.x)})).sort((a, b) => a.m - b.m)[0];
  if (!s) return card('sink', big('No station nearby'), el('p', '', 'The nearest GPS station is more than about 15 miles away.'));
  const inch = s.r / 2.54, l = s.r < .5 ? ['Little or none', 'ok'] : s.r < 1 ? ['Some sinking', 'warn'] : ['Sinking fast', 'bad'];
  card('sink', big(l[0], 'tag ' + l[1]), el('p', '', s.r <= .05 ? 'No measurable sinking, on average from 2021 to 2025.' : (inch < .1 ? 'Less than 0.1' : 'About ' + inch.toFixed(1)) + ' inches a year, on average from 2021 to 2025.'),
    small('Nearest GPS station: ' + (s.m / 1609.34).toFixed(1) + ' miles away.'));
}

// ---------- property record
function factsFor(h) {
  const f = h.facts, money = n => '$' + fmt(Math.round(n));
  const link = el('a', '', 'Look up the official record'); link.href = 'https://search.hcad.org/'; link.target = '_blank'; link.rel = 'noopener';
  if (!f) return card('facts', big('No record found'), el('p', '', /Harris/.test(h.county) ? 'The appraisal district didn\'t return this lot.' : 'Only Harris County lots are covered.'));
  const t = el('table', 'facts'), row = (a, b) => { const r = el('tr'); r.append(el('td', '', a), el('td', '', b)); t.append(r); };
  const b = f.building, years = v => [...new Set((v || '').split(',').map(y => +y).filter(y => y > 1700))].sort().join(' and ');
  if (b === undefined) row('Year built', 'Checking…');
  else if (b === 'fail') row('Year built', 'Couldn\'t load');
  else if (b) {
    if (years(b.YEAR_BUILT)) row('Year built', years(b.YEAR_BUILT));
    if (years(b.YR_REMODEL)) row('Remodeled', years(b.YR_REMODEL));
    if (b.TOTIMPSQFT) row('Living area', fmt(b.TOTIMPSQFT) + ' sq ft' + (b.BUILDCOUNT > 1 ? ' in ' + b.BUILDCOUNT + ' buildings' : ''));
  }
  if (f.sqft) row('Lot size', fmt(Math.round(f.sqft / 10) * 10) + ' sq ft');
  if (f.total_appraised_val) row('Appraised value, ' + f.tax_year, money(f.total_appraised_val));
  if (b && b.APP_VALUE && b.TAX_YEAR < f.tax_year) row('Value in ' + b.TAX_YEAR, money(b.APP_VALUE));
  if (f.land_value) row('Land / building', money(f.land_value) + ' / ' + money(f.bld_value || 0));
  if (f.new_owner_date) row('Current owner since', new Date(f.new_owner_date).toLocaleDateString('en-US', {month: 'short', year: 'numeric', timeZone: 'UTC'}));
  row('Owner', f.owner);
  if (f.mail) row('Owner\'s mail goes to', f.mail);
  row('Account number', f.HCAD_NUM);
  const p = el('p'); p.append(link); const kids = [t];
  if (f.new_owner_date && Date.now() - f.new_owner_date < 550 * 864e5) kids.push(el('p', 'warn', 'It changed hands recently. Ask what was renovated and whether permits were pulled.'));
  kids.push(p);
  card('facts', ...kids);
}

// ---------- drive times
const PKEY = 'house-check-places';
const places = () => { try { return JSON.parse(localStorage.getItem(PKEY)) || []; } catch { return []; } };
const setPlaces = a => { try { localStorage.setItem(PKEY, JSON.stringify(a)); return true; } catch { return false; } };
async function driveFor(h) {
  const a = places(), list = el('div'), me = turn;
  $('#drive').replaceChildren(list);
  if (!a.length) return list.append(el('p', '', 'Add work or anywhere you go often. Saved on this device only.'));
  list.append(small('Working out drive times…'));
  let j = null;
  try { j = await getJson('https://router.project-osrm.org/table/v1/driving/' + [h, ...a].map(p => p.lon.toFixed(5) + ',' + p.lat.toFixed(5)).join(';') + '?sources=0&annotations=duration,distance'); if (j.code !== 'Ok') j = null; } catch { /* links still work */ }
  if (me !== turn || !list.isConnected) return;
  const t = el('table', 'facts');
  a.forEach((p, i) => {
    const r = el('tr'), d = el('td'), n = el('td', '', p.name), s = j && j.durations[0][i + 1];
    d.append(el('div', 'num', s != null ? Math.max(1, Math.round(s / 60)) + ' min, ' + (j.distances[0][i + 1] / 1609.34).toFixed(1) + ' mi' : 'No estimate'));
    const g = el('a', '', 'Live traffic'); g.target = '_blank'; g.rel = 'noopener'; g.href = 'https://www.google.com/maps/dir/?' + enc({api: 1, origin: h.addr, destination: p.addr, travelmode: 'driving'});
    const x = el('button', 'link', 'Remove'); x.type = 'button'; x.setAttribute('aria-label', 'Remove ' + p.name); x.onclick = () => { setPlaces(places().filter(q => q.addr !== p.addr)); driveFor(h); };
    d.append(g, ' · ', x); r.append(n, d); t.append(r);
  });
  list.replaceChildren(t, small('Times are with empty roads.'));
}
$('#addplace').onsubmit = async e => {
  e.preventDefault(); const n = $('#pname').value.trim(), q = $('#paddr').value.trim(), m = $('#pmsg'); if (!q) return;
  m.textContent = 'Finding the address…'; let g = null;
  try { g = await geocode(q); } catch { m.textContent = 'The address lookup didn\'t answer. Try again.'; return; }
  if (!g || g.state !== 'Texas') { m.textContent = 'Couldn\'t find that address in Texas. Add the city or ZIP.'; return; }
  if (!setPlaces([...places().filter(p => p.addr !== g.addr), {name: n || g.addr.split(',')[0], addr: g.addr, lat: g.lat, lon: g.lon}].slice(-8))) { m.textContent = 'This browser is blocking storage, so it can\'t be saved.'; return; }
  m.textContent = ''; $('#addplace').reset(); $('#addbox').open = false; if (current) driveFor(current);
};

// ---------- map
let map, ring, houseLayer, siteLayer, overlay, view = 'draft';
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
        if (r) im.data.set([...Z[r].rgb, 150], (j * 256 + i) * 4);
      }
      g.putImageData(im, 0, 0); done(null, c);
    });
    return c;
  }
});
let nowTurn = 0;
function nowLayer() {                               // today's map, drawn from the county's copy
  const g = L.layerGroup(), draw = L.canvas({padding: .3}); let have = null;
  const paint = async () => {
    const b = map.getBounds(), z = map.getZoom();
    if (z < 13) { g.clearLayers(); have = null; $('#note').textContent = 'Zoom in to see today\'s flood zones.'; return; }
    if (have && have.z === z && have.b.contains(b)) return;
    const me = ++nowTurn, w = b.pad(.25); $('#note').textContent = 'Loading today\'s flood zones…';
    try {
      const j = await retry(() => getJson(COUNTY + '?' + enc({where: "FloodPlainType LIKE '%year%'", geometry: [w.getWest(), w.getSouth(), w.getEast(), w.getNorth()].map(v => v.toFixed(5)).join(), geometryType: 'esriGeometryEnvelope', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'FloodPlainType', returnGeometry: true, outSR: 4326, maxAllowableOffset: (z >= 16 ? .00001 : z >= 14 ? .00003 : .00008), geometryPrecision: 5, f: 'json'}), 25000));
      if (me !== nowTurn || view !== 'now') return;
      g.clearLayers(); have = {b: w, z};
      for (const f of j.features.sort((x, y) => countyRank(x.attributes) - countyRank(y.attributes))) if (f.geometry && f.geometry.rings)
        L.polygon(f.geometry.rings.map(flip), {renderer: draw, stroke: false, fillColor: 'rgb(' + Z[countyRank(f.attributes)].rgb + ')', fillOpacity: .59, interactive: false}).addTo(g);
      $('#note').textContent = j.features.length ? (j.exceededTransferLimit ? 'Zoom in to see every zone here.' : '') : 'No mapped flood zones in this view, or outside Harris County.';
    } catch { if (me === nowTurn && view === 'now') $('#note').textContent = 'Today\'s flood map didn\'t load. Move the map to try again.'; }
  };
  g.on('add', () => { paint(); map.on('moveend', paint); }); g.on('remove', () => { nowTurn++; map.off('moveend', paint); });
  return g;
}
const KIND = ['Serious assault', 'Robbery', 'Murder', 'Sexual assault', 'Car break-in', 'Stolen car', 'Burglary', 'Shoplifting', 'Car parts stolen', 'Other theft', 'Arson'];
const PICKED = {all: () => true, violent: k => k < 4, property: k => k > 3};
const PLACE_NAME = [[/^residence/i, 'Home or apartment'], [/^parking/i, 'Parking lot or garage'], [/^highway/i, 'Street or road'], [/^department/i, 'Department or discount store'], [/^special/i, 'Specialty store'], [/^commercial/i, 'Office building'], [/^service/i, 'Gas station'],
  [/^drug/i, 'Drug store, doctor or hospital'], [/^rental/i, 'Storage facility'], [/^hotel/i, 'Hotel or motel'], [/^grocery/i, 'Grocery store'], [/^bar/i, 'Bar or nightclub'], [/^airplane/i, 'Bus, train or air terminal'], [/^other/i, 'Other or unknown'], [/^auto/i, 'Car dealership'], [/^bank/i, 'Bank'], [/^church/i, 'Place of worship']];
const placeName = t => (PLACE_NAME.find(x => x[0].test(t)) || [0, t.replace(/\/(?=\S)/g, ' or ')])[1] || 'Unknown';
const PART = ['Mostly overnight, 10 PM to 6 AM', 'Mostly daytime, 6 AM to 6 PM', 'Mostly evening, 6 to 10 PM'];
const street = t => t.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/(\d)(St|Nd|Rd|Th)\b/g, (m, n, e) => n + e.toLowerCase());
// Police pin a crime to the street in front of the address. Move each one onto its own lot when the city's
// records show which lot that is; otherwise it stays where police put it. Counts don't change.
const inRing = (lat, lon, ring) => { let hit = false; for (let i = 1; i < ring.length; i++) { const [x1, y1] = ring[i - 1], [x2, y2] = ring[i]; if ((y1 > lat) !== (y2 > lat) && lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1) hit = !hit; } return hit; };
function lotFor(num, [side, name], near) {
  const n = +num; if (!name || !/^[1-9]\d*$/.test(num)) return null;
  const onStreet = near.filter(l => (' ' + l.rest + ' ').includes(' ' + name + ' ') && !(side && /^[NSEW] /.test(l.rest) && l.rest[0] !== side[0]));
  const same = onStreet.find(l => l.num === n) || near.find(l => new RegExp('\\b' + n + '\\b').test(l.name)); if (same) return same;
  // no exact match: only a big site (shops, apartments) a few numbers away, never a neighbor's house
  const by = onStreet.map(l => [Math.abs(l.num - n), l]).filter(([gap, l]) => l.size > 30000 && gap % 2 === 0 && gap <= 20).sort((a, b) => a[0] - b[0]);
  if (by.length) return by[0][1];
  // a complex can front several blocks under one number: use it if it's right in front, on the same side, with no other lot that could be it
  const side1 = onStreet.filter(l => (l.num - n) % 2 === 0 && Math.abs(l.num - n) <= 200).sort((a, b) => a.d - b.d), big = side1[0];
  return big && big.size > 60000 && big.d <= 40 && !side1.some(l => l.num !== big.num && l.d < big.d + 15) ? big : null;
}
function spotOnLot(lat, lon, lot) {
  const ring = lot.rings.filter(g => g.length > 3).sort((a, b) => metresTo(lat, lon, [a]) - metresTo(lat, lon, [b]))[0]; if (!ring) return null;
  let a = 0, x = 0, y = 0; const [ox, oy] = ring[0];
  for (let i = 1; i < ring.length; i++) { const x1 = ring[i - 1][0] - ox, y1 = ring[i - 1][1] - oy, x2 = ring[i][0] - ox, y2 = ring[i][1] - oy, c = x1 * y2 - x2 * y1; a += c; x += (x1 + x2) * c; y += (y1 + y2) * c; }
  if (!a) return null; const mid = [oy + y / (3 * a), ox + x / (3 * a)], far = apart(lat, lon, ...mid);
  if (lot.size <= 15000 && inRing(...mid, ring)) return mid;              // a house lot: the middle
  for (let m = 0, first = null; m <= far; m += 3) {                       // a big site: just inside, nearest the street address
    const p = [lat + (mid[0] - lat) * m / far, lon + (mid[1] - lon) * m / far];
    if (!inRing(...p, ring)) { if (first !== null) return null; continue; }
    if (first === null) first = m; if (m - first >= 24 || m + 3 > far) return p;
  }
  return null;
}
function placeSpots(d, h) {
  return h.placed = h.placed || (async () => {
    const spots = crimeNear(d, h).spots, groups = []; for (let i = 0; i < spots.length; i += 60) groups.push(spots.slice(i, i + 60));
    const found = await Promise.all(groups.map(g => getJson(BUILDING, 9000, {method: 'POST', body: new URLSearchParams({where: "ADDRESS NOT LIKE '0 %'",
      geometry: JSON.stringify({points: g.map(s => [+s.lon.toFixed(6), +s.lat.toFixed(6)]), spatialReference: {wkid: 4326}}), geometryType: 'esriGeometryMultipoint', inSR: 4326, distance: 60, units: 'esriSRUnit_Meter', spatialRel: 'esriSpatialRelIntersects',
      outFields: 'ADDRESS,PROP_NAME,Shape__Area', returnGeometry: true, outSR: 4326, geometryPrecision: 6, maxAllowableOffset: .00001, f: 'json'})}).catch(() => ({}))));
    const lots = found.flatMap(j => j.features || []).filter(f => f.geometry && f.geometry.rings).map(f => { const m = /^(\d+)\s+(.*)$/.exec((f.attributes.ADDRESS || '').trim()); return m && {num: +m[1], rest: m[2], name: f.attributes.PROP_NAME || '', size: f.attributes.Shape__Area || 0, rings: f.geometry.rings}; }).filter(Boolean);
    for (const s of spots) {
      const lot = lotFor(s.num, d.streets[s.st], lots.map(l => ({...l, d: metresTo(s.lat, s.lon, l.rings)})).filter(l => l.d <= 70)), p = lot && spotOnLot(s.lat, s.lon, lot);
      if (p) s.at = p;
    }
  })().catch(() => {});
}
function crimeLayer(d, pick, h) {                   // one bubble per address, inside the circle
  const g = L.layerGroup(), want = PICKED[pick] || (k => k === +pick); let count = 0;
  for (const s of crimeNear(d, h).spots) {
    const [lat, lon] = s.at || [s.lat, s.lon], kinds = {}, places = {}, parts = [0, 0, 0, 0]; let n = 0;
    for (const r of s.rows) {
      if (!want(r.k)) continue;
      const p = placeName(d.places[r.place]);
      kinds[r.k] = (kinds[r.k] || 0) + r.n; places[p] = (places[p] || 0) + r.n; parts[r.part] += r.n; n += r.n;
    }
    if (!n) continue; count++;
    const top = o => Object.entries(o).sort((a, b) => b[1] - a[1]), size = Math.min(56, Math.round(9 + 7 * Math.sqrt(n))), name = (s.num ? s.num + ' ' : '') + street(d.streets[s.st].filter(Boolean).join(' ')), box = el('div', 'lot');
    box.append(el('b', '', name), el('div', '', n + (n === 1 ? ' crime' : ' crimes') + ' in 12 months'));
    const list = el('ul'); for (const [k, m] of top(kinds)) list.append(el('li', '', KIND[k] + ': ' + m)); box.append(list);
    box.append(el('div', '', top(places).map(([p, m]) => p + ' (' + m + ')').join(', ')));
    const most = parts.indexOf(Math.max(...parts)); if (n >= 5 && most < 3 && parts[most] >= .6 * n) box.append(el('div', '', PART[most]));
    const a = el('a', '', 'Open in Maps'); a.target = '_blank'; a.rel = 'noopener';
    a.href = 'https://www.google.com/maps/search/?' + enc({api: 1, query: /^[1-9]\d*$/.test(s.num) ? name + ', Houston, TX' : lat.toFixed(6) + ',' + lon.toFixed(6)}); box.append(a);
    const hit = Math.max(size, 24), dot = el('span'); dot.style.width = dot.style.height = size + 'px';
    L.marker([lat, lon], {icon: L.divIcon({className: 'crimedot', html: dot, iconSize: [hit, hit]}), zIndexOffset: -n * 20, title: name + ', ' + n, alt: name + ', ' + n + (n === 1 ? ' crime' : ' crimes')}).bindPopup(box, {maxWidth: 250}).addTo(g);
    if (size >= 22) L.marker([lat, lon], {icon: L.divIcon({className: 'crimenum', html: el('span', '', String(n)), iconSize: [size, size]}), interactive: false, keyboard: false, zIndexOffset: 9000}).addTo(g);
  }
  return {g, count};
}
// ---------- what's next door, from the city's copy of the appraisal records
const NEW_FROM = new Date().getFullYear() - 4, NEAR = 402.34;   // metres, a quarter mile
const LOT = {vacant: ['Vacant lot', '#ffb300'], fresh: ['New house, ' + NEW_FROM + ' or later', '#1e6fd9'], business: ['Business, school or church', '#d3321d'], apartments: ['Apartments', '#7b3fb5']};
const USE = [[/bar\/lounge/i, 'Bar'], [/night club/i, 'Nightclub'], [/ice house/i, 'Ice house'], [/service station|gas pump/i, 'Gas station'], [/restaurant/i, 'Restaurant'], [/fast food/i, 'Fast food'], [/food stand/i, 'Food stand'],
  [/retail single|discount dep|power center/i, 'Store'], [/retail multi|downtown row|mixed retail|strip shop|shopping|retail condo/i, 'Shopping center or row of shops'], [/office - ware/i, 'Office and warehouse'], [/medical office/i, 'Medical office'], [/office/i, 'Office building'],
  [/mini-ware/i, 'Self storage'], [/boat & rv/i, 'Boat and RV storage'], [/warehouse|cold storage/i, 'Warehouse'], [/industrial|metal fab|kindred|lumber/i, 'Industrial'], [/auto dealer|used car/i, 'Car lot'], [/auto/i, 'Car repair or service'], [/car wash/i, 'Car wash'],
  [/hotel/i, 'Hotel or motel'], [/res\. struct/i, 'House used as a business'], [/conv|convenience/i, 'Convenience store'], [/drugstore/i, 'Pharmacy'], [/religious|church/i, 'Church or place of worship'], [/recreational|health spa/i, 'Gym or recreation'], [/parking/i, 'Parking'],
  [/auxiliary|misc.* aux|nominal|nv land/i, 'Business land or parking'], [/mixed res/i, 'Shops with housing'], [/social|club house/i, 'Hall or clubhouse'], [/miscellaneous gov/i, 'Government building'], [/utility district/i, 'Water utility'], [/mobile home/i, 'Mobile home park']];
const tidy = t => { const u = USE.find(x => x[0].test(t)); if (u) return u[1]; t = t.replace(/\(.*?\)/g, '').split(',')[0].trim(); return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase(); };
function lotKind(a, thin) {                         // null means an ordinary house, or nothing worth showing
  const c = a.STATECLASS || '', u = a.LANDUSE_DS || '', style = (a.BLDG_STYDS || '').split(',')[0], size = a.TOT_LANDAR || 0;
  const built = Math.max(0, ...(a.YEAR_BUILT || '').split(',').map(Number).filter(y => y > 1700));
  if (/^electric|railroad|pipeline|private street|open space|retention|condo land|nominal value vacant|vacant exempt/i.test(u) || /^Z/.test(c)) return null;
  if (/vacant/i.test(u)) {
    if (/^A/.test(c) || size < 1400 || thin || (/^X/.test(c) && size < 3000) || /\b(ROW|R\/W|ESMT|EASEMENT|DETENTION|DRAINAGE|LANDSCAPE|PRIVATE)\b|STREET WIDENING/i.test((a.LEGALDSCR1 || '') + ' ' + (a.LEGALDSCR2 || ''))) return null;
    return {k: 'vacant', t: /^O/.test(c) ? 'Builder\'s empty lot' : /^X/.test(c) ? 'Empty, public or tax-exempt land' : /commercial|industrial/i.test(u) ? 'Empty commercial lot' : 'Vacant lot'};
  }
  if (/^(B1)/.test(c) || /^(apartment|subsidized)/i.test(u) || (/imps only/i.test(u) && /^apartment/i.test(style))) return {k: 'apartments', t: 'Apartments' + (/new constr/i.test(u) ? ', new construction' : ''), built, name: a.PROP_NAME};
  if (/^(A|B[2-4]|O)/.test(c)) return built >= NEW_FROM ? {k: 'fresh', t: 'New house', built} : null;
  if (/^(F|X|C2)/.test(c) && !/^res (imp|vac)/i.test(u)) {
    const raw = !u || /imps only|new construction|improved land/i.test(u) ? style : u;
    return {k: 'business', t: (raw ? tidy(raw) : 'Business') + (/new construction/i.test(u) ? ', new construction' : ''), built, name: a.PROP_NAME};
  }
  return null;
}
const shape = r => {                                // area against perimeter: a circle is 1, a long strip is near 0
  const kx = R * rad * Math.cos(r[0][0][1] * rad), ky = R * rad; let p = 0;
  for (const q of r) for (let i = 1; i < q.length; i++) p += Math.hypot((q[i][0] - q[i - 1][0]) * kx, (q[i][1] - q[i - 1][1]) * ky);
  return 4 * Math.PI * area(r) / 10.7639 / (p * p || 1);
};
async function loadLots(h) {
  await h.ready;
  const page = from => retry(() => getJson(BUILDING + '?' + enc({resultOffset: from, resultRecordCount: 2000, orderByFields: 'OBJECTID', maxAllowableOffset: .000004, where: "STATECLASS <> 'A1' OR STATECLASS IS NULL" + [0, 1, 2, 3, 4].map(i => " OR YEAR_BUILT LIKE '%" + (NEW_FROM + i) + "%'").join(''), geometry: h.lon + ',' + h.lat, geometryType: 'esriGeometryPoint', inSR: 4326, distance: NEAR, units: 'esriSRUnit_Meter', spatialRel: 'esriSpatialRelIntersects',
    outFields: 'PARCEL_ID,PROP_NAME,ADDRESS,STATECLASS,LANDUSE_DS,BLDG_STYDS,YEAR_BUILT,TOT_LANDAR,LEGALDSCR1,LEGALDSCR2', returnGeometry: true, outSR: 4326, geometryPrecision: 6, f: 'json'}), 25000));
  const all = [];
  for (let more = true; more && all.length < 10000;) { const j = await page(all.length); if (!j.features) throw new Error('no answer'); all.push(...j.features); more = j.exceededTransferLimit && j.features.length > 0; }
  const out = [], seen = new Set(), id = h.facts && h.facts.HCAD_NUM;
  for (const f of all) {
    const g = f.geometry && f.geometry.rings; if (!g || !g[0] || f.attributes.PARCEL_ID === id) continue;
    const at = g[0][0].join() + g[0].length, k = lotKind(f.attributes, shape(g) < .15);
    if (!k || seen.has(at + k.k)) continue; seen.add(at + k.k);
    out.push({...k, rings: g, addr: (f.attributes.ADDRESS || '').trim()});
  }
  const places = await loadPlaces().catch(() => null);
  if (places) for (const l of out) if (l.k === 'business' || l.k === 'apartments') l.places = placesOn(places, l);
  return out;
}
let placeData;                                      // shop and other names, from OpenStreetMap
function loadPlaces() {
  placeData = placeData || getJson('data/places.json?v=1', 20000).then(d => { if (d.v !== 1) throw new Error('old data'); return d; });
  placeData.catch(() => { placeData = null; });
  return placeData;
}
function placesOn(d, l) {
  const xs = l.rings[0].map(p => p[0]), ys = l.rings[0].map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), out = [], seen = new Set();
  let lo = 0, hi = d.p.length / 4; while (lo < hi) { const m = lo + hi >> 1; if (d.p[m * 4] < y0) lo = m + 1; else hi = m; }   // sorted by latitude
  for (let i = lo * 4; i < d.p.length && d.p[i] <= y1; i += 4) {
    const x = d.p[i + 1], name = d.p[i + 2], kind = d.kinds[d.p[i + 3]], key = (name || kind).toLowerCase();
    if (x < x0 || x > x1 || seen.has(key) || !inside(x, d.p[i], l.rings)) continue;
    seen.add(key); out.push({name, kind});
  }
  return out.sort((a, b) => !a.name - !b.name || (a.name || a.kind).localeCompare(b.name || b.kind));
}
function lotsLayer(d) {
  const g = L.layerGroup(), draw = L.canvas({padding: .3, tolerance: 5});
  for (const l of [...d].sort((a, b) => area(b.rings) - area(a.rings))) {
    const box = el('div', 'lot'), num = /^[1-9]\d* /.test(l.addr), street = l.addr.replace(/( (?:ST|DR|LN|RD|AVE|BLVD|CT|PL|WAY|PKWY|FWY|TRL|CIR|SQ|TER)) \S+$/i, '$1').toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
    box.append(el('b', '', l.name || l.t)); if (l.name) box.append(el('div', '', l.t)); if (num) box.append(el('div', '', street)); if (l.built) box.append(el('div', '', 'Built ' + l.built));
    if (l.places && l.places.length) {
      const list = el('ul'), show = l.places.slice(0, 12); for (const s of show) list.append(el('li', '', s.name ? s.name + ' (' + s.kind.charAt(0).toLowerCase() + s.kind.slice(1) + ')' : s.kind));
      if (l.places.length > 12) list.append(el('li', '', 'and ' + (l.places.length - 12) + ' more')); box.append(list, el('div', 'small', 'May not be complete.'));
    }
    const p = L.polygon(l.rings.map(flip), {renderer: draw, color: '#222', weight: .6, fillColor: LOT[l.k][1], fillOpacity: .72}), c = p.getBounds().getCenter(), a = el('a', '', 'Open in Maps');
    a.href = 'https://www.google.com/maps/search/?' + enc({api: 1, query: num ? street + ', Houston, TX' : c.lat.toFixed(6) + ',' + c.lng.toFixed(6)}); a.target = '_blank'; a.rel = 'noopener'; box.append(a);
    p.bindPopup(box, {maxWidth: 240}).addTo(g);
  }
  return g;
}
let nowDay;
function nowDate() {                                // when the county last changed its copy
  nowDay = nowDay || getJson(COUNTY.replace('/query', '?f=json')).then(j => new Date(j.editingInfo.dataLastEditDate).toLocaleDateString('en-US', {month: 'long', year: 'numeric', timeZone: 'UTC'}));
  nowDay.catch(() => { nowDay = null; });
  return nowDay;
}
const wide = v => v === 'crime' || v === 'lots';     // the two that fill the map with their circle
async function showLayer(v) {
  const was = view; view = v; $('#note').textContent = ''; $('#kindbox').hidden = v !== 'crime';
  document.querySelectorAll('#layers button').forEach(b => b.setAttribute('aria-pressed', b.dataset.l === v));
  if (overlay) { overlay.remove(); overlay = null; }
  $('#map').classList.toggle('tall', wide(v)); map.invalidateSize({animate: false}); if (ring) ring.setRadius(v === 'lots' ? NEAR : 804.67);
  if (current && v !== was && (wide(v) || was === 'lots')) map.setView([current.lat, current.lon], v === 'lots' ? 16 : 15, {animate: false});
  const leg = [], key = (c, t) => { const s = el('span'), i = el('i'); i.style.background = c; s.append(i, t); leg.push(s); };
  if (v === 'draft' || v === 'now') {
    overlay = v === 'draft' ? new DraftLayer({minZoom: 9, maxZoom: 19}) : nowLayer();
    (v === 'draft' ? [4, 3, 2, 1] : [4, 3, 2]).forEach(r => key('rgba(' + Z[r].rgb + ',.75)', Z[r].t));
    if (v === 'now') { const e = el('span', '', 'FEMA\'s current map.'); leg.push(e); nowDate().then(t => { e.textContent = 'FEMA\'s current map, last updated by the county ' + t + '.'; }).catch(() => {}); }
  } else if (v === 'lots') {
    const h = current;
    if (!/Harris/.test(h.county)) $('#note').textContent = 'Only Harris County is covered.';
    else try {
      if (!h.lots) { $('#note').textContent = 'Loading nearby lots…'; $('#legend').replaceChildren(); }
      h.lots = h.lots || await loadLots(h); if (view !== v || current !== h) return;
      $('#note').textContent = ''; overlay = lotsLayer(h.lots); Object.values(LOT).forEach(([t, c]) => key(c, t));
      leg.push(el('span', '', 'Tap for details.'));
    } catch { if (view === v && current === h) $('#note').textContent = 'The lot records didn\'t load. Tap Next door to try again.'; return; }
  } else {
    const pick = $('#kind').value, h = current;
    try {
      $('#note').textContent = 'Loading crimes…'; $('#legend').replaceChildren();
      const d = await loadCrime(); await h.ready; await placeSpots(d, h); if (view !== v || $('#kind').value !== pick || current !== h) return;
      const c = crimeLayer(d, pick, h); overlay = c.g;
      $('#note').textContent = c.count ? '' : h.cityKnown && h.city !== 'Houston' ? 'Only Houston police reports are mapped, and this house is outside the city.' : 'None reported within half a mile.';
      leg.push(el('span', '', 'Bigger circle means more crime. Tap for details.'), el('span', '', span(d)));
    } catch { if (view === v && current === h) $('#note').textContent = 'Crime data isn\'t available right now.'; return; }
  }
  $('#legend').replaceChildren(...leg);
  if (overlay) overlay.addTo(map);
}
function drawMap(h) {
  if (!map) {
    map = L.map('map', {scrollWheelZoom: false});
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, className: 'base', attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Esri · HCFCD · FEMA · EPA · HPD'}).addTo(map);
    map.on('zoomend', () => { if (view === 'draft') $('#note').textContent = map.getZoom() < 9 ? 'Zoom in to see the draft flood zones.' : ''; });
    houseLayer = L.layerGroup().addTo(map); siteLayer = L.layerGroup().addTo(map);
  }
  map.setView([h.lat, h.lon], view === 'lots' ? 16 : 15); houseLayer.clearLayers(); siteLayer.clearLayers();
  ring = L.circle([h.lat, h.lon], {radius: view === 'lots' ? NEAR : 804.67, color: '#000', weight: 2, dashArray: '6 6', fill: false, interactive: false}).addTo(houseLayer);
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
  if (!text) return say(!raw.trim() ? 'No address came through. Paste the street address or HAR link.'
    : /hartech\.io/i.test(raw) ? 'That\'s a short HAR link, which doesn\'t contain the address. Paste the street address, or check that your shortcut has the Expand URL step.'
    : 'That link doesn\'t contain an address. Paste the street address instead.', true);
  $('#q').value = text; say('Finding the address…');
  let h; try { h = await geocode(text); } catch { if (me === turn) say('The address lookup didn\'t answer. Try again in a minute.', true); return; }
  if (me !== turn) return;
  if (!h || h.state !== 'Texas') return say('Couldn\'t find that address in Texas. Check the street number and ZIP.', true);
  let done; h.ready = new Promise(ok => { done = ok; });
  current = h; $('#addr').textContent = h.addr; document.title = h.addr.split(',')[0] + ' · House Check';
  $('#place').textContent = h.exact ? '' : 'Location estimated from the street, not the exact building. Check the dot on the map.';
  for (const id of ['crime', 'sink', 'super', 'facts']) card(id, small('Checking…'));
  $('#report').hidden = false; say(''); syncSave(); drawMap(h); driveFor(h);

  const [lot, place] = await Promise.allSettled([/Harris/.test(h.county) ? getLot(h) : null,
    retry(() => getJson(PLACE + '?' + enc({geometry: h.lon + ',' + h.lat, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'BASENAME', returnGeometry: false, f: 'json'})))]);
  if (me !== turn) return;
  h.lot = lot.value ? lot.value.rings : null; h.facts = lot.value ? lot.value.facts : null;
  h.cityKnown = place.status === 'fulfilled'; h.city = h.cityKnown && place.value.features.length ? place.value.features[0].attributes.BASENAME : '';
  done();
  if (h.lot) L.polygon(h.lot.map(flip), {color: '#000', weight: 3, fill: false, interactive: false}).addTo(houseLayer);
  const sum = {}, fail = id => () => { if (me === turn) card(id, big('No answer'), el('p', '', 'The source didn\'t respond, so this is unknown, not clear. Press Check to retry.')); };
  factsFor(h);
  sinkFor(h).catch(fail('sink'));
  const live = f => r => { if (me === turn) f(r); };
  if (h.facts) getBuilding(h.facts.HCAD_NUM).then(b => { h.facts.building = b; }, () => { h.facts.building = 'fail'; }).then(live(() => factsFor(h)));
  await Promise.all([
    /Harris/.test(h.county) ? draftFor(h).then(live(r => { sum.draft = Z[r.lot].t; })).catch(() => {})
      : (sum.draft = 'Harris only'),
    nowFor(h).then(live(r => { sum.now = Z[r.lot].t; })).catch(() => {}),
    crimeFor(h).then(live(r => { sum.v = r.v; sum.p = r.p; })).catch(live(() => card('crime', big('No answer'), el('p', '', 'Crime data isn\'t available right now. Use the CommunityCrimeMap link below.')))),
    superFor(h).then(live(r => { sum.sf = r; for (const f of h.sites) if (f.geometry && f.geometry.rings) L.polygon(f.geometry.rings.map(flip), {color: '#7a3b00', weight: 2, fillOpacity: .25}).bindTooltip('Superfund: ' + f.attributes.SITE_NAME).addTo(siteLayer); })).catch(fail('super'))
  ]);
  if (me === turn) { h.sum = sum; syncSave(); }
}

const fromHash = () => { const m = location.hash.match(/^#q=(.*)$/s); if (m) { let t = m[1]; try { t = decodeURIComponent(t); } catch { /* use as is */ } $('#q').value = t; check(t); } };
$('#form').onsubmit = e => { e.preventDefault(); $('#q').blur(); const h = '#q=' + encodeURIComponent($('#q').value.trim()); if (location.hash === h) fromHash(); else location.hash = h; };
document.querySelectorAll('#layers button').forEach(b => { b.onclick = () => showLayer(b.dataset.l); });
$('#kind').onchange = () => showLayer('crime');
window.addEventListener('hashchange', fromHash);
drawSaved(); fromHash();
