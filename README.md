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

The flight descends from orbit through a global cloud layer to Rapperswil. Its high aerial path rounds off the street’s small bends and turns with the overall direction of the route. It covers **5 map km per playback second** regardless of slope or curvature. An in-frame landmark with a clear line of sight can slow a pass by up to 23%; the caption names it. The flight brakes briefly to show each occupied position, sharing a stop for tied riders, then climbs into the overview. **Flug überspringen** skips the tour; **Rundflug starten** replays it. **Atlasorte** includes the Sent turnaround and cross-border destinations. Drag to rotate (move the globe at planetary distances); Shift-drag, two-finger drag or arrow keys pan; wheel, pinch and +/− zoom. **Pos1** fits the route. The ticker opens the standings; selecting a rider centres the camera there. Reduced motion opens the overview directly. If WebGL 2 is unavailable or lost, the illustrated map remains usable.

**Coverage.** The Earth is one continuous spherical mesh with measured relief, a limited ink palette, bathymetric bands, classified land cover, rivers and borders. There are **no photographic basemaps**. Alpine relief (3.5°–14.75° E, 43.5°–50.75° N) is sampled about every 400–500 m, with finer thematic plates along the route and at the start. The race follows the existing standings spline, not navigation-grade roads. Relief is exaggerated 1.45×; settlement and vegetation symbols are representative, not a survey of individual buildings or trees.

The globe, race flight and Alpine plates are bundled, need no keys, and work without external map services. Away from the Alps the offline relief is generalised (roughly 10–20 km). Online, close exploration can refine it with worldwide height tiles. A worker draws local OpenStreetMap vectors at the requested display scale; the closest views render mapped building footprints as a single mesh where available. Heights may be estimated. These optional requests contain tile addresses, never standings or rider data; the offline atlas stays visible during loading, on failure, in data-saver mode and outside the ±84.5° detail band. The terrain reuses an instanced grid, streams only nearby detail and renders on demand after motion stops.

**Sources.** [Natural Earth](https://www.naturalearthdata.com/) (public-domain boundaries and hydrography); [MODIS MCD12Q1 / NASA GIBS](https://doi.org/10.5067/MODIS/MCD12Q1.061) (2024 IGBP classes). [© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium](https://doi.org/10.5281/zenodo.7254221), CC BY 4.0: the class map, not the Sentinel imagery composites. Roads and footprints: [OpenFreeMap](https://openfreemap.org/), [© OpenMapTiles](https://openmaptiles.org/), data from [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. Elevation: [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), including [regional source credits and licences](https://github.com/tilezen/joerd/blob/master/docs/attribution.md): EU-DEM / Copernicus funded by the European Union, offene Daten Österreichs, USGS SRTM/GMTED2010 and NOAA ETOPO1. Swiss inset: BFS / GEOSTAT via [Swiss Maps 2021](https://github.com/interactivethings/swiss-maps). Clouds are illustrative, not live weather.

Normal builds use the checked-in assets. To regenerate the plates, run `python scripts/prepare-race-landscape.py` with NumPy, Pillow, rasterio, certifi and mapbox-vector-tile installed. `node --test tests/crew-race.test.js` checks the rail, shot boundaries and globe navigation. With the demo running, `python scripts/check-race.py` exercises the real-time tour and controls in Chromium (Python Playwright with `playwright install chromium`); `--evidence <directory>` saves screenshots and `--video <path.webm>` records it.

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
