import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

let catalogue;
function survey() {
  if (!catalogue) {
    const bytes = readFileSync(new URL('./data/rapperswil.json.gz', import.meta.url));
    const { buildings, revision } = JSON.parse(gunzipSync(bytes));
    catalogue = { buildings, revision };
  }
  return catalogue;
}

export function hasSurveyedHome(egid) {
  return Object.hasOwn(survey().buildings, egid);
}

export function memberHomeOverlay(sharedHomes) {
  const { buildings, revision } = survey();
  const targets = new Map();
  for (const home of sharedHomes) {
    const egid = Number(home.egid);
    if (targets.has(egid)) {
      targets.get(egid).name += ` & ${home.name}`;
      continue;
    }
    const slot = 1 + targets.size % 5;
    const base = { egid, name: home.name, slot };
    const surveyed = buildings[egid];
    if (surveyed) {
      const { size, anchor, ranges } = surveyed;
      targets.set(egid, { ...base, id: `survey-${egid}`, source: 'swisstopo', size, anchor, ranges });
    } else {
      const { lon, lat, footprint } = home;
      targets.set(egid, { ...base, id: `building-${egid}`, source: footprint ? 'openstreetmap' : 'approximate',
        lon, lat, footprint });
    }
  }
  return { revision, targets: [...targets.values()] };
}
