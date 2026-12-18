import { DateTime } from 'luxon';
import { weatherService,weatherPaths } from '../server/race-weather.js';
import { raceBuildingOverlay } from '../server/race-buildings.js';

// Vite serve-only middleware. No database, credentials, proxy or production API access.
export function raceDemo(buildingSetting='["St. Gallerstrasse 40"]') {
  const weather=weatherService();
  let overlay;
  const group = { id: 'Lago Nostre', name: 'Lago Nostre', photo: null };
  const fixtures = [
    ['Alva Licht', 32, 25, 16], ['Nilo Bergwind', 24, 21, 12], ['Lumi See', 24, 21, 12],
    ['Miro Moos', 18, 8, 6], ['Fina Wolke', 6, 3, 0]
  ];
  function members() {
    const year = DateTime.now().setZone('Europe/Zurich').year;
    return fixtures.map(([name, attendance, hosting, driving], i) => ({
      id: 101 + i, name, groups: [group.id], approved: true, photo: null, race_year: year,
      race_points: attendance + hosting + driving, race_attendance_points: attendance,
      race_hosting_points: hosting, race_driving_points: driving, race_no_show_points: 0
    }));
  }
  return {
    name: 'lago-local-race-demo',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req,res,next) => {
        if (req.url !== '/') return next();
        res.writeHead(302,{Location:'/?view=race'}).end();
      });
      server.middlewares.use('/api', (req, res) => {
        const path = new URL(req.url, 'http://localhost').pathname;
        if(req.method==='GET' && path==='/race/buildings') {
          res.setHeader('Cache-Control','private, no-store');
          res.setHeader('Content-Type','application/json');
          const local=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
            /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(req.headers.host??'');
          if(!local || req.headers['sec-fetch-site']==='cross-site' || (req.headers.origin && req.headers.origin!==`http://${req.headers.host}`)) {
            res.writeHead(403).end(JSON.stringify({message:'Nur in der lokalen Renn-Demo verfügbar.'}));return;
          }
          try {res.end(JSON.stringify(overlay??=raceBuildingOverlay(buildingSetting)));}
          catch(e) {server.config.logger.error(`Rennatlas: ${e.message}`);res.writeHead(500).end(JSON.stringify({message:'Gebäudeauswahl nicht verfügbar.'}));}
          return;
        }
        if(req.method==='GET' && Object.hasOwn(weatherPaths,path)) {
          void weather.get(weatherPaths[path]).then(({body,status})=>{
            res.writeHead(200,{'Content-Type':'application/json','Content-Encoding':'gzip','Cache-Control':'no-store','X-Lago-Weather':status}).end(body);
          }).catch(()=>res.writeHead(503,{'Content-Type':'application/json'}).end(JSON.stringify({message:'Wetterdaten nicht verfügbar.'})));
          return;
        }
        if (req.method === 'GET' && path === '/events/live') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
          res.write(': demo\n\n');
          return;
        }
        const rows = members();
        const data = {
          '/me': { ...rows[0], crewEnabled: true, admin: false, calendar_prompt_seen: true, push_updates: false },
          '/me/groups': [group], '/members': rows, '/events': [], '/push': { endpoints: [] }
        };
        const person = rows.find(row => path === `/members/${row.id}/points`);
        if (req.method !== 'GET') res.statusCode = 405;
        else if (!(path in data) && !person) res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(res.statusCode >= 400 ? { message: 'In der lokalen Renn-Demo nicht verfügbar.' } :
          person ? { attendance: person.race_attendance_points, hosting: person.race_hosting_points } : data[path]));
      });
    }
  };
}
