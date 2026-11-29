/**
 * Graph algorithms for the route-network analysis in scripts/build-insights.ts. No
 * dependencies: an undirected, weighted graph in compressed sparse row (CSR) form, which
 * keeps the all-pairs work (BFS from every airport, Brandes betweenness) to typed arrays.
 */

export interface Graph {
  /** Number of nodes. */
  n: number;
  /** Neighbours of node i are targets[offsets[i]] .. targets[offsets[i + 1] - 1]. */
  offsets: Int32Array;
  targets: Int32Array;
  /** Weight of each directed half-edge; every undirected edge appears twice. */
  weights: Float64Array;
}

/** Builds an undirected graph. Parallel edges are merged (weights summed); self-loops are dropped. */
export function buildGraph(n: number, edges: Iterable<readonly [a: number, b: number, weight?: number]>): Graph {
  const pairs = new Map<number, number>();
  for (const [a, b, w = 1] of edges) {
    if (a === b) continue;
    const key = a < b ? a * n + b : b * n + a;
    pairs.set(key, (pairs.get(key) ?? 0) + w);
  }
  const degree = new Int32Array(n);
  for (const key of pairs.keys()) {
    degree[Math.floor(key / n)]++;
    degree[key % n]++;
  }
  const offsets = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) offsets[i + 1] = offsets[i] + degree[i];
  const targets = new Int32Array(offsets[n]);
  const weights = new Float64Array(offsets[n]);
  const cursor = offsets.slice(0, n);
  for (const [key, w] of pairs) {
    const a = Math.floor(key / n);
    const b = key % n;
    targets[cursor[a]] = b;
    weights[cursor[a]++] = w;
    targets[cursor[b]] = a;
    weights[cursor[b]++] = w;
  }
  return { n, offsets, targets, weights };
}

export const degreeOf = (g: Graph, i: number) => g.offsets[i + 1] - g.offsets[i];

/** Sizes of the connected components, largest first, ignoring nodes in `removed`. */
export function componentSizes(g: Graph, removed?: Uint8Array): number[] {
  const parent = Int32Array.from({ length: g.n }, (_, i) => i);
  const find = (x: number) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let u = 0; u < g.n; u++) {
    if (removed?.[u]) continue;
    for (let e = g.offsets[u]; e < g.offsets[u + 1]; e++) {
      const v = g.targets[e];
      if (v < u || removed?.[v]) continue;
      const ru = find(u);
      const rv = find(v);
      if (ru !== rv) parent[ru] = rv;
    }
  }
  const sizes = new Map<number, number>();
  for (let u = 0; u < g.n; u++) {
    if (removed?.[u] || degreeOf(g, u) === 0) continue;
    const r = find(u);
    sizes.set(r, (sizes.get(r) ?? 0) + 1);
  }
  return [...sizes.values()].sort((a, b) => b - a);
}

/** Nodes of the largest connected component, in index order. */
export function largestComponent(g: Graph): number[] {
  const label = new Int32Array(g.n).fill(-1);
  const queue = new Int32Array(g.n);
  let best: number[] = [];
  for (let s = 0; s < g.n; s++) {
    if (label[s] >= 0 || degreeOf(g, s) === 0) continue;
    const members: number[] = [];
    let head = 0;
    let tail = 0;
    queue[tail++] = s;
    label[s] = s;
    while (head < tail) {
      const u = queue[head++];
      members.push(u);
      for (let e = g.offsets[u]; e < g.offsets[u + 1]; e++) {
        const v = g.targets[e];
        if (label[v] < 0) {
          label[v] = s;
          queue[tail++] = v;
        }
      }
    }
    if (members.length > best.length) best = members;
  }
  return best.sort((a, b) => a - b);
}

export interface PathLengthStats {
  /** histogram[d] = ordered airport pairs whose shortest connection takes d flights. */
  histogram: number[];
  pairs: number;
  mean: number;
  diameter: number;
  /** One pair at the diameter. */
  farthest: [number, number];
}

/** Shortest-path lengths (in flights) between every ordered pair of `nodes` (one component). */
export function pathLengths(g: Graph, nodes: readonly number[]): PathLengthStats {
  const dist = new Int32Array(g.n);
  const queue = new Int32Array(g.n);
  const histogram: number[] = [];
  let pairs = 0;
  let total = 0;
  let farthest: [number, number] = [nodes[0], nodes[0]];
  let diameter = 0;
  for (const s of nodes) {
    dist.fill(-1);
    dist[s] = 0;
    let head = 0;
    let tail = 0;
    queue[tail++] = s;
    while (head < tail) {
      const u = queue[head++];
      const d = dist[u];
      if (u !== s) {
        histogram[d] = (histogram[d] ?? 0) + 1;
        pairs++;
        total += d;
        if (d > diameter) {
          diameter = d;
          farthest = [s, u];
        }
      }
      for (let e = g.offsets[u]; e < g.offsets[u + 1]; e++) {
        const v = g.targets[e];
        if (dist[v] < 0) {
          dist[v] = d + 1;
          queue[tail++] = v;
        }
      }
    }
  }
  for (let d = 0; d < histogram.length; d++) histogram[d] ??= 0;
  return { histogram, pairs, mean: pairs ? total / pairs : 0, diameter, farthest };
}

/**
 * Betweenness centrality (Brandes 2001), unweighted: for each node, the number of
 * shortest paths between other nodes that pass through it, each pair's paths counted
 * as fractions. Undirected, so each unordered pair counts once.
 */
export function betweenness(g: Graph): Float64Array {
  const { n, offsets, targets } = g;
  const centrality = new Float64Array(n);
  const sigma = new Float64Array(n);
  const delta = new Float64Array(n);
  const dist = new Int32Array(n);
  const queue = new Int32Array(n);
  const stack = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (offsets[s + 1] === offsets[s]) continue;
    sigma.fill(0);
    delta.fill(0);
    dist.fill(-1);
    sigma[s] = 1;
    dist[s] = 0;
    let head = 0;
    let tail = 0;
    let top = 0;
    queue[tail++] = s;
    while (head < tail) {
      const v = queue[head++];
      stack[top++] = v;
      for (let e = offsets[v]; e < offsets[v + 1]; e++) {
        const w = targets[e];
        if (dist[w] < 0) {
          dist[w] = dist[v] + 1;
          queue[tail++] = w;
        }
        if (dist[w] === dist[v] + 1) sigma[w] += sigma[v];
      }
    }
    while (top > 0) {
      const w = stack[--top];
      for (let e = offsets[w]; e < offsets[w + 1]; e++) {
        const v = targets[e];
        if (dist[v] === dist[w] - 1) delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w]);
      }
      if (w !== s) centrality[w] += delta[w];
    }
  }
  for (let i = 0; i < n; i++) centrality[i] /= 2;
  return centrality;
}

/**
 * Share of `base` nodes still in the largest connected component after removing the first
 * k nodes of `order`, for each k in `steps`. The classic robustness experiment: targeted
 * removal of hubs against random failures.
 */
export function robustness(g: Graph, order: readonly number[], steps: readonly number[], base: number): number[] {
  const removed = new Uint8Array(g.n);
  let done = 0;
  return steps.map((k) => {
    while (done < k && done < order.length) removed[order[done++]] = 1;
    return (componentSizes(g, removed)[0] ?? 0) / base;
  });
}

/**
 * Louvain community detection (Blondel et al. 2008), weighted and deterministic: nodes are
 * visited in index order and ties keep the first community found. Returns a community id
 * per node (ids ordered by first appearance).
 */
export function louvain(g: Graph, resolution = 1, maxLevels = 12): Int32Array {
  let n = g.n;
  let offsets = g.offsets;
  let targets = g.targets;
  let weights = g.weights;
  let self = new Float64Array(n);
  const membership = Int32Array.from({ length: g.n }, (_, i) => i);

  for (let level = 0; level < maxLevels; level++) {
    const strength = new Float64Array(n);
    let twoM = 0;
    for (let i = 0; i < n; i++) {
      let s = 2 * self[i];
      for (let e = offsets[i]; e < offsets[i + 1]; e++) s += weights[e];
      strength[i] = s;
      twoM += s;
    }
    if (twoM === 0) break;

    const community = Int32Array.from({ length: n }, (_, i) => i);
    const total = Float64Array.from(strength);
    const linkTo = new Float64Array(n);
    const touched: number[] = [];
    let improved = false;
    for (let pass = 0; pass < 100; pass++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        const home = community[i];
        touched.length = 0;
        for (let e = offsets[i]; e < offsets[i + 1]; e++) {
          const c = community[targets[e]];
          if (linkTo[c] === 0) touched.push(c);
          linkTo[c] += weights[e];
        }
        total[home] -= strength[i];
        const ki = strength[i] * resolution;
        let best = home;
        let bestGain = linkTo[home] - (total[home] * ki) / twoM;
        for (const c of touched) {
          const gain = linkTo[c] - (total[c] * ki) / twoM;
          if (gain > bestGain + 1e-12) {
            bestGain = gain;
            best = c;
          }
        }
        total[best] += strength[i];
        if (best !== home) {
          community[i] = best;
          moved = true;
          improved = true;
        }
        for (const c of touched) linkTo[c] = 0;
        linkTo[home] = 0;
      }
      if (!moved) break;
    }
    if (!improved) break;

    // Renumber, carry the original nodes along, and collapse each community into a node.
    const remap = new Int32Array(n).fill(-1);
    let count = 0;
    for (let i = 0; i < n; i++) if (remap[community[i]] < 0) remap[community[i]] = count++;
    for (let v = 0; v < membership.length; v++) membership[v] = remap[community[membership[v]]];

    const between = new Map<number, number>();
    const nextSelf = new Float64Array(count);
    for (let i = 0; i < n; i++) {
      const ci = remap[community[i]];
      nextSelf[ci] += self[i];
      for (let e = offsets[i]; e < offsets[i + 1]; e++) {
        const j = targets[e];
        const cj = remap[community[j]];
        if (ci === cj) {
          if (i < j) nextSelf[ci] += weights[e];
        } else if (ci < cj) {
          const key = ci * count + cj;
          between.set(key, (between.get(key) ?? 0) + weights[e]);
        }
      }
    }
    const collapsed = buildGraph(
      count,
      [...between].map(([key, w]) => [Math.floor(key / count), key % count, w] as const),
    );
    n = count;
    offsets = collapsed.offsets;
    targets = collapsed.targets;
    weights = collapsed.weights;
    self = nextSelf;
  }
  return membership;
}

/** Newman–Girvan modularity of a partition: how much denser communities are than chance. */
export function modularity(g: Graph, community: Int32Array): number {
  let twoM = 0;
  const inside = new Map<number, number>();
  const total = new Map<number, number>();
  for (let i = 0; i < g.n; i++) {
    for (let e = g.offsets[i]; e < g.offsets[i + 1]; e++) {
      const w = g.weights[e];
      twoM += w;
      total.set(community[i], (total.get(community[i]) ?? 0) + w);
      if (community[i] === community[g.targets[e]]) inside.set(community[i], (inside.get(community[i]) ?? 0) + w);
    }
  }
  let q = 0;
  for (const [c, t] of total) q += (inside.get(c) ?? 0) / twoM - (t / twoM) ** 2;
  return q;
}
