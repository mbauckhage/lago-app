# Lago

Lago is a private web app for the Lago friends group. The first implementation uses the Stream design. [SPEC.md](SPEC.md) describes current and planned behavior.

## Run locally

1. Install Node.js 22.18 or later and start PostgreSQL. Create an empty database called `lago` with `createdb lago`.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` to your database connection URL. For a fresh local database, leave both `LAGO_ADMIN_EMAIL` and `LAGO_ADMIN_PASSWORD` blank.
3. Run `npm ci`, then `npm run build` and `npm start`.
4. Open [Lago](http://127.0.0.1:3000). Enter `admin` in both login fields, then open **Profil → Einstellungen → Mitglieder verwalten** to approve registrations and assign groups.

The server prepares the database schema at startup. Local sign-in opens the existing owner account or creates one if needed. If you configure an initial administrator’s email and a password of at least 12 characters, the server creates that account on first boot. Changing the configured password later does not reset an existing administrator’s password.

To enable **Passwort vergessen?**, set `LAGO_PUBLIC_ORIGIN` to the deployment’s public HTTPS origin, `LAGO_RESET_FROM` to a sender on a verified Resend domain, and `RESEND_API_KEY` to a sending key. Use the origin of the environment that owns the member database. Disable click tracking on the sending domain so reset links go straight to Lago. For local testing, a loopback HTTP origin is accepted outside production. [Resend email API](https://resend.com/docs/api-reference/emails/send-email)

For development, run `./start.sh` and open [Lago with live reload](http://127.0.0.1:5173). Press Ctrl+C to stop the API and frontend. For hosting behind HTTPS, set `NODE_ENV=production`, `HOST=0.0.0.0`, and the database and administrator settings through the host. The site uses the host-provided `PORT` if set.

To check onboarding without modifying accounts, start Vite on port 5187 and run `python scripts/check-onboarding.py`. The Playwright check uses a mocked API. `node --test tests/onboarding.test.js` checks API validation; set `DATABASE_URL` to a test PostgreSQL database to also exercise persisted progress in an isolated schema.

On first startup with a loopback PostgreSQL database, Lago adds sample events, guests, replies, chat history and Crew race points for the local owner. Your edits and read state persist across restarts. Set `LAGO_DEV_SEED=false` in `.env` before starting with a fresh database to start without sample data. The original design exploration is available in [preview](preview/index.html).

### Swiss crew race, without a database

Run `npm ci` and then `npm run demo:race`. Open **[the local race](http://127.0.0.1:5183/?view=race)**. This serves the actual app and crew race with five fictitious racers, including a tie. The loopback-only demo does not connect to a database or forward requests to a Lago installation. Its weather is real: the same server-side reader as production fetches public Swiss weather, without an API key or rider data. Stop it with Ctrl+C. In the regular app, open **Crew** and select any of your groups.

The flight descends from orbit into the regional sky over Rapperswil. The camera flies above a rounded version of the driven track, anticipating broad bends up high and looking along the immediate road during low passes. Ordinary cruise is **5 map km per playback second**, rising smoothly to **11 km/s** on long empty stretches, with moderation on sharper turns and for visible landmarks. Approaching members, the camera descends along its path and slows without stopping, zooming towards them or turning to track them. Tied and nearby riders share a low pass; the camera stays above the terrain, including underground positions, and continues directly into the final pullback. Portal entrances remain visible without floating text. **Streckenübersicht** ends the flight and fits the route. **Rundflug starten** replays the flight. The north-up minimap shows just the route, riders and camera position. Drag to rotate (move the globe at planetary distances); Shift-drag, two-finger drag or arrow keys pan; wheel, pinch and +/− zoom. **Pos1** fits the route. The ticker opens the standings; manually selecting a rider still centres the camera there. Reduced motion opens the overview directly. If WebGL 2 is unavailable or lost, the illustrated map remains usable.

During the flight, use the **Flugtempo** dropdown to choose **1×**, **1.5×**, **2×**, **3×** or **5×**. The flight and its solar timeline continue from the current position at the selected speed. Replays start at **1×**.

**Coverage.** The Earth is one continuous spherical mesh with measured relief, a limited ink palette, bathymetric bands, classified land cover, rivers and borders. There are **no photographic basemaps**. Alpine relief (3.5°–14.75° E, 43.5°–50.75° N) is sampled about every 400–500 m, with finer thematic plates along the route. Outside the local Rapperswil survey the relief is exaggerated 1.45×. Most of the circuit is schematic. The detailed course starts on the Rapperswil side of the Seedamm road bridge, crosses towards Hurden and returns via Jona to the same line. Both road centrelines are bundled from © OpenStreetMap contributors ([ODbL](https://www.openstreetmap.org/copyright)), routed by OSRM; no routing service is contacted during play. The Seedamm bridge spans use mapped abutments with illustrative structural details. Vegetation and out-of-town settlement symbols are representative.


**Crew maps.** Create groups and assign members in the administrator settings. A new database starts without preset crews. In **Profil → Einstellungen → Profil**, choose a Swiss address and enable sharing individually for each crew. Searches and selections are verified through swisstopo. Sharing reveals your name and building location. For buildings outside survey coverage, Lago queries OpenStreetMap for a nearby footprint when you enable sharing. Changing your address turns off every switch. Removing a membership also removes its permission.

The loopback race demo includes five fictitious racers with separate mapped home buildings, including one out-of-town footprint fixture. It does not connect to a database or forward requests to a Lago installation. Address suggestions and profile edits in this isolated demo are served from its local fixtures.

In the full app, sign in and select a group under **Crew**. `/?view=race` opens your only crew or lets you choose among several. Every crew has the same 3D course and controls. If the standings page falls back to the illustration, **3D erneut laden** reloads the race without clearing the session.

The bundled [swissBUILDINGS3D 3.0 Beta](https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0-beta) export covers the **Rapperswil-Jona municipality**: 5,978 surveyed objects, including 5,644 distinct register-linked buildings. It preserves the measured exterior shapes, roof planes, overhangs and façades supplied by the source. The sheets date from 2022 and 2025; they do not model individual windows or interiors. Colours and nighttime lighting are illustrative. Each building is placed at 1:1 scale with a rigid transform rather than stretched to fit the map. The 5 cm encoding grid describes rounding, not the accuracy or currency of the survey. A local height field sampled at about 10 m from **swissALTI3D** uses the same constant elevation offset as the buildings to meet the atlas lake level; roads and cameras share that terrain.

At distant scales the terrain carries ink from the same surveyed roofs. Nearby, 98 compressed tiles stream from the app itself, with a tighter visible-triangle and memory budget on phones. Regional coverage is not filled with invented houses if a tile fails. The adjacent street and water vectors are bundled separately (OpenFreeMap / OpenMapTiles, © OpenStreetMap contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)). Building and terrain sources: **©swisstopo**, swissBUILDINGS3D, swissALTI3D, swissBOUNDARIES3D and the [official directory of building addresses](https://www.swisstopo.admin.ch/en/official-directory-of-building-addresses); [terms of use](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices). Input sheet IDs, street-vector snapshot and register date are recorded in the bundled index.

**Seasonal reveal.** The highlighted route, inset and illustrated map stop at the leader. The flight visits the leader and then pulls back; ordinary roads remain visible everywhere. With no riders, no race route is drawn. In `npm run demo:race`, open `?view=race&diagnostics=1` and use the **Ganze Rennstrecke anzeigen** switch in the upper-left corner of the 3D map to reveal the entire circuit, or uncheck it to restore the current season. On the illustrated map the same switch is in the upper-right corner. It starts off and is not offered in production builds.

With the demo running, `npm run build` followed by `python scripts/check-race-reveal.py` checks the development switch, the production cutoff, a year rollover and the 2D fallback using only fictitious riders.

**Tunnels.** From afar a dashed line indicates the revealed underground alignment. Up close, only the rock around an occupied tunnel position turns translucent: the kart or loaded shuttle is visible on the tunnel floor, and tied riders share the same opening. Select a racer from **Crew Points** for a close view. The [local tunnel demo](http://127.0.0.1:5183/?view=race&demo=tunnels) puts Alva on the Vereina shuttle and Lumi and Nilo together in a road tunnel. This fixes only the fictitious standings’ season progress; sunlight and weather still use the real clock. Road bores on the race spline are schematic, derived from pronounced ridges in the measured terrain, not a surveyed tunnel inventory. The three named pass roads remain on the surface. Other streets use broken ink only where OpenStreetMap marks a tunnel. If the race spline or elevation field changes, run `python scripts/prepare-race-tunnels.py` (NumPy, Pillow and Node); `python scripts/prepare-race-landscape.py --streets-only` rebuilds the offline road plates.

The globe, race flight and Alpine plates are bundled and work without external map services. Away from the Alps the offline relief is generalised (roughly 10–20 km on desktop). Phones and data-saver clients fetch compact base plates instead: about 2.6 MB versus 8.2 MB of initial atlas images, including the shared local survey terrain. Online, close exploration can refine terrain outside the Alps with worldwide height tiles. Outside Rapperswil-Jona the closest views can render OpenStreetMap footprints; their heights may be estimated. These optional requests contain tile addresses, never standings or rider data. Data-saver mode skips optional external tiles, not the bundled local building survey.

**Weather, light and names.** While the map is visible it checks [MeteoSwiss local forecasts](https://opendatadocs.meteoswiss.ch/e-forecast-data/e4-local-forecast-data) every 12 minutes and radar every five minutes. The server packs recent hourly point forecasts into a roughly 3 km grid; precipitation intensity uses the [1 km radar](https://opendatadocs.meteoswiss.ch/d-radar-data) where available. Fog, cloud layers and rain/snow mix follow the forecast; hail needs a fresh local signal of at least 80% probability in the seasonal April–September hail product. No echo and no coverage are distinct. Radar expires after 20 minutes; forecasts need a valid time slot and a run no older than six hours. Failed refreshes retry; the atlas uses only valid data. Clouds beyond the Swiss weather region are illustrative.

**Fog height.** The hourly MeteoSwiss local product identifies fog and low stratus but does not publish their top. For affected locations the server compares forecast points at known elevations within 15 km, looking for fog in the valley and low-cloud-free points above it. A supported transition gives an estimated top in metres above sea level. Hills can project above the fog and the camera clears it when ascending. If the evidence is missing or contradictory, the layer is schematic. The underside of elevated stratus is illustrative, not a measured cloud base.

Raised low and middle cloud banks have sunlit edges and shaded undersides. High clouds are thin 3D streaks. Their coverage comes from the same local forecast; their representative height comes from the dominant cloudy band across the 400, 300, 250 and 200 hPa levels of [DWD ICON-D2 via Open-Meteo](https://open-meteo.com/en/docs/dwd-api). One optional server request per forecast refresh samples 35 fixed locations for the four forecast hours; the client receives 140 height bytes before encoding. The estimate describes the model layer’s height above sea level. Where the profile is unavailable or shows no high cloud but the local forecast does, the atlas uses a schematic 9 km height. No rider or camera locations are sent to the provider.

The high layer uses at most one instanced draw, no cloud texture and no ray marching; compact devices use at most 49 streaks, versus 162 on desktop. Only nearby streaks are drawn. The visual weather fringe extends about 30 km from the forecast edge into neighbouring countries; precipitation stays within the forecast coverage. Clouds fade with camera range from 80 to 240 km, leaving an unobstructed overview and globe.

The sun, shadows, building windows and streets follow a full day during the flight, starting and ending at current Swiss time. Interrupting the flight holds the lighting; returning to **Streckenübersicht** restores the current time. Weather always uses real time. At wide zoom, only key names are shown. Closer views load nearby [swissNAMES3D](https://www.swisstopo.admin.ch/en/landscape-model-swissnames3d) survey names (©swisstopo), then local vector names. Phone labels avoid the controls and use a smaller budget. A stationary dry map sleeps between updates; nearby precipitation animates at a capped rate and stands still with reduced motion. Hidden maps do not poll or render.

**Basemap sources.** [Natural Earth](https://www.naturalearthdata.com/) (public-domain boundaries, hydrography and names); [MODIS MCD12Q1 / NASA GIBS](https://doi.org/10.5067/MODIS/MCD12Q1.061) (2024 IGBP classes). [© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium](https://doi.org/10.5281/zenodo.7254221), CC BY 4.0: the class map, not the Sentinel imagery composites. Roads and footprints: [OpenFreeMap](https://openfreemap.org/), [© OpenMapTiles](https://openmaptiles.org/), data from [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. Elevation: [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), including [regional source credits and licences](https://github.com/tilezen/joerd/blob/master/docs/attribution.md): EU-DEM / Copernicus funded by the European Union, offene Daten Österreichs, USGS SRTM/GMTED2010 and NOAA ETOPO1. Swiss inset: BFS / GEOSTAT via [Swiss Maps 2021](https://github.com/interactivethings/swiss-maps).

Normal builds use the checked-in assets. `python scripts/prepare-race-landscape.py` regenerates the plates with NumPy, Pillow, rasterio, certifi, Shapely 2 and mapbox-vector-tile; `--mobile-only` derives the compact set locally. `python scripts/prepare-race-names.py` rebuilds name tiles with pyproj. `node --test tests/crew-race.test.js tests/race-atmosphere.test.js` covers the rail, solar clock, weather and refresh rules. With the demo running, `python scripts/check-race.py` exercises the live tour in Chromium (Python Playwright with `playwright install chromium`); `--evidence <directory>` saves screenshots and `--video <path.webm>` records it. `python scripts/check-race-weather.py` checks rare and unavailable weather, including phone gestures and landscape layout, using synthetic responses isolated to its test browser.

Visible names and rider pins follow the terrain on every rendered frame. Names keep a fixed offset; when space runs out, lower-priority labels hide rather than jump across their feature. With the demo running, `python scripts/check-race-labels.py` compares label positions to survey and model anchors during a flight, drag and zoom on desktop and phone layouts (Python Playwright and Pillow).

To rebuild the city export, run `python scripts/prepare-rapperswil.py --cache <source-directory>` with NumPy, Pillow, pyproj, rasterio, mapbox-vector-tile and Shapely 2.1+ (GEOS 3.10+). The cache holds the public source archives; the export creates neutral municipality tiles and a matching server-side register lookup. `node --env-file-if-exists=.env --test tests/rapperswil.test.js` checks the packed meshes and selected identifier joins. With `npm run demo:race` running, `npm run build` followed by `python scripts/check-rapperswil.py` visits each configured roof in the built client on desktop and phone without an external map service.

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
