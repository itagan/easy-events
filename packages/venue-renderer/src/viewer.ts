import { bindPointers } from "./pointers";
import { Application, Container } from "pixi.js";
import { Viewport } from "pixi-viewport";
import { createViewer } from "@ep/venue-model/viewer";
import {
  createSeatLookup,
  inside,
  local,
  polygonPoints,
} from "@ep/venue-geometry";
import type { VenueDocument } from "@ep/venue-model";
export type { VenueDocument, VenueSeat, VenueEntity } from "@ep/venue-model";
import type { DrawShape, Palette } from "./shape";
import { projectDocument } from "./project";
import { createLayer, fitScene } from "./layer";

// This adapter has no editing tools, command history or document mutation API.
export function createPixiViewer(data: VenueDocument) {
  const model = createViewer(data);
  const { floors, scale: metersPerUnit } = projectDocument(data);
  const app = new Application();
  const layer = new Container();
  const painted = createLayer(layer);
  const seatAt = createSeatLookup();
  const picks = new Set<(id: string) => void>();
  let pointers: ReturnType<typeof bindPointers> | undefined;
  let view: Viewport | undefined,
    host: HTMLElement | undefined,
    observer: ResizeObserver | undefined;
  let shapes: DrawShape[] = [],
    colors = data.presentation?.palette.map((c) => ({ ...c })) ?? [],
    frame = 0,
    closed = false,
    initialized = false;
  let style: (id: string, base: string) => string = (_, base) => base;
  let floor = model.floorId;
  function draw() {
    frame = 0;
    if (!closed && view)
      painted.draw(
        app,
        view,
        shapes,
        colors,
        new Set(model.selection),
        view.scale.x >= 1.65,
      );
  }
  function redraw() {
    if (view && !closed && !frame) frame = requestAnimationFrame(draw);
  }
  let base = 1;
  function fit() {
    if (view) {
      base = fitScene(app, view, shapes);
      redraw();
    }
  }
  function project() {
    shapes = floors.get(floor)!.map((shape) => ({
      ...shape,
      b:
        shape.b.kind === "standing"
          ? { ...shape.b, band: style(shape.b.id, shape.b.band) }
          : shape.b,
      list: shape.list.map((s) => {
        const band = style(s.id, s.band);
        return band === s.band ? s : { ...s, band };
      }),
    }));
    redraw();
  }
  project();
  model.onChange(() => {
    if (floor !== model.floorId) {
      floor = model.floorId;
      project();
      fit();
    } else redraw();
  });
  let lastWidth = 0,
    lastHeight = 0;
  function resize() {
    if (!host || !view) return;
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h || (lastWidth === w && lastHeight === h)) return;
    lastWidth = w;
    lastHeight = h;
    app.renderer.resize(w, h);
    view.resize(w, h);
    fit();
  }
  function destroy() {
    if (closed) return;
    closed = true;
    observer?.disconnect();
    cancelAnimationFrame(frame);
    pointers?.destroy();
    picks.clear();
    model.destroy();
    painted.clear();
    shapes = [];
    floors.clear();
    host = undefined;
    view = undefined;
    if (initialized) app.destroy(true, { children: true });
  }
  async function mount(element: HTMLElement) {
    if (closed || host) throw new Error("Viewer already mounted or disposed");
    host = element;
    try {
      await app.init({
        backgroundAlpha: 0,
        antialias: true,
        autoDensity: true,
        resolution: Math.min(devicePixelRatio, 2),
        preference: "webgl",
      });
      if (closed) {
        app.destroy(true);
        return;
      }
      initialized = true;
      host.appendChild(app.canvas);
      view = new Viewport({ events: app.renderer.events, passiveWheel: false });
      app.stage.addChild(view);
      view.addChild(layer);
      view
        .wheel({ trackpadPinch: true })
        .clampZoom({ minScale: 0.001, maxScale: 10 });
      pointers = bindPointers(app.canvas, view, redraw, {
        tap(e) {
          const id = api.pick(e);
          if (id) picks.forEach((fn) => fn(id));
        },
      });
      view.on("zoomed", redraw);
      view.on("moved", redraw);
      resize();
      redraw();
      observer = new ResizeObserver(resize);
      observer.observe(host);
    } catch (error) {
      destroy();
      throw error;
    }
  }
  const api = {
    onPick(fn: (id: string) => void) {
      picks.add(fn);
      return () => {
        picks.delete(fn);
      };
    },
    get zoom() {
      return view ? Math.round((view.scale.x / base) * 100) : 100;
    },
    panBy(dx: number, dy: number) {
      if (view && Number.isFinite(dx) && Number.isFinite(dy)) {
        view.position.set(view.x + dx, view.y + dy);
        redraw();
      }
    },
    mount,
    destroy,
    fit,
    select: model.select,
    getSeat: model.getSeat,
    switchFloor: model.switchFloor,
    get selection() {
      return model.selection;
    },
    setStyles(palette: Palette, resolve: (id: string, base: string) => string) {
      colors = palette.map((c) => ({ ...c }));
      style = resolve;
      project();
    },
    focusSeat(id: string) {
      if (!view) throw new Error("Viewer is not mounted");
      const p = model.focusSeat(id);
      view.setZoom(Math.max(view.scale.x, 2), false);
      view.moveCenter(p.x / metersPerUnit, p.z / metersPerUnit);
      redraw();
    },
    scale(k: number) {
      if (view && Number.isFinite(k) && k > 0) {
        view.setZoom(view.scale.x * k, true);
        redraw();
      }
    },
    pick(event: { clientX: number; clientY: number }) {
      if (!view) return;
      const rect = app.canvas.getBoundingClientRect();
      const p = view.toWorld(
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
      for (let i = shapes.length - 1; i >= 0; i--) {
        const shape = shapes[i],
          b = shape.b,
          q = local(b, p);
        if (
          Math.abs(q.x) > shape.w / 2 ||
          Math.abs(q.y - shape.cy) > shape.h / 2
        )
          continue;
        const polygon = polygonPoints(b);
        if (polygon && !inside(polygon, q)) continue;
        const seat = seatAt(shape, q);
        if (seat) return seat.id;
        if (b.kind === "standing") return b.id;
      }
    },
  };
  return api;
}
