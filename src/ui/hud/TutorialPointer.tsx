// The tutorial's pointer in the view (GDD 7.5.13, ../tutorialGuide.ts): a
// pulsing mark on each target the active card points at, with its label, a
// thin line from the card to it, and a small arrow at the screen edge for a
// target off screen. render/ writes where the targets are on screen every
// frame they move (bridge/tutorialGuide.ts); this moves the elements in the
// DOM directly, not through React state. Never in the way of a click
// (pointer-events: none). Also runs the tutorial's step starts and its
// example step (useTutorialGuide), once, whatever side the card is on.
import { useEffect, useRef } from 'react';
import { getGuideScreen, onGuideScreen, type GuideScreenPoint } from '../../bridge/tutorialGuide';
import { useGameStore } from '../store';
import { useTutorialGuide } from '../tutorialGuide';
import { useTutorialInput } from './TutorialCard';

const EDGE_PX = 28; // an arrow for a target off screen stands this far in from the edge
const SVG_NS = 'http://www.w3.org/2000/svg';

interface Mark {
  mark: HTMLDivElement;
  label: HTMLSpanElement;
  edge: HTMLDivElement;
  line: SVGLineElement;
}

function newMark(layer: HTMLDivElement, svg: SVGSVGElement): Mark {
  const mark = document.createElement('div');
  mark.className = 'tutorial-pointer-mark';
  const ring = document.createElement('span');
  ring.className = 'tutorial-pointer-ring';
  const label = document.createElement('span');
  label.className = 'tutorial-pointer-label';
  mark.append(ring, label);
  const edge = document.createElement('div');
  edge.className = 'tutorial-pointer-edge';
  const line = document.createElementNS(SVG_NS, 'line');
  line.setAttribute('class', 'tutorial-pointer-line');
  layer.append(mark, edge);
  svg.append(line);
  return { mark, label, edge, line };
}

/** The point of a rectangle nearest to (x, y); null when (x, y) is inside it. */
function nearestOnRect(r: DOMRect, x: number, y: number): { x: number; y: number } | null {
  if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return null;
  return { x: Math.min(Math.max(x, r.left), r.right), y: Math.min(Math.max(y, r.top), r.bottom) };
}

/** Where the edge arrow of a target off screen goes: from the screen middle toward it. */
function edgeSpot(p: GuideScreenPoint, w: number, h: number) {
  const cx = w / 2;
  const cy = h / 2;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const k = Math.min(
    dx === 0 ? Infinity : (cx - EDGE_PX) / Math.abs(dx),
    dy === 0 ? Infinity : (cy - EDGE_PX) / Math.abs(dy),
  );
  return { x: cx + dx * k, y: cy + dy * k, angle: Math.atan2(dy, dx) };
}

export function TutorialPointer() {
  const input = useTutorialInput();
  const card = useTutorialGuide(input);
  const open = useGameStore((s) => s.guideOpen);
  const layerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const openRef = useRef(open);
  const drawRef = useRef<((points: readonly GuideScreenPoint[]) => void) | null>(null);
  const shown = card !== null && input.screen === null;

  useEffect(() => {
    const layer = layerRef.current;
    const svg = svgRef.current;
    if (!layer || !svg) return;
    const marks: Mark[] = [];
    const draw = (points: readonly GuideScreenPoint[]) => {
      while (marks.length < points.length) marks.push(newMark(layer, svg));
      const w = window.innerWidth;
      const h = window.innerHeight;
      const cardEl = openRef.current ? document.querySelector('[data-tutorial-card]') : null;
      const cardRect = cardEl?.getBoundingClientRect() ?? null;
      marks.forEach((m, i) => {
        const p = points[i];
        m.mark.hidden = !p || !p.onScreen;
        m.edge.hidden = !p || p.onScreen;
        m.line.style.display = 'none';
        if (!p) return;
        if (p.onScreen) {
          m.mark.style.transform = `translate(${p.x}px, ${p.y}px)`;
          m.label.textContent = p.label ?? '';
          m.label.hidden = !p.label;
          const from = cardRect ? nearestOnRect(cardRect, p.x, p.y) : null;
          if (from) {
            m.line.setAttribute('x1', String(from.x));
            m.line.setAttribute('y1', String(from.y));
            m.line.setAttribute('x2', String(p.x));
            m.line.setAttribute('y2', String(p.y));
            m.line.style.display = '';
          }
        } else {
          const e = edgeSpot(p, w, h);
          m.edge.style.transform = `translate(${e.x}px, ${e.y}px) rotate(${e.angle}rad)`;
          m.edge.title = p.label ?? '';
        }
      });
    };
    drawRef.current = draw;
    const stop = onGuideScreen(draw);
    return () => {
      stop();
      drawRef.current = null;
      for (const m of marks) {
        m.mark.remove();
        m.edge.remove();
        m.line.remove();
      }
    };
  }, []);

  // The card opened, folded, or moved side: its line starts somewhere else.
  useEffect(() => {
    openRef.current = open;
    drawRef.current?.(getGuideScreen());
  }, [open, input.designMode, input.screen]);

  return (
    <div className="tutorial-pointer" hidden={!shown} aria-hidden>
      <svg ref={svgRef} className="tutorial-pointer-lines" />
      <div ref={layerRef} />
    </div>
  );
}
