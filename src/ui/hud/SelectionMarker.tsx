// The mark over the selected object (GDD 7.3.11, bridge/selectionMark.ts):
// a pin over the selected unit, ship, or structure, a dashed line from the
// open inspector (.card.inspector) to it, and an arrow at the screen edge
// when it is off screen. Blue (--select-mark), a pin: not the tutorial's
// orange ring (TutorialPointer.tsx). render/ writes where the object is
// on screen every frame it moves; this moves the elements in the DOM
// directly, not through React state. Never in the way of a click
// (pointer-events: none); hidden while a full screen is open.
import { useEffect, useRef } from 'react';
import {
  getSelectionScreen,
  onSelectionScreen,
  type SelectionScreenPoint,
} from '../../bridge/selectionMark';
import { edgeSpot, nearestOnRect } from '../screenMarks';
import { useGameStore } from '../store';

const EDGE_PX = 28; // the arrow for an object off screen stands this far in from the edge

export function SelectionMarker() {
  const selected = useGameStore((s) => s.selectedId !== null);
  const screen = useGameStore((s) => s.screen);
  const pinRef = useRef<HTMLDivElement>(null);
  const edgeRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<SVGLineElement>(null);
  const drawRef = useRef<((p: SelectionScreenPoint | null) => void) | null>(null);
  const shown = selected && screen === null;

  useEffect(() => {
    const pin = pinRef.current;
    const edge = edgeRef.current;
    const line = lineRef.current;
    if (!pin || !edge || !line) return;
    const draw = (p: SelectionScreenPoint | null) => {
      pin.hidden = !p || !p.onScreen;
      edge.hidden = !p || p.onScreen;
      line.style.display = 'none';
      if (!p) return;
      // The line runs from the inspector's edge nearest the object (on screen or at its arrow).
      let to = { x: p.x, y: p.y };
      if (p.onScreen) {
        pin.style.transform = `translate(${p.x}px, ${p.y}px)`;
      } else {
        const e = edgeSpot(p, window.innerWidth, window.innerHeight, EDGE_PX);
        edge.style.transform = `translate(${e.x}px, ${e.y}px) rotate(${e.angle}rad)`;
        to = e;
      }
      const panel = document.querySelector('.card.inspector');
      const from = panel ? nearestOnRect(panel.getBoundingClientRect(), to.x, to.y) : null;
      if (from) {
        line.setAttribute('x1', String(from.x));
        line.setAttribute('y1', String(from.y));
        line.setAttribute('x2', String(to.x));
        line.setAttribute('y2', String(to.y));
        line.style.display = '';
      }
    };
    drawRef.current = draw;
    const stop = onSelectionScreen(draw);
    draw(getSelectionScreen());
    return () => {
      stop();
      drawRef.current = null;
    };
  }, []);

  // Shown again (a full screen closed, another object selected): draw where it is now.
  useEffect(() => {
    if (shown) drawRef.current?.(getSelectionScreen());
  }, [shown]);

  return (
    <div className="selection-mark" hidden={!shown} aria-hidden>
      <svg className="selection-mark-lines">
        <line ref={lineRef} className="selection-mark-line" />
      </svg>
      <div ref={pinRef} className="selection-mark-pin" hidden>
        <svg viewBox="0 0 24 32" width="24" height="32">
          <path d="M12 31 C12 31 2 18 2 11 a10 10 0 0 1 20 0 c0 7 -10 20 -10 20z" />
          <circle cx="12" cy="11" r="4" />
        </svg>
      </div>
      <div ref={edgeRef} className="selection-mark-edge" hidden />
    </div>
  );
}
