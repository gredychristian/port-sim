import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MAP_SIZE_M } from '../shared/geometry';
import { createEdgeFog, EDGE_FOG_WIDTH_M, setEdgeFogOn } from './edgeFog';

describe('edge fog', () => {
  it('replaces the fog shader pieces with the map edge distance', () => {
    const fog = createEdgeFog(0xdce8f0);
    expect(THREE.ShaderChunk.fog_vertex).toContain('vFogWorld');
    expect(THREE.ShaderChunk.fog_fragment).toContain('edgeDist');
    // The map bounds are written in as GLSL floats.
    expect(THREE.ShaderChunk.fog_fragment).toContain(`${MAP_SIZE_M}.0`);
    expect(THREE.ShaderChunk.fog_fragment).toContain(`-${MAP_SIZE_M}.0`);
    expect(fog.near).toBe(EDGE_FOG_WIDTH_M);
  });

  it('is off in the design view and back on in the 3D view', () => {
    const fog = createEdgeFog(0xdce8f0);
    setEdgeFogOn(fog, false);
    expect(fog.near).toBe(0);
    setEdgeFogOn(fog, true);
    expect(fog.near).toBe(EDGE_FOG_WIDTH_M);
  });
});
