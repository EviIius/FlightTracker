# Test fixtures

Real responses captured on 2026-11-28 (trimmed), used to test the provider normalizers
against what the APIs actually send rather than what their docs say they send.

- `opensky-switzerland.json`: OpenSky `/states/all?extended=1` for a bounding box over
  Switzerland. Includes a stale position (EJU49NG, 195 s old) and an aircraft on the ground.
- `adsblol-zurich.json`: adsb.lol `/v2/point/47.45/8.56/30` (ADSBExchange v2 schema),
  five aircraft including one on the ground (`"alt_baro": "ground"`).

OpenSky data is provided for research and non-commercial use; adsb.lol data is ODbL 1.0.
