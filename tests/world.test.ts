import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CATALOG } from '../src/core/catalog';
import type { Building, BuildingKind } from '../src/core/types';
import { model } from '../src/world/models';
import { bricksFor } from '../src/world/shellVault';

const kinds = Object.keys(CATALOG) as BuildingKind[];
const levels: Building['level'][] = [1, 2, 3];
const vertices = (g: THREE.BufferGeometry): number => g.getAttribute('position').count;

describe('building models', () => {
  it.each(kinds)('%s has a distinct, finite model at every level', (kind) => {
    const shapes = levels.map((l) => {
      const g = model(kind, l).solid;
      const p = g.getAttribute('position').array;
      expect(Array.prototype.every.call(p, Number.isFinite)).toBe(true);
      g.computeBoundingBox();
      const b = g.boundingBox!;
      return `${vertices(g)}|${b.min.toArray()}|${b.max.toArray()}`;
    });
    expect(new Set(shapes).size).toBe(3);
  });

  it.each(kinds)('%s stays near its footprint', (kind) => {
    const { w, d } = CATALOG[kind];
    for (const l of levels) {
      const g = model(kind, l).solid;
      g.computeBoundingBox();
      const b = g.boundingBox!;
      expect(Math.max(-b.min.x, b.max.x)).toBeLessThanOrEqual(w / 2 + 0.6);
      expect(Math.max(-b.min.z, b.max.z)).toBeLessThanOrEqual(d / 2 + 0.6);
    }
  });
});

describe('vault cash', () => {
  it('grows with the vault, is empty at zero and is capped', () => {
    expect(bricksFor(0)).toBe(0);
    expect(bricksFor(1)).toBe(1);
    expect(bricksFor(5e6)).toBeGreaterThan(bricksFor(1e6));
    expect(bricksFor(1e12)).toBe(bricksFor(75e6));
  });
});
