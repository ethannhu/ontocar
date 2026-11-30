# Ontocar navigation prototype

## Run locally

The demo runs entirely in the browser. Planning, sensing, and ontology-backed assessment live in `src/engine` and do not need the Python service.

```bash
npm install
npm start
```

On Windows, `.\run.ps1` does the same thing. Open `http://localhost:5173`.

To open the demo from another device on the same LAN, use `http://<computer-LAN-IP>:5173` (for example, `http://192.168.1.20:5173`). Allow port 5173 through the computer's firewall if needed. The server binds to all interfaces; the app runs in the browser and does not require the Python backend.

`npm test` checks the TypeScript engine. `npm run check` typechecks it. The Python package under `backend/` mirrors the same rules for the older unittest suite (`uv run python -m unittest discover -s tests -v`); it is not required to run the demo.

## Map interaction

- Click a traversable cell to set the single navigation goal.
- Shift-click a cell to mark it as an obstacle. Right-drag pans the map while an event tool is selected.
- Choose an event, then drag a rectangle. A colored frame shows the full world event; the fill shows cells the vehicle has observed. The drag rectangle is only an input preview.
- Clear removes active events and temporary obstacle marks in that area. Event history remains. The vehicle keeps what it already saw until it looks at those cells again.
- The sensor checks nearby cells every 0.1 seconds, even while the vehicle is stopped. Only a changed observation triggers inference and route replanning. Painting an event does not itself change the route.
- `data/map.json` supplies terrain and labels from `goose_semantic_map_v2.0.owl`. The page imports that file directly.
- Goal setting runs weighted 8-neighbor A*. The vehicle starts with a five-cell view. Fog (`fog_haze`) shrinks that to 2.2 once the vehicle is inside it, and night shrinks it to 3. Memory of unseen cells lasts 60 seconds.
- Assessment rules, kept in `src/engine/reasoner.ts`:
  - Rain (`rain ⊂ weather`) marks loose ground Caution at ×1.8. Hard surfaces are unchanged.
  - Snow (`snow ⊂ H2O`, aligned with `label:snow`) raises passable ground to ×2.05.
  - Ice (`snow_ice ⊂ weather`) raises hard surfaces and snow ground to ×2.7, so the route can leave an icy road.
  - Standing water uses `label:water` plus `waterDepthM` / `maxWaterDepthM`. Low and vegetated ground becomes Blocked; asphalt and bridges stay open.
  - Collapse is not an OWL class. It blocks the whole rectangle as `core:Blocked`, in the same spirit as `label:obstacle`, and it overrides Caution.
  - Fog and night do not change traversal cost. They only shorten sensing.
- Where rules overlap, Blocked wins. Caution keeps the larger multiplier.
