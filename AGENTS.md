# Repository Guidelines

## Project Structure & Module Organization

The browser demo is the runtime. `src/engine/` holds the TypeScript simulation: ontology checks, assessment, sensing, A*, and the vehicle. `src/main.jsx` drives that loop; `src/FieldMap.jsx` draws the Phaser map. `data/map.json` supplies terrain and labels; `goose_semantic_map_v2.0.owl` is the source ontology. `backend/` mirrors the same policy for the existing Python tests and is not required to run the demo. Tests for the engine live in `src/engine/engine.test.ts`; Python tests live in `tests/`. Do not edit generated `dist/` files.

## Build, Test, and Development Commands

- `npm install` then `npm start` (or `.\run.ps1`): install dependencies and open the browser demo. No Python process is involved.
- `npm test`: run the TypeScript engine tests. `npm run check` typechecks `src/engine`.
- `npm run build`: bundle the frontend in `dist/`; `npm run preview` serves that bundle.
- `uv run python -m unittest discover -s tests -v`: run the Python mirror of the same rules.

The demo and its tests are enough to review a change to assessment or planning. Run the Python suite too when `backend/` changes.

## Event and Navigation Data Flow

Map edits update the in-browser simulation directly. World events keep a full rectangle for the outline layer. Vehicle observations produce separate per-cell regions for the filled layer. Only the sensor loop should turn environmental events into vehicle knowledge, run the reasoner, and trigger event-driven replanning. A drag rectangle is only input feedback. A* paths should begin ahead of the vehicle, avoiding a return to its current cell center after replanning. Fog and night change the sensor radius only after the vehicle's own cell has observed them.

## Coding Style & Testing

Use four spaces in Python and two in JSX, JavaScript, TypeScript, and CSS. Use `snake_case` for Python names, `camelCase` for TypeScript functions, `PascalCase` for React components, and descriptive event codes such as `ENV.RAIN_STARTED`. Keep navigation policy in `src/engine` (and the Python mirror) rather than rewriting ontology labels for temporary conditions. No formatter, linter, or coverage target is configured. Name Python tests `tests/test_*.py` and engine tests `src/engine/*.test.ts`. For UI changes, run `npm test`, `npm run build`, and inspect the map in a browser.

## Commits & Pull Requests

Git history is unavailable here, so no commit convention can be confirmed. Use short, imperative subjects. Pull requests should explain behavior changes, checks performed, and map or ontology assumptions; include screenshots for visible UI changes.
