# Crowd Rush

**[Play it now](https://crowd-rush-ten.vercel.app)**: free, in your browser, on a computer or phone.

You start alone in a busy city. Run into people to grow your crowd, swallow the smaller crowds, and keep away from the bigger ones. There are four maps and three difficulty levels, and you can play online with friends.

**Controls:** move the mouse to steer. Click or press Space to boost.

## Code

Plain JavaScript on an HTML5 canvas, with no build step. To run it yourself, open `index.html` through any static server.

- `index.html` - page, HUD and menus
- `game.js` - the whole game (simulation, rendering, UI)
- `net.js` - online multiplayer (rooms, invite links, teams) via Supabase Realtime
- `net-config.js` - public Supabase URL + anon key used only for realtime messages
- `vendor/supabase.js` - bundled supabase-js
- `sw.js`, `manifest.webmanifest` - installable offline app
- `version.json` + the `build` meta tag in `index.html` - bump both on every release so players auto-update

Deployed on Vercel.
