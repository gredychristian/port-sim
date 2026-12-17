import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createWeatherEffect } from './weather';

const SKY = 0xdce8f0;

function setup() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  const fog = new THREE.Fog(SKY, 1800, 1801);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  const ambient = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
  const fx = createWeatherEffect({ scene, fog, skyColor: SKY, sun, ambient });
  const camera = new THREE.PerspectiveCamera();
  const rain = scene.children.find((o) => o instanceof THREE.LineSegments)!;
  const light = () => (scene.background as THREE.Color).getHSL({ h: 0, s: 0, l: 0 }).l;
  return { scene, fog, sun, fx, camera, rain, light };
}

describe('weather in the 3D view', () => {
  it('darkens the sky and the fog and lets rain fall in a storm, easing in', () => {
    const { scene, fog, sun, fx, camera, rain, light } = setup();
    const clear = light();
    fx.update(0.1, camera);
    expect(rain.visible).toBe(false);

    fx.setWeather('storm', 28);
    fx.update(0.1, camera);
    const early = light();
    expect(early).toBeLessThan(clear);
    for (let i = 0; i < 100; i++) fx.update(0.1, camera);
    expect(light()).toBeLessThan(early);
    expect(fog.color.getHex()).toBe((scene.background as THREE.Color).getHex());
    expect(sun.intensity).toBeLessThan(2);
    expect(rain.visible).toBe(true);
  });

  it('clears again, and stays plain in the design view', () => {
    const { fx, camera, rain, light } = setup();
    const clear = light();
    fx.setWeather('rain', 8);
    for (let i = 0; i < 100; i++) fx.update(0.1, camera);
    expect(rain.visible).toBe(true);
    fx.setEnabled(false);
    expect(rain.visible).toBe(false);
    expect(light()).toBeCloseTo(clear, 6);
    fx.update(0.1, camera); // no change while off
    expect(light()).toBeCloseTo(clear, 6);
    fx.setEnabled(true);
    fx.setWeather('calm', 3);
    for (let i = 0; i < 200; i++) fx.update(0.1, camera);
    expect(rain.visible).toBe(false);
    expect(light()).toBeCloseTo(clear, 2);
  });
});
