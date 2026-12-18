import { DateTime } from 'luxon';
import { weatherService,weatherPaths } from '../server/race-weather.js';
import { memberHomeOverlay,raceDemoAddresses } from '../server/race-buildings.js';

// Vite serve-only middleware. No database, credentials, proxy or production API access.
export function raceDemo() {
  const weather=weatherService();
  const group = { id: 'race-demo', name: 'Seegruppe (Demo)', photo: null };
  const demoHomes=raceDemoAddresses();
  demoHomes[4]={address:'Demohaus 5, Zürich',egid:999999999,lon:8.5485,lat:47.3765,
    footprint:{coordinates:[[8.54846,47.37647],[8.54854,47.37647],[8.54854,47.37653],[8.54846,47.37647]],height:10}};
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
  const homes=members().map((person,i)=>({...person,home_egid:demoHomes[i]?.egid,home_lat:demoHomes[i]?.lat,home_lon:demoHomes[i]?.lon,home_footprint:demoHomes[i]?.footprint??null,homeVisible:true}));
  return {
    name: 'lago-local-race-demo',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req,res,next) => {
        if (req.url !== '/') return next();
        res.writeHead(302,{Location:'/?view=race'}).end();
      });
      server.middlewares.use('/api', async (req, res) => {
        const path = new URL(req.url, 'http://localhost').pathname;
        if(req.method==='GET' && path==='/race/buildings') {
          res.setHeader('Cache-Control','private, no-store');
          res.setHeader('Content-Type','application/json');
          const local=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
            /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(req.headers.host??'');
          if(!local || req.headers['sec-fetch-site']==='cross-site' || (req.headers.origin && req.headers.origin!==`http://${req.headers.host}`)) {
            res.writeHead(403).end(JSON.stringify({message:'Nur in der lokalen Renn-Demo verfügbar.'}));return;
          }
          try {res.end(JSON.stringify(memberHomeOverlay(homes)));}
          catch(e) {server.config.logger.error(`Rennatlas: ${e.message}`);res.writeHead(500).end(JSON.stringify({message:'Gebäudeauswahl nicht verfügbar.'}));}
          return;
        }
        if(req.method==='POST'&&path==='/me/home-addresses') {
          let raw='';
          for await(const chunk of req) raw+=chunk;
          let query='';
          try {query=JSON.parse(raw).query?.toLocaleLowerCase('de-CH')??'';} catch {}
          res.setHeader('Content-Type','application/json');
          res.end(JSON.stringify({results:demoHomes.map((home,i)=>({...home,addressId:5000+i,label:home.address})).filter(home=>home.label.toLocaleLowerCase('de-CH').includes(query))}));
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
        const profile={...rows[0],homeAddress:homes[0].homeAddress??demoHomes[0]?.address??'',homeVisible:homes[0].homeVisible,crewEnabled:true,admin:false,calendar_prompt_seen:true,push_updates:false};
        const homeSettings = () => ({
          address: profile.homeAddress, revision: 'demo',
          groups: [{ ...group, shared: profile.homeVisible }]
        });
        const data = {
          '/me/home': homeSettings(),
          '/me': profile,
          '/me/groups': [group], '/members': rows, '/events': [], '/push': { endpoints: [] }
        };
        if(['PATCH','PUT'].includes(req.method)&&path==='/me/home') {
          let raw='';
          for await(const chunk of req) raw+=chunk;
          let body;
          try {body=JSON.parse(raw);} catch {res.writeHead(400).end(JSON.stringify({message:'Ungültige Demoanfrage.'}));return;}
          const home=demoHomes.find((entry,i)=>5000+i===body.addressId);
          if(Object.hasOwn(body,'addressId')&&!home&&body.addressId!==null) {
            res.writeHead(400).end(JSON.stringify({message:'Wähle eine Adresse aus den Suchvorschlägen.'}));return;
          }
          if(Object.hasOwn(body,'addressId')) {
            const row=homes[0];
            Object.assign(row,home?{homeAddress:home.address,home_egid:home.egid,home_lat:home.lat,home_lon:home.lon,home_footprint:home.footprint??null}:{homeAddress:'',home_egid:null,home_lat:null,home_lon:null,home_footprint:null,homeVisible:false});
            if(home) row.homeVisible=false;
            profile.homeAddress=row.homeAddress;
            profile.homeVisible=row.homeVisible;
          }
          if(typeof body.shared==='boolean'&&homes[0].home_egid) {
            homes[0].homeVisible=body.shared;profile.homeVisible=body.shared;
          }
          res.setHeader('Content-Type','application/json');res.end(JSON.stringify(homeSettings()));return;
        }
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
