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
- Choose rain or collapse in the map event selector, then drag across the map to submit that rectangular area to the backend simulator. A colored frame shows each full world event; the existing filled overlay shows cells the vehicle has observed. Both event layers come from backend WebSocket data. The rectangle shown during dragging is only an input preview.
- Choose clear event and drag an area to remove active weather/collapse effects and temporary obstacle marks in that area; event history remains for audit.
- The backend validates the command and stores the event as world state, then sends the authoritative `world_region_events` list in the event update. The same list is sent in the WebSocket reconnect snapshot. The sensor loop checks nearby event cells every 0.1 seconds, even while the vehicle is stopped; only a changed observation triggers inference, an observed overlay update, and route replanning.
- `data/map.json` contains the map's terrain labels and semantic features based on `goose_semantic_map_v2.0.owl`; the backend loads it at startup. The frontend fetches dimensions, terrain cells, and features from `GET /api/map` once at page startup.
- Vehicle start/stop commands control the backend simulation; vehicle positions are streamed to the Phaser map over WebSocket.
- Goal setting runs weighted 8-neighbor A* using known event cells. The vehicle observes within a five-cell radius and replans when its sensor discovers a change. Previously seen events remain known until the vehicle sees those cells again; event submission alone does not change its route.
- `backend/reasoner.py` validates the relevant OWL vocabulary and derives per-cell traversability assessments from observed rain and collapse events. Rain raises the cost of loose terrain; collapse blocks cells and takes precedence where events overlap. The WebSocket state snapshot and `events.updated` messages expose known assessments, including decision IRIs, rule names, and source event IDs.
- `/ws` sends a mutable state snapshot on connect or reconnect, then pushes event, route, obstacle, and vehicle changes. `GET /api/health` is a health check.

Run backend tests with `uv run python -m unittest discover -s tests -v`.
