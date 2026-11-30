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
