const searchEndpoint = 'https://api3.geo.admin.ch/rest/services/ech/SearchServer';
const addressLayer = 'ch.swisstopo.amtliches-gebaeudeadressverzeichnis';
const lookupEndpoint = `https://api3.geo.admin.ch/rest/services/ech/MapServer/${addressLayer}`;
const overpassEndpoint = 'https://overpass-api.de/api/interpreter';

function serviceError(message) {
  return Object.assign(new Error(message), { statusCode: 503, expose: true });
}

async function jsonResponse(url, options, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, { signal: AbortSignal.timeout(6000), ...options });
  } catch {
    throw serviceError('Der Schweizer Adressdienst ist momentan nicht erreichbar.');
  }
  if (!response.ok) throw serviceError('Der Schweizer Adressdienst ist momentan nicht erreichbar.');
  try {
    return await response.json();
  } catch {
    throw serviceError('Der Schweizer Adressdienst hat eine ungültige Antwort geliefert.');
  }
}

function cleanLabel(value) {
  return typeof value === 'string' ? value.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim() : '';
}

export async function searchSwissAddresses(query, fetchImpl=fetch) {
  const search = typeof query === 'string' ? query.trim() : '';
  if (search.length < 3 || search.length > 120 || search.split(/\s+/).length > 10) {
    throw Object.assign(new Error('Gib mindestens drei Zeichen und höchstens zehn Wörter ein.'), { statusCode: 400 });
  }
  const url = new URL(searchEndpoint);
  url.search = new URLSearchParams({
    searchText: search, type: 'locations', origins: 'address', returnGeometry: 'true', sr: '4326', limit: '8'
  });
  const { results } = await jsonResponse(url,undefined,fetchImpl);
  if (!Array.isArray(results)) throw serviceError('Der Schweizer Adressdienst hat eine ungültige Antwort geliefert.');
  return results.flatMap(result => {
    const attrs = result?.attrs;
    const link = attrs?.links?.find(item => item?.title === addressLayer);
    const addressId = Number(link?.href?.match(/\/(\d+)$/)?.[1]);
    const egid = Number(attrs?.featureId?.match(/^(\d+)_/)?.[1]);
    const label = cleanLabel(attrs?.label);
    const lat = Number(attrs?.lat), lon = Number(attrs?.lon);
    if (attrs?.origin !== 'address' || !Number.isSafeInteger(addressId) || addressId<1 ||
      !Number.isSafeInteger(egid) || egid<1 || !label || !Number.isFinite(lat) || !Number.isFinite(lon) ||
      lat<45.5 || lat>48.5 || lon<5.5 || lon>11) return [];
    return [{ addressId, egid, label, lat, lon }];
  });
}

export async function resolveSwissAddress(addressId,fetchImpl=fetch) {
  if (!Number.isSafeInteger(addressId) || addressId < 1) {
    throw Object.assign(new Error('Wähle eine Adresse aus den Suchvorschlägen.'), { statusCode: 400 });
  }
  const url = `${lookupEndpoint}/${addressId}?f=json&sr=4326`;
  const data = await jsonResponse(url,undefined,fetchImpl);
  const feature = data?.feature, attrs = feature?.attributes, point = feature?.geometry;
  const egid = Number(attrs?.bdg_egid), lon = Number(point?.x), lat = Number(point?.y);
  if (Number(attrs?.adr_egaid) !== addressId || !Number.isSafeInteger(egid) || egid < 1 ||
    !Number.isFinite(lon) || !Number.isFinite(lat) || lon < 5.5 || lon > 11 || lat < 45.5 || lat > 48.5) {
    throw Object.assign(new Error('Die gewählte Adresse konnte nicht bestätigt werden.'), { statusCode: 400 });
  }
  const label = [attrs.stn_label, attrs.adr_number, attrs.zip_label].filter(Boolean).join(' ');
  if (!label || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw serviceError('Der Schweizer Adressdienst hat eine ungültige Antwort geliefert.');
  }
  return { addressId, egid, label, lat, lon };
}

function footprintFromWay(way, lat, lon) {
  if (!Array.isArray(way.geometry) || way.geometry.length < 4 || way.geometry.length > 256) return null;
  const ring = way.geometry.map(({ lat: y, lon: x }) => [Number(x), Number(y)]);
  if (ring.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90)) return null;
  const [first] = ring, last = ring.at(-1);
  if (first[0] !== last[0] || first[1] !== last[1]) return null;
  const xs=ring.map(p=>p[0]),ys=ring.map(p=>p[1]);
  const span=Math.hypot((Math.max(...xs)-Math.min(...xs))*111320*Math.cos(lat*Math.PI/180),
    (Math.max(...ys)-Math.min(...ys))*111320);
  if(span>100) return null;
  const meanLon = ring.slice(0, -1).reduce((sum, p) => sum + p[0], 0) / (ring.length - 1);
  const meanLat = ring.slice(0, -1).reduce((sum, p) => sum + p[1], 0) / (ring.length - 1);
  const distance = Math.hypot((meanLon - lon) * 111320 * Math.cos(lat * Math.PI / 180), (meanLat - lat) * 111320);
  if (distance > 35) return null;
  const tags = way.tags ?? {};
  const taggedHeight = Number.parseFloat(tags.height);
  const levels = Number.parseFloat(tags['building:levels']);
  const height = Number.isFinite(taggedHeight) && taggedHeight >= 2 && taggedHeight <= 100
    ? taggedHeight : Number.isFinite(levels) && levels >= 1 && levels <= 30 ? levels * 3 : 6;
  return { coordinates: ring, height, distance };
}

export async function lookupOpenStreetMapFootprint({ lat, lon },fetchImpl=fetch) {
  const query = `[out:json][timeout:5];way["building"](around:35,${lat},${lon});out geom;`;
  let data;
  try {
    data = await jsonResponse(overpassEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8','User-Agent':'Lago-Nostre/1.0' },
      body: new URLSearchParams({ data: query })
    },fetchImpl);
  } catch {
    return null;
  }
  if (!Array.isArray(data?.elements)) return null;
  const nearest=data.elements.map(way => footprintFromWay(way, lat, lon)).filter(Boolean)
    .sort((a, b) => a.distance - b.distance)[0];
  if(!nearest) return null;
  const {distance,...footprint}=nearest;
  return footprint;
}
