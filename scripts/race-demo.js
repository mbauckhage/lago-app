import { DateTime } from 'luxon';
import { weatherService, weatherPaths } from '../server/race-weather.js';
import survey from '../src/crew-race/assets/rapperswil/index.json' with { type: 'json' };

// These fictional groups share one rider, but never scores or home-map consent.
const groups = [{ id: 'see', name: 'Seewind' }, { id: 'grat', name: 'Gratlinie' }];
const names = ['Alva Licht', 'Nilo Bergwind', 'Lumi See', 'Miro Moos', 'Fina Wolke', 'Elio Fels'];
const scores = {
  see: [[0, 32, 25, 16], [1, 24, 21, 12], [2, 24, 21, 12], [3, 18, 8, 6], [4, 6, 3, 0]],
  grat: [[0, 5, 0, 0], [5, 15, 12, 2]]
};
const demoAddress = { addressId: 1, label: 'Musterhaus (fiktiv)' };
const people = names.map((name, i) => ({
  id: 101 + i, name, photo: '', approved: true, nicknames: [],
  groups: groups.filter(g => scores[g.id].some(([n]) => n === i)).map(g => g.id)
}));
function racers(group) {
  const race_year = DateTime.now().setZone('Europe/Zurich').year;
  return scores[group].map(([i, a, h, d]) => ({
    ...people[i], race_year, race_points: a + h + d,
    race_attendance_points: a, race_hosting_points: h, race_driving_points: d, race_no_show_points: 0
  }));
}

async function body(req) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 4096) throw new RangeError();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

export function raceDemo() {
  const weather = weatherService();
  const homes = new Map(groups.map(({ id }) => [id, { address: '', shared: false }]));
  return {
    name: 'lago-local-race-demo',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url !== '/') return next();
        res.writeHead(302, { Location: '/?view=race' }).end();
      });
      server.middlewares.use('/api', async (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const path = url.pathname;
        const send = (status, data) => res.writeHead(status, {
          'Content-Type': 'application/json', 'Cache-Control': 'private, no-store'
        }).end(JSON.stringify(data));
        if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
            !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? '') ||
            req.headers['sec-fetch-site'] === 'cross-site' ||
            (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) {
          return send(403, { message: 'Nur in der lokalen Renn-Demo verfügbar.' });
        }
        if (req.method === 'GET') {
          if (path === '/events/live') {
            res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
            return res.write(': demo\n\n');
          }
          if (Object.hasOwn(weatherPaths, path)) {
            try {
              const { body, status } = await weather.get(weatherPaths[path]);
              return res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip',
                'Cache-Control': 'no-store', 'X-Lago-Weather': status }).end(body);
            } catch { return send(503, { message: 'Aktuelle Wetterdaten sind nicht verfügbar.' }); }
          }
          const data = {
            '/me': { ...people[0], crewEnabled: true, admin: false, calendar_prompt_seen: true, push_updates: false },
            '/me/groups': url.searchParams.get('details') === '1' ? groups : groups.map(g => g.id),
            '/members': people, '/events': [], '/push': { endpoints: [] }
          };
          if (Object.hasOwn(data, path)) return send(200, data[path]);
        }
        const [, id, resource] = /^\/crews\/([^/]+)\/(race|buildings|home)$/.exec(path) ?? [];
        const home = homes.get(id);
        if (home && req.method === 'GET') {
          if (resource === 'race') return send(200, racers(id));
          if (resource === 'home') return send(200, home);
          return send(200, { revision: survey.revision, targets: home.shared ? [{
            id: 'demo-101', name: people[0].name, egid: 999999999, lon: 8.5485, lat: 47.3765,
            source: 'approximate', slot: 1
          }] : [] });
        }
        if ((home && resource === 'home' && req.method === 'PUT') ||
            (path === '/me/home-addresses' && req.method === 'POST')) {
          let data;
          try { data = await body(req); }
          catch { return send(400, { message: 'Ungültige Demoanfrage.' }); }
          if (path === '/me/home-addresses') return send(200, { results: typeof data?.query === 'string' &&
            demoAddress.label.toLowerCase().includes(data.query.trim().toLowerCase()) ? [demoAddress] : [] });
          if (data?.addressId === null || data?.addressId === demoAddress.addressId) {
            home.address = data.addressId ? demoAddress.label : '';
            home.shared = false;
          } else if (typeof data?.shared === 'boolean' && home.address) home.shared = data.shared;
          else return send(400, { message: 'Wähle zuerst ein Demohaus aus.' });
          return send(200, home);
        }
        return send(404, { message: 'In der lokalen Renn-Demo nicht verfügbar.' });
      });
    }
  };
}
