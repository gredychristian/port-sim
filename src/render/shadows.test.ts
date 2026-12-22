// Shadow helpers: when shadows are on, how big the shadowed square is, and
// that it moves in whole texels. Runs without WebGL.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  markShadows,
  shadowHalfSizeM,
  shadowsAllowed,
  shadowsWanted,
  SHADOW_OFF_ABOVE_M,
  SHADOW_ON_BELOW_M,
  snapToTexels,
} from './shadows';

describe('sun shadows', () => {
  it('can be turned off from the address with ?shadows=0', () => {
    expect(shadowsAllowed('')).toBe(true);
    expect(shadowsAllowed('?perf=1&shadows=1')).toBe(true);
    expect(shadowsAllowed('?perf=1&shadows=0')).toBe(false);
  });

  it('are on up close, off far out and in the design view, with a gap between', () => {
    expect(shadowsWanted(false, 300, false)).toBe(true);
    expect(shadowsWanted(true, 300, true)).toBe(false);
    expect(shadowsWanted(true, SHADOW_OFF_ABOVE_M + 1, false)).toBe(false);
    const between = (SHADOW_ON_BELOW_M + SHADOW_OFF_ABOVE_M) / 2;
    expect(shadowsWanted(true, between, false)).toBe(true); // stays on
    expect(shadowsWanted(false, between, false)).toBe(false); // stays off
  });

  it('cover a square that grows with the camera distance, in steps, within limits', () => {
    expect(shadowHalfSizeM(20)).toBe(60);
    expect(shadowHalfSizeM(500)).toBeGreaterThan(shadowHalfSizeM(200));
    expect(shadowHalfSizeM(5000)).toBe(480);
    expect(shadowHalfSizeM(501) % 20).toBe(0);
  });

  it('move the square in whole texels as the sun sees it', () => {
    const dir = new THREE.Vector3(0.4, 1, -0.3).normalize();
    const look = new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
    const inv = look.clone().transpose();
    const p = new THREE.Vector3(1000.13, 2, -3000.41);
    const s = snapToTexels(p, dir, 0.5);
    const q = s.clone().applyMatrix4(inv); // across the sun's view: x, y
    expect(Math.abs(q.x / 0.5 - Math.round(q.x / 0.5))).toBeLessThan(1e-6);
    expect(Math.abs(q.y / 0.5 - Math.round(q.y / 0.5))).toBeLessThan(1e-6);
    expect(s.distanceTo(p)).toBeLessThan(0.5); // at most half a texel each way
  });

  it('marks every mesh under a group', () => {
    const g = new THREE.Group();
    const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial());
    g.add(new THREE.Group().add(m));
    markShadows(g, true, true);
    expect(m.castShadow && m.receiveShadow).toBe(true);
  });
});
