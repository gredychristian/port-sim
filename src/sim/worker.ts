// Web Worker entry point.
//
// A Web Worker is a second JavaScript thread. It runs the whole simulation,
// so heavy game math never makes the screen stutter. It has no DOM, no
// window, and cannot draw. It only talks to the main thread by messages.
//
// Comlink.expose() listens for those messages and turns them into calls on
// the api object. The main thread (bridge/simClient.ts) uses Comlink.wrap()
// to get an object with the same methods, so `await sim.command(...)` there
// runs `api.command(...)` here.
import * as Comlink from 'comlink';
import { createSimApi } from './api';

Comlink.expose(createSimApi());
