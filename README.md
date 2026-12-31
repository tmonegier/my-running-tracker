# Running tracker

An Angular app to record runs with GPS, keep them, and follow distance and pace over time.

## Run it

Needs Node 22.22.3 or later.

    npm install
    npm start        # http://localhost:4200
    npm test
    npm run build    # static site in dist/running-tracker/browser

## Use it on a phone

Browsers only give the GPS position to pages served over **HTTPS** (or `localhost`).
Publish `dist/running-tracker/browser` on any static host, open it on the phone, and choose
"Add to Home screen". URLs use `#`, so no rewrite rule is needed. If the app is not at the root of
the domain, build with `npx ng build --base-href /folder/`.

The app calls the API under `/api` of its own address. `vercel.json` forwards that to the live API,
and `proxy.conf.json` to `localhost:8080` during development. Requests to `/neondb/auth` go to Neon
Auth, so that its session cookie belongs to the app's address: browsers block it otherwise. On
Vercel, the function `api/neon-auth.mjs` forwards them. Another host needs the same, and its
address in the trusted domains of Neon Auth.

## Good to know

- **The screen must stay on.** A web app gets no GPS while the phone is locked or another app is in
  front. The app keeps the screen on during a run, and "Lock screen" shows a black page that ignores
  touches in a pocket. After an interruption, the missing part counts as a straight line and is
  dotted on the map.
- **Runs are saved on the device first** (IndexedDB), so recording works without a network. The
  app then sends them to
  [my-running-tracker-api](https://github.com/tmonegier/my-running-tracker-api): new points every
  15 seconds during a run, and the summary at the end. Whatever could not be sent goes out the next
  time. Runs that are only on the server are fetched, so a new phone gets the whole history.
- **An account is needed.** Once signed in, the app also works without a network. If the session
  ends during a run, the run can still be finished. Accounts and passwords are kept by
  [Neon Auth](https://neon.com/docs/auth/overview). Signing out leaves the runs on the phone, so
  the next person to sign in there sees them too.
- A run deleted on one device stays on the others that already have it.
- **Imprecise GPS points** count for less instead of being dropped, up to 40 m. The colored point shows
  the accuracy: green up to 5 m, orange up to 15 m, red beyond.
- Map images come from OpenStreetMap, so its servers see which area is displayed. Their free tile
  service suits personal use; choose another provider before publishing to many people.

## Code

- `src/app/core/geo.ts`: filters GPS errors, measures distance, splits and best kilometre
- `src/app/core/tracker.ts`: the run in progress (GPS, pause, screen, recovery)
- `src/app/core/run-store.ts`: storage on the device
- `src/app/core/auth.ts`: the signed-in user, and the token for the API
- `src/app/core/run-sync.ts`, `run-api.ts`: copy of the runs on the server
- `src/app/core/stats.ts`: weekly and monthly progress, personal bests
- `src/app/pages`, `src/app/shared`: screens, map and chart
