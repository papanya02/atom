import { Builder, type Mesh } from './mesh';

let cached: Mesh | null = null;

/** Soft grey volumetric-looking puffs, rendered translucently above overheated parts. */
export function smokeModel(): Mesh {
  if (cached) return cached;
  const b = new Builder();
  const mat = { color: '#89919d', rough: 1, emit: 0.015 };
  b.lathe([-1.0, 0, 0], [[0, 0], [1.0, 0.35], [1.35, 1.25], [0.85, 2.45], [0, 3.2]], mat, 14);
  b.lathe([0.75, 1.4, 0.15], [[0, 0], [0.8, 0.3], [1.1, 1.15], [0.65, 2.1], [0, 2.8]], mat, 14);
  b.lathe([-0.25, 2.8, -0.3], [[0, 0], [0.65, 0.3], [0.9, 1.0], [0.5, 1.7], [0, 2.2]], mat, 14);
  cached = b.build();
  return cached;
}
