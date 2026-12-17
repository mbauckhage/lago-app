# Lago

Lago is a private web app for the Lago friends group. The first implementation uses the Stream design. [SPEC.md](SPEC.md) describes current and planned behavior.

## Run locally

1. Install Node.js 22.18 or later and start PostgreSQL. Create an empty database called `lago` with `createdb lago`.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` to your database connection URL. For a fresh local database, leave both `LAGO_ADMIN_EMAIL` and `LAGO_ADMIN_PASSWORD` blank.
3. Run `npm ci`, then `npm run build` and `npm start`.
4. Open [Lago](http://127.0.0.1:3000). Enter `admin` in both login fields, then open **Profil → Einstellungen → Mitglieder verwalten** to approve registrations and assign groups.

The server prepares the database schema at startup. Local sign-in opens the existing owner account or creates one if needed. If you configure an initial administrator’s email and a password of at least 12 characters, the server creates that account on first boot. Changing the configured password later does not reset an existing administrator’s password.

For development, run `./start.sh` and open [Lago with live reload](http://127.0.0.1:5173). Press Ctrl+C to stop the API and frontend. For hosting behind HTTPS, set `NODE_ENV=production`, `HOST=0.0.0.0`, and the database and administrator settings through the host. The site uses the host-provided `PORT` if set.

On first startup with a loopback PostgreSQL database, Lago adds sample events, guests, replies, chat history and Crew race points for the local owner. Your edits and read state persist across restarts. Set `LAGO_DEV_SEED=false` in `.env` before starting with a fresh database to start without sample data. The original design exploration is available in [preview](preview/index.html).

### Swiss crew race, without a database

Run `npm ci` and then `npm run demo:race`. Open **[the local race](http://127.0.0.1:5183/?view=race)**. This serves the actual app and Lago Nostre Standings page with five fictitious racers, including a tie. The loopback-only Vite demo reads and writes no database and does not forward API requests. Stop it with Ctrl+C. In the regular app, use **Crew → Lago Nostre Standings**, or `/?view=race` after signing in with access to that crew.

The flight goes from orbit to Rapperswil, follows the circuit past each occupied position, and finishes at the overview. **Flug überspringen** skips it; **Rundflug starten** replays it. Drag to rotate; Shift-drag, two-finger drag or arrow keys pan; wheel, pinch and +/− zoom. **Pos1** fits the route. Tap the ticker for the full standings and select a rider to centre the view on their position. Reduced motion starts at the overview. WebGL 2 is required for 3D; if unavailable or lost, the page keeps the illustrated race and standings.

The atlas is a race visualisation, not a navigation map: the road follows the existing standings spline, relief is exaggerated 1.8×, and trees and landmark models use cartographic scale. All imagery and elevation are bundled locally. The national view uses about 3 MB of imagery and height data; sharper aerial tiles are fetched from the app only near the camera. The idle overview does not run a render loop. The demo needs no map account, token or internet tile service.

**Geographic sources.** Aerial imagery: [©swisstopo, SWISSIMAGE](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices). Elevation: [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) ([source credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)): Europe terrain data produced using Copernicus data and information funded by the European Union – EU-DEM layers; Austria terrain data © offene Daten Österreichs – Digitales Geländemodell (DGM) Österreich; GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey; global ETOPO1 terrain data, U.S. National Oceanic and Atmospheric Administration. Globe: [NASA Blue Marble via GIBS](https://earthdata.nasa.gov/gibs); clouds are illustrative. Boundary and lake geometry: BFS / GEOSTAT via [Swiss Maps 2021](https://github.com/interactivethings/swiss-maps). Tree placement is sampled from aerial colours, not an individual-tree inventory.

Normal builds use the checked-in assets. To regenerate them, run `python scripts/prepare-race-landscape.py` with NumPy and Pillow installed (downloads source data). `node --test tests/crew-race.test.js` checks the route and timings. With the demo running, `python scripts/check-race.py` exercises the full real-time tour and controls in Chromium (Python Playwright with `playwright install chromium`); add `--evidence <directory>` to capture screenshots.

### Local database on the setup machine

This checkout has a dedicated PostgreSQL instance on `127.0.0.1:5433`. Its data is in the ignored `.lago-local/postgres` directory, and the ignored `.env` contains the connection and local administrator credentials. `./start.sh` starts this database if needed and leaves it running when the app stops.

The startup script requires the PostgreSQL major version recorded in the data directory (currently 14). It checks `PATH`, then the matching Homebrew installation under `/opt/homebrew` or `/usr/local`, and displays the database log if startup fails. A different major version cannot open the existing data directory.

## Railway

The Lago Railway project has `test` and `production` environments. Each has an app and its own persistent PostgreSQL service. The app listens on port 3000 in Railway, uses the database's private connection URL, and serves a database-backed readiness check at `/api/health`.

Railway automatically deploys the `lago` service from `mbauckhage/lago-app` when you push to either deployment branch.

| GitHub branch | Railway environment | URL |
| --- | --- | --- |
| `test` | `test` | <https://test.lagonostre.ch> |
| `main` | `production` | <https://lagonostre.ch> |

Crew is enabled automatically in local development and is off by default in hosted environments. Set `LAGO_CREW_ENABLED=true` in the Railway `lago` service variables for the environment where you want Crew, then deploy the variable change. The frontend reads the flag from the API at runtime.

## Frontend components and styling

The Vue app uses Tailwind CSS v4 through `@tailwindcss/vite`. Shared colors and the font live in the `@theme` block in `src/style.css`; layout and component styling use utility classes.

- `src/components/ui/AppButton.vue`: primary, soft, plain, icon, danger and danger-plain variants. Defaults to `type="button"`; use `type="submit"` for form submissions. Native attributes and click listeners pass through.
- `AppTab.vue`: navigation button with an icon and an `active` prop that sets `aria-current="page"`.
- `AppAvatar.vue`: photo or name initials, with an optional `large` size.
- `FormField.vue`: a label wrapping slotted native inputs or textareas; `checkbox` selects the checkbox layout. Native controls retain form names, validation and Vue bindings.
- `AppSheet.vue`: native modal dialog with title/default slots and exposed `showModal`, `close` and `open` APIs. Native focus management and Escape handling are preserved.
- `src/components/events/EventCard.vue` and `RsvpControls.vue`: compose the UI primitives, receive data via props and emit actions. API calls remain in `App.vue`.

```vue
<AppButton variant="soft" :disabled="busy" @click="save">Speichern</AppButton>
<FormField>Anzeigename<input v-model="name" name="name" required></FormField>
```

## Push notifications

Use HTTPS on hosted installations. On iPhone/iPad (iOS 16.4+), add Lago to the Home Screen, launch it there, and allow notifications when prompted. If you dismissed the prompt, turn **Push für dieses Konto** off and back on under **Profil → Einstellungen** to try again. The checkbox controls delivery across subscribed devices and attempts to register the current browser when turned on. Signing out disconnects the current device.

Invitations, edits and cancellations enqueue notifications in PostgreSQL. The running API delivers them every five seconds, retries temporary failures, and deletes expired subscriptions. Set `WEB_PUSH_SUBJECT` to a monitored `mailto:` address. VAPID keys are generated automatically and persisted in `push_config`; preserve that table across deployments. Email delivery remains planned.
