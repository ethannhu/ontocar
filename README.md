# Ontocar navigation prototype

## Run locally

In one terminal, start the FastAPI backend:

```bash
uv sync
uv run uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000
```

In another terminal, start the React + Phaser frontend:

```bash
npm install
npm run dev
```

Open the Vite URL (usually `http://localhost:5173`). The Vite dev server proxies `/api` and `/ws` to the backend.

## Map interaction

- Click a traversable cell to set the single navigation goal.
- Shift-click a cell to mark it as an obstacle.
- Choose rain or collapse in the map event selector, then drag across the map to apply that event to a rectangular cell range. Events are retained in the backend snapshot and rendered as colored region overlays.
- Choose clear event and drag an area to remove active weather/collapse effects and temporary obstacle marks in that area; event history remains for audit.
- The backend validates the command, updates its map/event state, then broadcasts the accepted update over WebSocket.
- `data/map.json` contains the map's terrain labels and semantic features based on `goose_semantic_map_v2.0.owl`; the backend loads it at startup. Phaser polls `GET /api/map` once per second for map dimensions, terrain cells, features, and the current goal.
- Vehicle start/stop commands control the backend simulation; vehicle positions are streamed to the Phaser map over WebSocket.
- Goal setting runs weighted 8-neighbor A*: water, rock, obstacles and collapse areas are blocked; terrain labels from the GOOSE ontology determine travel cost, and rain raises costs only inside its selected area. The resulting path is returned in the map snapshot and followed by the vehicle simulation.
- `backend/reasoner.py` validates the relevant OWL vocabulary and derives per-cell traversability assessments from active rain and collapse events. Rain raises the cost of loose terrain; collapse blocks cells and takes precedence where events overlap. Clearing an event area recomputes assessments. `GET /api/map` exposes them in `assessments`, including decision IRIs, rule names, and source event IDs.
- `GET /api/map` returns the initial map snapshot; `GET /api/health` is a health check.

Run backend tests with `uv run python -m unittest discover -s tests -v`.
