import { Application, Container } from "pixi.js";
import { Viewport } from "pixi-viewport";
import { createViewer } from "@ep/venue-model/viewer";
import {
  createSeatLookup,
  geometry,
  inside,
  local,
  polygonPoints,
  toVenueDocument,
  type Plan,
  type Shape,
} from "@ep/venue-model";
import { createLayer, fitScene } from "./layer";

// This adapter has no editing tools, command history or document mutation API.
export function createPixiViewer(data: Plan) {
  const plan: Plan = JSON.parse(JSON.stringify(data));
  const model = createViewer(toVenueDocument(plan));
  const app = new Application();
  const layer = new Container();
  const painted = createLayer(layer);
  const seatAt = createSeatLookup();
  let view: Viewport | undefined,
    host: HTMLElement | undefined,
    observer: ResizeObserver | undefined;
  let shapes: Shape[] = [],
    colors = plan.bands,
    frame = 0,
    closed = false,
    initialized = false;
  let style: (id: string, base: string) => string = (_, base) => base;
  let floor = plan.areas[0];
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
  function fit() {
    if (view) {
      fitScene(app, view, shapes);
      redraw();
    }
  }
  function project() {
    shapes = floor.blocks.map((b) => {
      const shape = geometry(b);
      if (b.kind === "standing") shape.b = { ...b, band: style(b.id, b.band) };
      for (const seat of shape.list) seat.band = style(seat.id, seat.band);
      return shape;
    });
    redraw();
  }
  project();
  model.onChange(() => {
    if (floor.id !== model.floorId) {
      floor = plan.areas.find((a) => a.id === model.floorId)!;
      project();
      fit();
    } else redraw();
  });
  function resize() {
    if (!host || !view) return;
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    app.renderer.resize(w, h);
    view.resize(w, h);
    fit();
  }
  function destroy() {
    if (closed) return;
    closed = true;
    observer?.disconnect();
    cancelAnimationFrame(frame);
    model.destroy();
    painted.clear();
    shapes = [];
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
        .drag()
        .pinch()
        .wheel({ trackpadPinch: true })
        .clampZoom({ minScale: 0.001, maxScale: 10 });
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
  return {
    mount,
    destroy,
    fit,
    select: model.select,
    getSeat: model.getSeat,
    switchFloor: model.switchFloor,
    get selection() {
      return model.selection;
    },
    setStyles(
      palette: Plan["bands"],
      resolve: (id: string, base: string) => string,
    ) {
      colors = palette.map((c) => ({ ...c }));
      style = resolve;
      project();
    },
    focusSeat(id: string) {
      if (!view) throw new Error("Viewer is not mounted");
      const p = model.focusSeat(id);
      view.setZoom(Math.max(view.scale.x, 2), false);
      view.moveCenter(p.x / plan.metersPerUnit, p.z / plan.metersPerUnit);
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
}
