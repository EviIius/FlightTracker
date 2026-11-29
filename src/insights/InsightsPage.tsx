import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { REGION_NAMES, type Insights, type Region } from '../../shared/insights.ts';
import { dataUrl } from '../data/reference.ts';
import { C, Columns, DataTable, LineChart, Scatter, Sparklines, type ScatterPoint } from './charts.tsx';
import { BlocMap, RouteMap } from './maps.tsx';
import { polygonsToPath } from './projection.ts';

const BASE = import.meta.env.BASE_URL;
const nf = new Intl.NumberFormat('en-US');
const n = (x: number) => nf.format(Math.round(x));
const pct = (x: number, digits = 0) => `${(x * 100).toFixed(digits)}%`;
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const word = (k: number) => WORDS[k] ?? String(k);
const ordinal = (k: number) => `${n(k)}${['th', 'st', 'nd', 'rd'][k % 100 > 10 && k % 100 < 14 ? 0 : Math.min(k % 10, 4) % 4]}`;
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const listOf = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (code: string) => {
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
};
const argmax = (values: number[]) => values.reduce((best, v, i) => (v > values[best] ? i : best), 0);
const argmin = (values: number[]) => values.reduce((best, v, i) => (v < values[best] ? i : best), 0);
/** 1 + how many values are strictly greater. */
const ranks = (values: number[]) => {
  const order = [...values.keys()].sort((a, b) => values[b] - values[a]);
  const rank = new Array<number>(values.length);
  order.forEach((i, k) => (rank[i] = k > 0 && values[order[k - 1]] === values[i] ? rank[order[k - 1]] : k + 1));
  return rank;
};
const shortAirline = (name: string) => name.replace(/ (Air Lines|Airlines)$/, '');

/** Airlines labelled on the strategy chart, when present in the data. */
const NOTABLE_AIRLINES = ['RYR', 'WZZ', 'SWA', 'EZY', 'UAL', 'AAL', 'DAL', 'IGO', 'CES', 'THY', 'DLH', 'AFR', 'BAW', 'QTR', 'KLM', 'IBE', 'UAE', 'SIA', 'QFA', 'ETD'];
/** The strategy comparison only considers airlines this big, so one-base regional carriers don't top it. */
const BIG_AIRLINE_LEGS = 3000;

/** Every figure the page's text quotes, computed from the data rather than written in. */
function derive(data: Insights) {
  const { airports: ap, communities, airlines: al, day, robustness: rob, paths } = data;
  const place = (i: number) => ap.city[i] || ap.name[i];
  const destRank = ranks(ap.destinations);
  const centRank = ranks(ap.centrality);

  const topCountries = (members: number[], k: number) => {
    const counts = new Map<string, number>();
    for (const i of members) counts.set(ap.country[i], (counts.get(ap.country[i]) ?? 0) + 1);
    return [...counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, k)
      .map(([code]) => countryName(code));
  };

  const blocs = communities.blocs.map((b, index) => ({
    ...b,
    index,
    name: listOf([...new Set(b.hubs.map(place))].slice(0, 3)),
    regions: (Object.entries(b.regions) as [Region, number][]).sort((x, y) => y[1] - x[1]),
  }));

  // Africa's two largest blocs. A country counts as African when most of its airports are,
  // so the Canary Islands count toward Africa's airports but Spain isn't named as African.
  const tally = new Map<string, [number, number]>();
  ap.country.forEach((c, i) => {
    const t = tally.get(c) ?? [0, 0];
    if (ap.region[i] === 'AF') t[0]++;
    t[1]++;
    tally.set(c, t);
  });
  const african = (c: string) => (tally.get(c)?.[0] ?? 0) * 2 > (tally.get(c)?.[1] ?? 0);
  const africa = blocs
    .map((b) => {
      const members = ap.code.flatMap((_, i) => (ap.region[i] === 'AF' && ap.community[i] === b.index ? [i] : []));
      return { bloc: b, count: members.length, countries: topCountries(members.filter((i) => african(ap.country[i])), 3) };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 2)
    .sort((a, b) => a.bloc.index - b.bloc.index);

  const ru = ap.country.flatMap((c, i) => (c === 'RU' ? [i] : []));
  const ruBloc = argmax(blocs.map((b) => ru.filter((i) => ap.community[i] === b.index).length));
  const russia = {
    total: ru.length,
    inBloc: ru.filter((i) => ap.community[i] === ruBloc).length,
    bloc: blocs[ruBloc],
    partners: topCountries(
      ap.code.flatMap((_, i) => (ap.community[i] === ruBloc && ap.country[i] !== 'RU' ? [i] : [])),
      3,
    ),
  };

  // Hubs: the most central airports, and the one with the fewest destinations among the top ten.
  const byCentrality = [...ap.centrality.keys()].sort((a, b) => ap.centrality[b] - ap.centrality[a]);
  const top = byCentrality.slice(0, 20);
  const topSet = new Set(top);
  const gateway = top.slice(0, 10).reduce((best, i) => (destRank[i] > destRank[best] ? i : best), top[0]);
  const outliers = top.filter((i) => destRank[i] > 150 && i !== gateway);

  const k100 = rob.steps.indexOf(100);
  const resilience = { central: rob.byCentrality[k100], busiest: rob.byDestinations[k100], random: rob.random[k100] };

  const big = al.code.flatMap((_, i) => (al.legs[i] >= BIG_AIRLINE_LEGS ? [i] : []));
  const most = big.reduce((best, i) => (al.hubShare[i] > al.hubShare[best] ? i : best), big[0]);
  const least = big.reduce((best, i) => (al.hubShare[i] < al.hubShare[best] ? i : best), big[0]);
  const labelled = new Set([most, least, ...NOTABLE_AIRLINES.flatMap((c) => (al.code.includes(c) ? [al.code.indexOf(c)] : []))]);

  const minutes = day.total.map((_, b) => b * day.bucketMinutes);
  const peak = argmax(day.total);
  const trough = argmin(day.total);
  const ridges = day.regions.map((r) => ({ ...r, peak: argmax(r.counts) })).sort((a, b) => a.peak - b.peak);
  const regionPeak = (id: Region) => hhmm(minutes[ridges.find((r) => r.id === id)?.peak ?? 0]);
  const atPeak = day.regions
    .slice()
    .sort((a, b) => b.counts[peak] - a.counts[peak])
    .slice(0, 2)
    .map((r) => r.id);
  const transatlantic = atPeak.includes('EU') && atPeak.includes('NA');

  const within = (flights: number) => paths.share.slice(0, flights + 1).reduce((a, b) => a + b, 0);
  const count = ap.code.length;

  return {
    place,
    destRank,
    centRank,
    blocs,
    africa,
    russia,
    hubs: { top, topSet, gateway, outliers },
    resilience,
    airlines: { most, least, labelled },
    day: { minutes, peak, trough, ridges, regionPeak, transatlantic },
    within,
    count,
    pairs: (count * (count - 1)) / 2,
  };
}

export function InsightsPage() {
  const [data, setData] = useState<Insights | null>(null);
  const [ocean, setOcean] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetch(dataUrl('insights.json')).then((r) => (r.ok ? (r.json() as Promise<Insights>) : Promise.reject(new Error(`insights.json returned ${r.status}`)))),
      fetch(dataUrl('basemap/ocean.json')).then((r) => (r.ok ? r.json() : { features: [] })),
    ])
      .then(([insights, oceanGeo]) => {
        setData(insights);
        setOcean(polygonsToPath(oceanGeo.features));
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  return (
    <>
      <header className="bar">
        <a className="brand" href={BASE}>
          <svg viewBox="0 0 32 32" aria-hidden>
            <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.4" />
            <path
              d="M2.5 16h27M16 2.5c4 3.6 6 8.1 6 13.5S20 25.9 16 29.5M16 2.5c-4 3.6-6 8.1-6 13.5s2 9.9 6 13.5"
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.35"
              strokeWidth="1.1"
            />
            <path d="M16 6.5c.8 0 1.2 1.1 1.2 2.6v5.4l7.8 4.3v1.4l-7.8-2.2-.1 5.4 3 2.2v.9l-3.6-.7-.5 1.7-.5-1.7-3.6.7v-.9l3-2.2-.1-5.4-7.8 2.2v-1.4l7.8-4.3V9.1c0-1.5.4-2.6 1.2-2.6z" fill="var(--cyan)" />
          </svg>
          FlightTracker
        </a>
        <nav aria-label="Pages">
          <a href={BASE}>Live map</a>
          <a href={`${BASE}insights.html`} aria-current="page">
            Insights
          </a>
        </nav>
      </header>
      <main id="main">
        {error ? (
          <p className="state">The analysis didn’t load: {error}. Reload the page to try again.</p>
        ) : !data ? (
          <p className="state">Loading the analysis…</p>
        ) : (
          <Report data={data} ocean={ocean} />
        )}
      </main>
    </>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </section>
  );
}

function Report({ data, ocean }: { data: Insights; ocean: string }) {
  const { network, airports: ap, communities, paths, robustness: rob, airlines: al, day, distances, longest, unconfirmedLongest, pipeline } = data;
  const d = useMemo(() => derive(data), [data]);
  const { place, destRank, centRank, blocs, africa, russia, hubs, resilience, airlines } = d;
  const { minutes, peak, trough } = d.day;

  const airportPoints = useMemo(
    () =>
      ap.code.map(
        (code, i): ScatterPoint => ({
          x: ap.destinations[i],
          y: ap.centrality[i] * 100,
          highlight: hubs.topSet.has(i),
          label: code,
          priority: i === hubs.gateway || hubs.outliers.includes(i) ? 0 : 1,
        }),
      ),
    [ap, hubs],
  );
  const airlinePoints = useMemo(
    () =>
      al.code.map(
        (_, i): ScatterPoint => ({
          x: al.destinations[i],
          y: al.hubShare[i] * 100,
          highlight: airlines.labelled.has(i),
          label: shortAirline(al.name[i]),
          priority: i === airlines.most || i === airlines.least ? 0 : 1,
        }),
      ),
    [al, airlines],
  );

  const maxCentrality = Math.ceil(Math.max(...ap.centrality) * 100);
  const maxCut = Math.ceil(Math.max(...rob.byCentrality) / 200) * 200;
  const maxShare = Math.ceil(Math.max(...paths.share) * 10) * 10;
  const maxAloft = Math.ceil(Math.max(...day.total) / 2000) * 2000;
  const maxBin = Math.ceil(Math.max(...distances.counts) / 5000) * 5000;
  const legsOf = (code: string) => al.legs[al.code.indexOf(code)] ?? 0;

  return (
    <article className="report">
      <header className="hero">
        <h1>{n(network.callsignRoutes)} flight routes, one network</h1>
        <p className="dek">
          The route data behind FlightTracker, analysed as a network: which airports hold it together, how it divides into blocs, how airlines build their maps,
          and how a day of flying moves around the planet.
        </p>
        <dl className="figures">
          <div>
            <dt>airports, each reachable from every other</dt>
            <dd>{n(network.connectedAirports)}</dd>
          </div>
          <div>
            <dt>direct airport-to-airport connections</dt>
            <dd>{n(network.connections)}</dd>
          </div>
          <div>
            <dt>flights between two airports, on average</dt>
            <dd>{paths.mean.toFixed(1)}</dd>
          </div>
          <div>
            <dt>blocs, found by community detection</dt>
            <dd>{blocs.length}</dd>
          </div>
        </dl>
        <figure className="hero-map">
          <RouteMap data={data} ocean={ocean} labels={14} />
          <figcaption>
            The {n(data.connections.length)} busiest of {n(network.connections)} direct connections, drawn as great circles on an equal-area map. Brighter lines are
            flown under more callsigns.
          </figcaption>
        </figure>
        <DataTable
          caption="The busiest direct connections"
          head={['Connection', 'Cities', 'Callsign routes']}
          numeric={[2]}
          rows={data.connections.slice(0, 15).map(([a, b, routes]) => [`${ap.code[a]}–${ap.code[b]}`, `${place(a)} to ${place(b)}`, n(routes)])}
        />
      </header>

      <Section id="blocs" title={`The network sorts itself into ${word(blocs.length).toLowerCase()} blocs, and they don’t follow the continents`}>
        <p>
          Community detection groups airports that fly to each other more than to the rest of the world. Africa splits in two. The {africa[0].bloc.name} bloc takes{' '}
          {n(africa[0].count)} of its airports, the most of them in {listOf(africa[0].countries)}; the {africa[1].bloc.name} bloc takes {n(africa[1].count)}, the
          most in {listOf(africa[1].countries)}. And {n(russia.inBloc)} of Russia’s {n(russia.total)} airports form a bloc with {listOf(russia.partners)} instead
          of joining Europe’s.
        </p>
        <div className="multiples">
          {blocs.map((b) => (
            <figure key={b.index} className="multiple">
              <BlocMap data={data} ocean={ocean} bloc={b.index} />
              <figcaption>
                <strong>{b.name}</strong>
                <span>
                  {n(b.size)} airports:{' '}
                  {b.regions
                    .filter(([, c]) => c / b.size >= 0.05)
                    .map(([r, c]) => `${pct(c / b.size)} ${REGION_NAMES[r]}`)
                    .join(', ')}
                </span>
              </figcaption>
            </figure>
          ))}
          <p className="note multiples-note">
            Louvain community detection on the route network, with each connection weighted by the number of callsign routes that fly it. Modularity is{' '}
            {communities.modularity.toFixed(2)}, where 0 means no structure and above 0.3 is usually read as strong. {n(communities.otherAirports)} more airports fall
            in {communities.count - blocs.length} small blocs, such as Iceland with Greenland, not shown. Each bloc is named after the cities of its busiest airports.
          </p>
        </div>
        <DataTable
          caption="The blocs, largest first"
          head={['Bloc', 'Airports', 'By region', 'Busiest airports']}
          numeric={[1]}
          rows={blocs.map((b) => [
            b.name,
            n(b.size),
            b.regions.map(([r, c]) => `${REGION_NAMES[r]} ${c}`).join(', '),
            b.hubs
              .slice(0, 6)
              .map((i) => ap.code[i])
              .join(', '),
          ])}
        />
      </Section>

      <Section
        id="hubs"
        title={`${place(hubs.gateway)} has fewer destinations than ${n(destRank[hubs.gateway] - 1)} other airports, but only ${n(centRank[hubs.gateway] - 1)} do more to hold the network together`}
      >
        <p>
          A hub isn’t only a busy airport. Betweenness centrality measures how often an airport sits on the shortest connection between two others, which
          picks out the bridges between one part of the network and the rest. The biggest outliers are gateways between a regional network and the world:{' '}
          {listOf([hubs.gateway, ...hubs.outliers].map(place))}.
        </p>
        <figure>
          <Scatter
            points={airportPoints}
            renderTip={(i) => (
              <>
                <div className="tip-title">
                  {ap.code[i]}, {place(i)}
                </div>
                <div className="tip-row">
                  <strong>{n(ap.destinations[i])}</strong> destinations, {ordinal(destRank[i])}
                </div>
                <div className="tip-row">
                  <strong>{(ap.centrality[i] * 100).toFixed(2)}%</strong> of shortest connections, {ordinal(centRank[i])}
                </div>
              </>
            )}
            xDomain={[1, 600]}
            yDomain={[0, maxCentrality]}
            xTicks={[1, 3, 10, 30, 100, 300]}
            yTicks={Array.from({ length: maxCentrality + 1 }, (_, i) => i)}
            xFormat={(v) => n(v)}
            yFormat={(v) => `${v}%`}
            xTitle="Destinations with a direct flight (log scale)"
            yTitle="Shortest connections passing through"
            ariaLabel={`Scatter plot of ${n(d.count)} airports, destinations against betweenness centrality. The 20 most central are highlighted.`}
            legend={['The 20 most central airports', 'Other airports']}
          />
          <figcaption>Each dot is an airport. Hover or tap one for its numbers.</figcaption>
        </figure>
        <p className="note">
          Betweenness centrality (Brandes’ algorithm): for every pair of the {n(d.count)} connected airports, find the shortest connections, counted in flights, and
          give each airport along them an equal share of the credit. Shown as a share of all pairs of other airports.
        </p>
        <DataTable
          caption="The 20 most central airports"
          head={['Airport', 'City', 'Destinations', 'Rank', 'Centrality', 'Rank']}
          numeric={[2, 3, 4, 5]}
          rows={hubs.top.map((i) => [ap.code[i], place(i), n(ap.destinations[i]), n(destRank[i]), `${(ap.centrality[i] * 100).toFixed(2)}%`, n(centRank[i])])}
        />
      </Section>

      <Section
        id="resilience"
        title={`Close the 100 most central airports and another ${n(resilience.central)} are cut off. Close 100 at random and ${n(resilience.random)} are`}
      >
        <p>
          The classic test of a network’s resilience: close airports one at a time and count the open ones left stranded, unable to reach the main network.
          Random closures barely register. Targeted ones do real damage, and the bridges matter more than the busiest airports: closing the 100 with the most
          destinations strands {n(resilience.busiest)}.
        </p>
        <figure>
          <LineChart
            x={rob.steps}
            series={[
              { name: 'Most central first', values: rob.byCentrality, color: C.series1 },
              { name: 'Most destinations first', values: rob.byDestinations, color: C.series2 },
              { name: 'At random', values: rob.random, color: C.reference },
            ]}
            yDomain={[0, maxCut]}
            xTicks={[0, 50, 100, 150, 200]}
            yTicks={Array.from({ length: maxCut / 200 + 1 }, (_, i) => i * 200)}
            xFormat={(v) => n(v)}
            yFormat={(v) => n(v)}
            tipTitle={(v) => `${n(v)} airports closed`}
            xTitle="Airports closed"
            yTitle="Open airports cut off from the main network"
            ariaLabel="Line chart of how many open airports are cut off as airports close: most central first, most destinations first, and at random."
            endLabels
          />
        </figure>
        <p className="note">
          Cut off means outside the largest group of airports that can still reach each other. The random line is the mean of {rob.randomRuns} shuffles.
        </p>
        <DataTable
          caption="Open airports cut off, by airports closed"
          head={['Closed', 'Most central first', 'Most destinations first', 'At random']}
          numeric={[0, 1, 2, 3]}
          rows={rob.steps.flatMap((k, i) => (k % 25 === 0 ? [[n(k), n(rob.byCentrality[i]), n(rob.byDestinations[i]), n(rob.random[i])]] : []))}
        />
      </Section>

      <Section id="distance" title={`Any two airports are ${paths.mean.toFixed(1)} flights apart on average. The hardest trip takes ${paths.diameter}`}>
        <p>
          {word(Math.round(d.within(3) * 10))} in ten pairs of airports are three flights or fewer apart, and {pct(d.within(4))} are four or fewer. The exceptions
          are remote airports at the end of short regional lines, like the two ends of the trip below.
        </p>
        <figure>
          <Columns
            columns={paths.share.slice(1).map((share, k) => ({
              label: String(k + 1),
              value: share * 100,
              showValue: share >= 0.05 ? pct(share) : undefined,
              tip: (
                <>
                  <div className="tip-title">
                    {k + 1} flight{k ? 's' : ''}
                  </div>
                  <div className="tip-row">
                    <strong>{n(paths.pairs[k + 1])}</strong> pairs of airports, {share >= 0.001 ? pct(share, 1) : '<0.1%'}
                  </div>
                </>
              ),
            }))}
            yMax={maxShare}
            yTicks={Array.from({ length: maxShare / 10 + 1 }, (_, i) => i * 10)}
            yFormat={(v) => `${v}%`}
            xTitle="Fewest flights needed"
            yTitle="Pairs of airports"
            ariaLabel="Column chart of how many flights separate pairs of airports."
          />
        </figure>
        <ol className="trip" aria-label={`The hardest trip, ${paths.farthest.length - 1} flights`}>
          {paths.farthest.map((i) => (
            <li key={i}>
              <strong>{ap.code[i]}</strong>
              <span>{place(i)}</span>
            </li>
          ))}
        </ol>
        <p className="note">
          Fewest flights between every pair of the {n(d.count)} connected airports ({n(d.pairs)} pairs), ignoring schedules and distance. The trip shown is one of the
          shortest {paths.diameter}-flight itineraries between the {paths.pairs[paths.diameter] === 1 ? 'only pair' : `${word(paths.pairs[paths.diameter]).toLowerCase()} pairs`}{' '}
          that far apart, through the busiest connecting airports. The route data includes cargo and charter routes.
        </p>
        <DataTable
          caption="Pairs of airports by the fewest flights between them"
          head={['Flights', 'Pairs', 'Share']}
          numeric={[0, 1, 2]}
          rows={paths.pairs.slice(1).map((pairs, k) => [n(k + 1), n(pairs), pct(paths.share[k + 1], 3)])}
        />
      </Section>

      <Section
        id="airlines"
        title={`${pct(al.hubShare[airlines.most])} of ${al.name[airlines.most]}’s routes start or end in ${place(al.hub[airlines.most])}. At ${al.name[airlines.least]}’s busiest airport, ${place(al.hub[airlines.least])}, it’s ${pct(al.hubShare[airlines.least])}`}
      >
        <p>
          Two ways to build an airline. Network carriers funnel almost everything through one hub; low-cost carriers spread across dozens of bases; the big US
          airlines sit in between, with several hubs each.
        </p>
        <figure>
          <Scatter
            points={airlinePoints}
            renderTip={(i) => (
              <>
                <div className="tip-title">{al.name[i]}</div>
                <div className="tip-row">
                  <strong>{pct(al.hubShare[i])}</strong> of routes at {ap.code[al.hub[i]]}, {place(al.hub[i])}
                </div>
                <div className="tip-row">
                  <strong>{n(al.destinations[i])}</strong> airports, {n(al.legs[i])} route legs
                </div>
              </>
            )}
            xDomain={[8, 600]}
            yDomain={[0, 100]}
            xTicks={[10, 30, 100, 300]}
            yTicks={[0, 25, 50, 75, 100]}
            xFormat={(v) => n(v)}
            yFormat={(v) => `${v}%`}
            xTitle="Airports served (log scale)"
            yTitle="Routes at the busiest airport"
            ariaLabel={`Scatter plot of ${n(al.code.length)} airlines, airports served against the share of routes at their busiest airport.`}
            legend={['Well-known airlines', 'Other airlines']}
          />
          <figcaption>Each dot is an airline with at least {n(al.minLegs)} recorded route legs.</figcaption>
        </figure>
        <p className="note">
          Share of each airline’s recorded route legs that start or end at its busiest airport. The headline compares airlines with at least{' '}
          {n(BIG_AIRLINE_LEGS)} legs, so small carriers with a single base don’t top the list.
        </p>
        <DataTable
          caption="Highlighted airlines, most concentrated first"
          head={['Airline', 'Airports', 'Busiest airport', 'Share']}
          numeric={[1, 3]}
          rows={[...airlines.labelled]
            .sort((a, b) => al.hubShare[b] - al.hubShare[a])
            .map((i) => [al.name[i], n(al.destinations[i]), `${ap.code[al.hub[i]]}, ${place(al.hub[i])}`, pct(al.hubShare[i])])}
        />
      </Section>

      <Section
        id="day"
        title={`At the simulated day’s peak, ${hhmm(minutes[peak])} UTC, ${n(day.total[peak])} aircraft are in the air${d.day.transatlantic ? ', as Europe’s afternoon meets North America’s morning' : ''}`}
      >
        <p className="caveat">
          <span className="badge">Simulated</span>
          This section and the next use FlightTracker’s simulated day: real routes, with timings and frequencies from a model rather than schedules. Read the shapes
          as illustrative, not measured.
        </p>
        <p>
          The quietest moment is {hhmm(minutes[trough])} UTC, with {n(day.total[trough])} aircraft aloft. Each region’s busiest hour follows the sun west: Asia
          peaks at {d.day.regionPeak('AS')}, Europe at {d.day.regionPeak('EU')} and North America at {d.day.regionPeak('NA')} UTC.
        </p>
        <figure>
          <LineChart
            x={minutes}
            series={[{ name: 'Aircraft in the air', values: day.total, color: C.series1 }]}
            yDomain={[0, maxAloft]}
            xTicks={[0, 180, 360, 540, 720, 900, 1080, 1260]}
            yTicks={Array.from({ length: maxAloft / 2000 + 1 }, (_, i) => i * 2000)}
            xFormat={(v) => hhmm(v)}
            yFormat={(v) => n(v)}
            tipTitle={(v) => `${hhmm(v)} UTC`}
            xTitle="Time of day (UTC)"
            yTitle="Aircraft in the air"
            ariaLabel="Line chart of aircraft in the air over the simulated day, in UTC."
            area
            marks={[
              { index: peak, label: `Peak ${hhmm(minutes[peak])}` },
              { index: trough, label: `Low ${hhmm(minutes[trough])}` },
            ]}
            height={300}
          />
        </figure>
        <figure>
          <Sparklines
            rows={d.day.ridges.map((r) => ({
              name: REGION_NAMES[r.id],
              values: r.counts,
              peakIndex: r.peak,
              peakLabel: `peak ${hhmm(minutes[r.peak])}`,
            }))}
            step={day.bucketMinutes}
            xTicks={[0, 360, 720, 1080, 1440]}
            xMax={1440}
            xFormat={(v) => hhmm(v)}
            tipTitle={(v) => `${hhmm(v)} UTC`}
            valueFormat={(v) => n(v)}
            ariaLabel="Aligned line charts of aircraft in the air by region of departure over the simulated day, each scaled from its own low to its own peak."
          />
          <figcaption>
            Aircraft in the air by region of departure, in order of when each region peaks. Each row runs from its own quietest moment to its busiest, so the rows
            compare timing, not size; hover for the counts.
          </figcaption>
        </figure>
        <DataTable
          caption="Aircraft in the air, on the hour (UTC)"
          head={['UTC', 'All', ...day.regions.map((r) => REGION_NAMES[r.id])]}
          numeric={day.regions.map((_, i) => i + 1).concat(day.regions.length + 1)}
          rows={minutes.flatMap((m, b) => (m % 60 === 0 ? [[hhmm(m), n(day.total[b]), ...day.regions.map((r) => n(r.counts[b]))]] : []))}
        />
      </Section>

      <Section
        id="range"
        title={`${word(Math.round(distances.shortShare * 10))} in ten flights cover less than ${n(distances.shortKm)} km. The longest regular routes pass ${n(Math.floor(longest[0].km / 1000) * 1000)} km`}
      >
        <p>
          The median flight in the simulated day is {n(distances.medianKm)} km, and {pct(distances.longShare)} are long-haul, over {n(distances.longKm)} km. At the far
          end are a handful of routes recorded under at least two callsigns, usually an outbound and a return flight.
        </p>
        <figure>
          <Columns
            columns={distances.counts.map((c, k) => ({
              label: n((k * distances.binKm) / 1000),
              value: c,
              tip: (
                <>
                  <div className="tip-title">
                    {n(k * distances.binKm)}–{n((k + 1) * distances.binKm)} km
                  </div>
                  <div className="tip-row">
                    <strong>{n(c)}</strong> flights, {c / day.legs >= 0.001 ? pct(c / day.legs, 1) : '<0.1%'}
                  </div>
                </>
              ),
            }))}
            labelAt="edge"
            yMax={maxBin}
            yTicks={Array.from({ length: maxBin / 5000 + 1 }, (_, i) => i * 5000)}
            yFormat={(v) => n(v)}
            xLabelEvery={4}
            xTitle="Distance (thousand km)"
            yTitle="Flights in the simulated day"
            ariaLabel="Histogram of flight distances in the simulated day, in 500 km bins."
            marker={{ at: distances.medianKm / distances.binKm, label: `Median ${n(distances.medianKm)} km` }}
          />
        </figure>
        <DataTable
          caption="Flights in the simulated day by distance"
          head={['Distance', 'Flights', 'Share']}
          numeric={[1, 2]}
          rows={distances.counts.map((c, k) => [`${n(k * distances.binKm)}–${n((k + 1) * distances.binKm)} km`, n(c), pct(c / day.legs, 1)])}
        />
        <h3>The longest routes</h3>
        <ol className="longest">
          {longest.map((r) => (
            <li key={`${r.from}${r.to}`}>
              <span className="route">
                {r.from}–{r.to}
              </span>
              <span className="cities">
                {r.fromCity} to {r.toCity}
              </span>
              <span className="km">{n(r.km)} km</span>
              <span className="callsigns">{r.callsigns.join(', ')}</span>
            </li>
          ))}
        </ol>
        {unconfirmedLongest.example && (
          <p className="note">
            Set aside: {word(unconfirmedLongest.count).toLowerCase()} longer pairs recorded under a single callsign, such as {unconfirmedLongest.example.fromCity} to{' '}
            {unconfirmedLongest.example.toCity} ({unconfirmedLongest.example.callsigns[0]}, {n(unconfirmedLongest.example.km)} km), {n(unconfirmedLongest.example.km - longest[0].km)}{' '}
            km longer than any route above. Single-callsign pairs include charters, delivery flights and multi-stop routes recorded without their stops. Distances are
            great-circle, between large airports only.
          </p>
        )}
      </Section>

      <Section id="data" title="How the data behind this page was built">
        <p>
          Everything here is computed from public data by two scripts in the repository, one after the other, so every number can be traced back to its source and
          rebuilt.
        </p>
        <ol className="pipeline">
          <li>
            <strong>Acquire</strong>
            <span>
              Virtual Radar Server standing data at commit {pipeline.standingDataCommit.slice(0, 7)}, OurAirports (SHA-256 {pipeline.ourAirportsSha256.slice(0, 8)}) and
              Natural Earth.
            </span>
          </li>
          <li>
            <strong>Validate</strong>
            <span>
              {n(pipeline.routeRows)} route rows, {n(pipeline.malformedRoutes)} malformed. {n(pipeline.airportRows)} airport rows, {n(pipeline.airportsDropped)} invalid,
              and {n(pipeline.airportsAdded)} missing airports added from OurAirports. {n(pipeline.implausibleRoutes)} routes kept out of the simulation because none of
              the operator’s aircraft has the range.
            </span>
          </li>
          <li>
            <strong>Publish</strong>
            <span>
              {n(pipeline.publishedAirports)} airports, routes for {n(network.operators)} operators and a simulated day of {n(pipeline.simulatedFlights)} flights, with a
              lineage report.
            </span>
          </li>
          <li>
            <strong>Analyse</strong>
            <span>This page: graph metrics, community detection and the simulated day, computed from the published files in about ten seconds.</span>
          </li>
        </ol>
        <h3>Known limits</h3>
        <ul className="limits">
          <li>
            Routes are recorded wherever Virtual Radar Server users run receivers, so coverage is uneven and Europe is over-represented: Ryanair has{' '}
            {n(legsOf('RYR'))} recorded route legs, Delta {n(legsOf('DAL'))}.
          </li>
          <li>Each callsign route counts once, however often it flies, and the data mixes passenger, cargo and charter flights.</li>
          <li>The simulated day is a model. Its routes are real, but its timings and frequencies aren’t taken from schedules.</li>
        </ul>
        <p>
          The methods, with their code, are in <a href="https://github.com/EviIius/FlightTracker/blob/main/docs/insights.md">docs/insights.md</a>.
        </p>
      </Section>

      <footer className="credits">
        <p>
          Built by Jake Brulato. <a href="https://github.com/EviIius/FlightTracker">Source code</a> under the MIT license. Routes:{' '}
          <a href="https://github.com/vradarserver/standing-data">Virtual Radar Server standing data</a>. Airports: <a href="https://ourairports.com/data/">OurAirports</a>.
          Basemap: <a href="https://www.naturalearthdata.com">Natural Earth</a>. Data built <span className="nowrap">{new Date(data.dataGeneratedAt).toISOString().slice(0, 10)}</span>.
        </p>
      </footer>
    </article>
  );
}
