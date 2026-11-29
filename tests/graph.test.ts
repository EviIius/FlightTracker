import { describe, expect, it } from 'vitest';
import {
  betweenness,
  buildGraph,
  componentSizes,
  degreeOf,
  largestComponent,
  louvain,
  modularity,
  pathLengths,
  robustness,
} from '../scripts/lib/graph.ts';

const path4 = () => buildGraph(4, [[0, 1], [1, 2], [2, 3]]);
const star = () => buildGraph(5, [[0, 1], [0, 2], [0, 3], [0, 4]]);

describe('route-network graph', () => {
  it('merges parallel edges, sums their weights and drops self-loops', () => {
    const g = buildGraph(3, [[0, 1, 2], [1, 0, 3], [2, 2, 5], [1, 2]]);
    expect(degreeOf(g, 0)).toBe(1);
    expect(degreeOf(g, 1)).toBe(2);
    expect(degreeOf(g, 2)).toBe(1);
    const e = g.offsets[0];
    expect([g.targets[e], g.weights[e]]).toEqual([1, 5]);
  });

  it('measures shortest connections between every pair', () => {
    const stats = pathLengths(path4(), [0, 1, 2, 3]);
    expect(stats.histogram).toEqual([0, 6, 4, 2]);
    expect(stats.pairs).toBe(12);
    expect(stats.mean).toBeCloseTo(20 / 12, 10);
    expect(stats.diameter).toBe(3);
    expect(stats.farthest).toEqual([0, 3]);
  });

  it('computes betweenness like Brandes', () => {
    expect([...betweenness(path4())]).toEqual([0, 2, 2, 0]);
    expect([...betweenness(star())]).toEqual([6, 0, 0, 0, 0]);
    // A 4-cycle: each node sits on half of the two shortest paths between its neighbours.
    expect([...betweenness(buildGraph(4, [[0, 1], [1, 2], [2, 3], [3, 0]]))]).toEqual([0.5, 0.5, 0.5, 0.5]);
  });

  it('finds components, with and without removed nodes', () => {
    const g = buildGraph(6, [[0, 1], [1, 2], [3, 4]]);
    expect(componentSizes(g)).toEqual([3, 2]);
    expect(largestComponent(g)).toEqual([0, 1, 2]);
    const removed = new Uint8Array(6);
    removed[1] = 1;
    expect(componentSizes(g, removed)).toEqual([2, 1, 1]);
  });

  it('shows a star falling apart when its hub goes, but not its leaves', () => {
    const g = star();
    expect(robustness(g, [0], [0, 1], 5)).toEqual([1, 0.2]);
    expect(robustness(g, [1, 2], [1, 2], 5)).toEqual([0.8, 0.6]);
  });

  it('separates two cliques joined by a single route', () => {
    const edges: [number, number][] = [];
    for (const base of [0, 5]) for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) edges.push([base + i, base + j]);
    edges.push([4, 5]);
    const g = buildGraph(10, edges);
    const communities = louvain(g);
    expect(new Set(communities.slice(0, 5)).size).toBe(1);
    expect(new Set(communities.slice(5)).size).toBe(1);
    expect(communities[0]).not.toBe(communities[9]);
    expect(modularity(g, communities)).toBeGreaterThan(0.4);
    // Deterministic: same input, same answer.
    expect([...louvain(g)]).toEqual([...communities]);
  });
});
