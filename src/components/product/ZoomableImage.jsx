import { useCallback, useEffect, useRef, useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";

const MIN_SCALE = 1;
const MAX_SCALE = 5;
const CLICK_SCALE = 2.5;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * A picture people can zoom into, for the full-screen product image view:
 * - laptop: mouse wheel zooms at the pointer, a click zooms in (or back out), drag moves around
 * - phone: pinch to zoom, drag with one finger when zoomed, double-tap to zoom in or out
 * - buttons: + / − / reset, also with the keyboard (+, −, 0)
 * Zoom resets whenever the picture changes.
 */
function ZoomableImage({ src, alt, className = "" }) {
  const frameRef = useRef(null);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const lastTap = useRef(0);
  const moved = useRef(false);

  const apply = useCallback((next) => {
    const frame = frameRef.current;
    const scale = clamp(next.scale, MIN_SCALE, MAX_SCALE);
    let { x, y } = next;
    if (frame && scale > 1) {
      // Keep the picture covering the frame: it can't be dragged off the screen
      const maxX = (frame.clientWidth * (scale - 1)) / 2;
      const maxY = (frame.clientHeight * (scale - 1)) / 2;
      x = clamp(x, -maxX, maxX);
      y = clamp(y, -maxY, maxY);
    } else {
      x = 0;
      y = 0;
    }
    viewRef.current = { scale, x, y };
    setView(viewRef.current);
  }, []);

  // Zoom to `scale`, keeping the point (clientX, clientY) under the finger or pointer where it is
  const zoomAt = useCallback(
    (scale, clientX, clientY) => {
      const frame = frameRef.current;
      const current = viewRef.current;
      if (!frame) return apply({ ...current, scale });
      const rect = frame.getBoundingClientRect();
      const px = clientX - (rect.left + rect.width / 2);
      const py = clientY - (rect.top + rect.height / 2);
      const next = clamp(scale, MIN_SCALE, MAX_SCALE);
      const ratio = next / current.scale;
      apply({ scale: next, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio });
    },
    [apply]
  );

  const zoomBy = useCallback(
    (factor) => {
      const rect = frameRef.current?.getBoundingClientRect();
      const cx = rect ? rect.left + rect.width / 2 : 0;
      const cy = rect ? rect.top + rect.height / 2 : 0;
      zoomAt(viewRef.current.scale * factor, cx, cy);
    },
    [zoomAt]
  );

  const reset = useCallback(() => apply({ scale: 1, x: 0, y: 0 }), [apply]);

  // A new picture starts unzoomed
  useEffect(() => {
    reset();
  }, [src, reset]);

  // Wheel zoom needs a non-passive listener so the page behind doesn't scroll
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    const onWheel = (event) => {
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * 0.0025);
      zoomAt(viewRef.current.scale * factor, event.clientX, event.clientY);
    };
    frame.addEventListener("wheel", onWheel, { passive: false });
    return () => frame.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // Keyboard: + and − zoom, 0 resets (arrows and Escape are left to the lightbox)
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "+" || event.key === "=") zoomBy(1.5);
      else if (event.key === "-" || event.key === "_") zoomBy(1 / 1.5);
      else if (event.key === "0") reset();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomBy, reset]);

  const startGesture = () => {
    const pts = [...pointers.current.values()];
    const current = viewRef.current;
    if (pts.length >= 2) {
      const [a, b] = pts;
      gesture.current = {
        type: "pinch",
        distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        scale: current.scale,
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2,
        x: current.x,
        y: current.y
      };
    } else if (pts.length === 1) {
      gesture.current = { type: "pan", startX: pts[0].x, startY: pts[0].y, x: current.x, y: current.y };
    } else {
      gesture.current = null;
    }
  };

  const onPointerDown = (event) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 1) moved.current = false;
    startGesture();
  };

  const onPointerMove = (event) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.type === "pinch" && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      moved.current = true;
      // Zoom around where the pinch started, then follow the fingers as they move
      viewRef.current = { scale: g.scale, x: g.x, y: g.y };
      zoomAt(g.scale * (distance / g.distance), g.midX, g.midY);
      apply({ ...viewRef.current, x: viewRef.current.x + (midX - g.midX), y: viewRef.current.y + (midY - g.midY) });
    } else if (g.type === "pan") {
      const dx = event.clientX - g.startX;
      const dy = event.clientY - g.startY;
      if (Math.abs(dx) + Math.abs(dy) > 4) moved.current = true;
      if (viewRef.current.scale > 1) apply({ ...viewRef.current, x: g.x + dx, y: g.y + dy });
    }
  };

  const onPointerUp = (event) => {
    const wasTap = pointers.current.size === 1 && !moved.current;
    pointers.current.delete(event.pointerId);
    startGesture();
    if (!wasTap) return;
    const zoomedIn = viewRef.current.scale > 1.01;
    if (event.pointerType === "mouse") {
      // A click zooms in where you clicked, or back out
      if (zoomedIn) reset();
      else zoomAt(CLICK_SCALE, event.clientX, event.clientY);
      return;
    }
    // Touch: a double-tap zooms in or out (one tap does nothing, so the page doesn't jump)
    const now = Date.now();
    if (now - lastTap.current < 300) {
      lastTap.current = 0;
      if (zoomedIn) reset();
      else zoomAt(CLICK_SCALE, event.clientX, event.clientY);
    } else {
      lastTap.current = now;
    }
  };

  const onPointerCancel = (event) => {
    pointers.current.delete(event.pointerId);
    startGesture();
  };

  const zoomed = view.scale > 1.01;

  return (
    <div className="zoomable-image">
      <div
        ref={frameRef}
        className={`zoomable-image-frame${zoomed ? " is-zoomed" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <img
          src={src}
          alt={alt}
          className={className}
          draggable={false}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        />
      </div>
      <div className="zoomable-image-controls" role="group" aria-label="Zoom">
        <button type="button" onClick={() => zoomBy(1 / 1.5)} disabled={!zoomed} aria-label="Zoom out">
          <Minus size={18} aria-hidden="true" />
        </button>
        <span className="zoomable-image-level" aria-live="polite">{Math.round(view.scale * 100)}%</span>
        <button type="button" onClick={() => zoomBy(1.5)} disabled={view.scale >= MAX_SCALE} aria-label="Zoom in">
          <Plus size={18} aria-hidden="true" />
        </button>
        <button type="button" onClick={reset} disabled={!zoomed} aria-label="Reset zoom">
          <RotateCcw size={16} aria-hidden="true" />
        </button>
      </div>
      <p className="zoomable-image-hint">
        {zoomed ? "Drag to move around" : "Pinch, scroll or click the picture to zoom"}
      </p>
    </div>
  );
}

export default ZoomableImage;
