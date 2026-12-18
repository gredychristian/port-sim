// Weather in the 3D view (Task 24): a light touch only. The sky (and the
// edge fog, which fades the map into it) turns grayer and the sun dimmer
// in rain and storms, and simple rain streaks fall in front of the camera.
// The look eases over a few real seconds instead of jumping.
//
// The rain is a box of short line streaks that moves with the camera (it
// sits in front of it), falls in world "down", and is slanted by the wind.
// It is a picture only: the sim decides the weather (sim/systems/weather.ts).
// Off in the 2D design view, which stays plain.
import * as THREE from 'three';
import type { WeatherState } from '../shared/types';
import { RAIN, STORM_SKY as STORM_SKY_COLOR } from './palette';

/** How dark the sky gets (0..1) and how much rain falls (0..1) per kind of weather. */
export const WEATHER_LOOK: Record<WeatherState, { dark: number; rain: number }> = {
  calm: { dark: 0, rain: 0 },
  rain: { dark: 0.3, rain: 0.45 },
  windy: { dark: 0.15, rain: 0 },
  storm: { dark: 0.6, rain: 1 },
};

const STORM_SKY = new THREE.Color(STORM_SKY_COLOR);
const DROPS = 3000;
const BOX_M = 120; // size of the rain box in front of the camera
const FALL_MS = 14; // fall speed of a streak, m per real second (a picture, not the game clock)
const STREAK_M = 1.6;
const EASE_S = 3; // real seconds to get most of the way to a new look

export interface WeatherEffect {
  setWeather(state: WeatherState, windMs: number): void;
  /** false in the 2D design view: plain sky, no rain. */
  setEnabled(on: boolean): void;
  update(dtSec: number, camera: THREE.Camera): void;
  dispose(): void;
}

export interface WeatherScene {
  scene: THREE.Scene;
  fog: THREE.Fog;
  skyColor: number;
  sun: THREE.DirectionalLight;
  ambient: THREE.HemisphereLight;
}

export function createWeatherEffect(s: WeatherScene): WeatherEffect {
  const baseSky = new THREE.Color(s.skyColor);
  const sky = new THREE.Color();
  const sunBase = s.sun.intensity;
  const ambientBase = s.ambient.intensity;

  // Each streak: a top point and a bottom point. Drops keep their place in
  // the box (x, y, z from -BOX_M / 2 to BOX_M / 2); y falls and wraps.
  const drops = new Float32Array(DROPS * 3);
  for (let i = 0; i < drops.length; i++) drops[i] = (Math.random() - 0.5) * BOX_M;
  const positions = new Float32Array(DROPS * 6);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.LineBasicMaterial({
    color: RAIN,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const rain = new THREE.LineSegments(geometry, material);
  rain.frustumCulled = false; // it moves with the camera: always in view
  rain.visible = false;
  s.scene.add(rain);

  let target = WEATHER_LOOK.calm;
  let windMs = 0;
  let enabled = true;
  const now = { dark: 0, rain: 0 };
  const forward = new THREE.Vector3();

  const apply = () => {
    sky.copy(baseSky).lerp(STORM_SKY, now.dark);
    if (s.scene.background instanceof THREE.Color) s.scene.background.copy(sky);
    s.fog.color.copy(sky);
    s.sun.intensity = sunBase * (1 - 0.6 * now.dark);
    s.ambient.intensity = ambientBase * (1 - 0.3 * now.dark);
  };

  return {
    setWeather(state, wind) {
      target = WEATHER_LOOK[state];
      windMs = wind;
    },
    setEnabled(on) {
      enabled = on;
      if (!on) {
        now.dark = 0;
        now.rain = 0;
        rain.visible = false;
        apply();
      }
    },
    update(dt, camera) {
      if (!enabled) return;
      const k = 1 - Math.exp(-dt / EASE_S);
      now.dark += (target.dark - now.dark) * k;
      now.rain += (target.rain - now.rain) * k;
      apply();
      rain.visible = now.rain > 0.02;
      if (!rain.visible) return;

      material.opacity = 0.6 * now.rain;
      const count = Math.round(DROPS * now.rain);
      geometry.setDrawRange(0, count * 2);
      const slant = Math.min(1, windMs / 30) * STREAK_M; // blown east by the wind
      const half = BOX_M / 2;
      for (let i = 0; i < count; i++) {
        const o = i * 3;
        let y = drops[o + 1]! - FALL_MS * dt;
        if (y < -half) y += BOX_M;
        drops[o + 1] = y;
        const x = drops[o]!;
        const z = drops[o + 2]!;
        const p = i * 6;
        positions[p] = x;
        positions[p + 1] = y;
        positions[p + 2] = z;
        positions[p + 3] = x + slant;
        positions[p + 4] = y - STREAK_M;
        positions[p + 5] = z;
      }
      geometry.attributes.position!.needsUpdate = true;
      // The box sits in front of the camera, so the rain is seen close up at any zoom.
      camera.getWorldDirection(forward);
      rain.position.copy(camera.position).addScaledVector(forward, half);
    },
    dispose() {
      s.scene.remove(rain);
      geometry.dispose();
      material.dispose();
    },
  };
}
