// Edge fog: the map fades into the sky color near its edges, so the end of
// the 15 x 15 km map is not a hard line (the area outside the map shows only
// the sky color, scene.background).
//
// Three.js fog normally thickens with the distance from the camera. Here
// the fog shader pieces (ShaderChunk fog_*) are replaced once, before any
// material is compiled, so that every material with fog (all the built-in
// ones: land, sea, roads, ships, equipment, containers, sprites) thickens
// with the distance to the nearest map edge instead:
// - fog factor 0 deeper than `width` meters inside the map,
// - rising smoothly to 1 at the edge, and 1 outside the map.
// The fade of the two axes is multiplied, so the corners come out round
// instead of showing the square shape of the map.
// The width is scene.fog.near (a THREE.Fog); 0 turns the fog off (the 2D
// design view keeps the map sharp up to its edge). fog.far is not used.
import * as THREE from 'three';
import { MAP_BOUNDS } from '../shared/geometry';

/** Width of the fog band along each map edge, in meters. */
export const EDGE_FOG_WIDTH_M = 1800;

const glslFloat = (n: number) => n.toFixed(1);

/** The fog shader pieces, with the map bounds written in as constants. */
export const EDGE_FOG_CHUNKS = {
  fog_pars_vertex: /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec2 vFogWorld;
#endif
`,
  fog_vertex: /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  // World x, z of the vertex. The view matrix only turns and moves, so
  // its inverse turn is its transpose.
  vFogWorld = ( transpose( mat3( viewMatrix ) ) * ( mvPosition.xyz - viewMatrix[ 3 ].xyz ) ).xz;
#endif
`,
  fog_pars_fragment: /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec2 vFogWorld;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif
`,
  fog_fragment: /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    // Distance to the nearest east or west edge (x) and north or south
    // edge (y = world z), negative outside the map.
    vec2 edgeDist = min(
      vFogWorld - vec2( ${glslFloat(MAP_BOUNDS.minX)}, ${glslFloat(MAP_BOUNDS.minZ)} ),
      vec2( ${glslFloat(MAP_BOUNDS.maxX)}, ${glslFloat(MAP_BOUNDS.maxZ)} ) - vFogWorld
    );
    vec2 clear = smoothstep( vec2( 0.0 ), vec2( fogNear ), edgeDist );
    float fogFactor = fogNear > 0.0 ? 1.0 - clear.x * clear.y : 0.0;
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`,
} as const;

let installed = false;

/** Replaces the fog shader pieces. Call before the first render; later calls do nothing. */
export function installEdgeFog(): void {
  if (installed) return;
  installed = true;
  Object.assign(THREE.ShaderChunk, EDGE_FOG_CHUNKS);
}

/** The edge fog for a scene: the sky color, EDGE_FOG_WIDTH_M wide. */
export function createEdgeFog(color: THREE.ColorRepresentation): THREE.Fog {
  installEdgeFog();
  return new THREE.Fog(color, EDGE_FOG_WIDTH_M, EDGE_FOG_WIDTH_M);
}

/** Turns the edge fog on (3D view) or off (2D design view). */
export function setEdgeFogOn(fog: THREE.Fog, on: boolean): void {
  fog.near = on ? EDGE_FOG_WIDTH_M : 0;
}
