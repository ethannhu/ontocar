# Repository Guidelines

## Project Structure & Module Organization

`backend/main.py` owns FastAPI endpoints, WebSocket messages, event storage, and simulation. `backend/vehicle.py` holds motion, local event memory, assessments, and route requests. `backend/observation.py` selects visible cells; `backend/reasoner.py` applies ontology-aligned rain and collapse rules; `backend/planner.py` implements weighted grid A*. Shared shapes and geometry live in `backend/types.py` and `backend/geometry.py`. The React interface is in `src/main.jsx`; Phaser map layers are in `src/FieldMap.jsx`. `data/map.json` supplies terrain and labels; `goose_semantic_map_v2.0.owl` is the source ontology. Tests live in `tests/`. Do not edit generated `dist/` files.

## Build, Test, and Development Commands

- `uv sync`: install Python dependencies from `uv.lock`.
- `uv run uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000`: start the API and WebSocket server.
- `npm install` and `npm run dev`: install frontend dependencies and start Vite, which proxies `/api` and `/ws` to the backend.
- `uv run python -m unittest discover -s tests -v`: run backend tests.
- `npm run build`: verify and bundle the frontend in `dist/`; `npm run preview` serves that bundle.

Run backend and frontend in separate terminals. Check `GET /api/health` for connectivity.

## Event and Navigation Data Flow

Map edits submit commands to the backend. The backend stores full rain and collapse areas and sends `world_region_events` for the global outline layer. Vehicle observations produce separate `region_events` for the filled layer. Only the sensor loop should turn environmental events into vehicle knowledge, run the reasoner, and trigger event-driven replanning. Keep both rendered event layers sourced from backend WebSocket state and updates; a drag rectangle is only input feedback. A* paths should begin ahead of the vehicle, avoiding a return to its current cell center after replanning.

## Coding Style & Testing

Use four spaces in Python and two in JSX, JavaScript, and CSS. Use `snake_case` for Python names, `PascalCase` for React components, and descriptive event codes such as `ENV.RAIN_STARTED`. Keep navigation policy in backend code rather than rewriting ontology labels for temporary conditions. No formatter, linter, or coverage target is configured. Name Python tests `tests/test_*.py`; cover sensor timing, route behavior, and WebSocket snapshot/update contracts when changing those paths. For UI changes, run `npm run build` and inspect the map in a browser.

## Commits & Pull Requests

Git history is unavailable here, so no commit convention can be confirmed. Use short, imperative subjects. Pull requests should explain behavior changes, checks performed, and map or ontology assumptions; include screenshots for visible UI changes.
