# Crowd Rush

A browser crowd game (HTML5 canvas, vanilla JS, no build step). Open `index.html` through any static server.

- `index.html` - page, HUD and menus
- `game.js` - the whole game (simulation, rendering, UI)
- `net.js` - online multiplayer (rooms, invite links, teams) via Supabase Realtime
- `net-config.js` - public Supabase URL + anon key used only for realtime messages
- `vendor/supabase.js` - bundled supabase-js
- `sw.js`, `manifest.webmanifest` - installable offline app
- `version.json` + the `build` meta tag in `index.html` - bump both on every release so players auto-update

Deployed on Vercel as its own project, separate from LearnOS.
