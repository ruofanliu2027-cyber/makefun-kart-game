[![make.fun](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/c/best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/ruofanliu2027-cyber/makefun-kart-game/rank.svg)](https://make.fun/c/best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/ruofanliu2027-cyber/makefun-kart-game/reward.svg)](https://make.fun/c/best-kart-racer-game-20261222-1600)

# Tidepool Turbo — Driftwood Bay Grand Prix

An original top-down kart racer that runs entirely in the browser: eight karts,
three laps of a seaside circuit, drift-charged mini-turbos, item crates
(turbo, shield, oil slick, comet), chevron boost pads, live standings, a
minimap, and WebAudio engine/music — no assets and no network requests.

![Menu and starting grid](screenshots/1-start.jpg)
![Racing the pack](screenshots/2-play.jpg)

## Play

Serve the `game/` folder with any static server, or use the bundled one:

```sh
node serve.ts        # then open http://localhost:8080
```

- **Drive:** W A S D / arrow keys, or hold the mouse and steer with it
- **Drift:** hold Shift through a corner, release for a mini-turbo
  (hold longer for the orange super mini-turbo)
- **Item:** Space / E / right-click — grab the rainbow `?` crates first
- **Also:** P pause · R restart · M mute · H help · touch controls on mobile

You start sixth on the grid. Grass and sand slow you down, oil spins you out
(a shield or comet shrugs it off), and trailing racers draw stronger items,
so the pack stays in the race until the finish line. A wrong-way warning,
off-road slowdown, live lap timing and a results table round out the race.

## Layout

- `game/` — the static game (`index.html` + `src/main.js`, Canvas 2D, no build step)
- `screenshots/` — real renders of the game (menu/grid, racing, boost, results)
- `main.ts` — hands the entry in: copies `game/` and `screenshots/` to the
  output directory and writes `dossier.json` via `vendor/makefun-game.ts`
- `serve.ts` / `shots.json` — local play server and the screenshot scene list
  (`?shot=start|play|boost|end` stages each scene by simulating the real game)

## License

MIT — see [LICENSE](LICENSE).
