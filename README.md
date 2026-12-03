# Snakes & Ladders Online

Free, random-opponent Snakes & Ladders. No accounts, no money, no ads. Cloudflare Workers + Durable Objects (free plan) and a static client.

- `public/engine.js` shared rules + provably fair dice (used by server, browser verifier and practice mode)
- `src/worker.js` Matchmaker and Match Durable Objects (server-authoritative)
- `public/app.js` UI (board, animations, queue, practice, fairness verifier)

## Guard rails
Server rolls dice from a seed committed (SHA-256) before the game; any game can be replayed and verified. Clients can only ask to roll on their turn. Per-socket rate limits, per-IP queue limits, no same-IP pairing, pair cooldown, optional Turnstile, turn timers with auto-roll, forfeit on idle or disconnect, origin check on WebSockets. Random matching only.

## Develop
    npm i
    printf 'ALLOW_NO_ORIGIN=1\nALLOW_SAME_IP=1\n' > .dev.vars   # local only
    npx wrangler dev
    npm test                 # engine unit tests
    node test/e2e.mjs        # protocol test vs wrangler dev
    node test/browser.mjs    # two real Chrome tabs play a full game

## Status (no-stakes pilot)
Live on Cloudflare Workers (free plan). Turnstile bot check is on. Same-IP pairing is blocked by design. Wins and games are stored locally in the browser only: there is no global leaderboard yet. In-progress matches are lost if the Worker restarts. No ads, prizes or payments.

Tests: `npm test` (engine), `node test/e2e.mjs` and `node test/forfeit.mjs` against `wrangler dev` (forfeit run with `--var TURN_MS:400 --var GRACE_MS:1500`), `node test/browser.mjs` (two Chrome tabs). `test/live.mjs` was used for the pre-Turnstile live two-network check.
