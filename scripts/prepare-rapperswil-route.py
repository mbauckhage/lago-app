"""Refresh the two bundled OSM road centrelines. The app never calls the routing service."""
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

bridge = "8.813315,47.223662"
legs = {"outbound": [bridge, "8.757971,47.200141"], "finish": ["8.890529,47.231022", bridge]}
out = {"source": "© OpenStreetMap contributors (ODbL), routed by OSRM"}
for key, stops in legs.items():
    url = "https://router.project-osrm.org/route/v1/driving/" + ";".join(stops)
    with urlopen(url + "?" + urlencode(dict(overview="full", geometries="geojson", steps="true")), timeout=30) as r:
        route = json.load(r)["routes"][0]
    steps = route["legs"][0]["steps"]
    if key == "outbound" and not any(s["name"] == "Seedammstrasse" and s["distance"] > 2900 for s in steps):
        raise ValueError("The route no longer crosses the Seedamm on the road")
    points = []
    for p in route["geometry"]["coordinates"]:
        if not points or p != points[-1]:
            points.append(p)
    out[key] = points
if not out["finish"][-1] == out["outbound"][0] == list(map(float, bridge.split(","))):
    raise ValueError("Start and finish must meet at the Rapperswil abutment of the Seedamm")
# Northern/southern abutments of the four primary-road brunnel=bridge spans
# in the bundled OpenMapTiles transportation layer. The land between is causeway.
def crossing_vertex(latitude):
    p = min(out["outbound"], key=lambda xy: abs(xy[1]-latitude) if 8.79 < xy[0] < 8.815 else 1)
    if abs(p[1]-latitude) > .00003:
        raise ValueError("Recheck the mapped Seedamm abutments against the new route")
    return out["outbound"].index(p)

out["bridges"] = [[crossing_vertex(n), crossing_vertex(s)] for n,s in
                  [(47.223662,47.222633),(47.219715,47.218990),(47.213910,47.213554),(47.207698,47.207183)]]
out["causewayEnd"] = crossing_vertex(47.205206)
target = Path(__file__).resolve().parents[1] / "src/crew-race/assets/rapperswil-road.json"
target.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
