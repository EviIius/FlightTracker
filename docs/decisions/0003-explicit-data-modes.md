# 0003. One labelled data mode at a time, with a single fallback

**Status:** accepted, November 2026

## Context

The old app moved between live data, a cached copy and generated demo aircraft as its quota ran out and recovered. Even with a source badge, the map changed character from one refresh to the next, and a visitor couldn't tell whether a gap in the sky was real.

## Decision

- The app is in exactly one mode, **live** or **simulation**, and the status pill always says which, with the data's age and source.
- Within live mode, the pill reads **Live** while worldwide data is on schedule (no older than the server's refresh interval plus three minutes) and **Live, delayed** otherwise, with the reason in the data panel.
- If live data fails on the first request, or no on-schedule worldwide data arrives for six minutes, the app switches to the simulation **once**, shows why, and stays there. It never switches back on its own; the visitor can choose **Try live again**.
- Simulated and live aircraft are never mixed.
- A static build without a server (`VITE_LIVE_API=off`) starts in simulation and explains that live data isn't enabled on that deployment.

## Alternatives considered

- **Retry live automatically and switch back.** That reintroduces the flapping this decision exists to remove.
- **Fill gaps in live coverage with simulated aircraft.** It would look busier and be dishonest.

## Consequences

- During an upstream outage, a visitor sees a clearly labelled simulation instead of a broken or partly fake live view.
- After the outage, visitors already on the page stay in simulation until they choose live again. New visitors start live.
