import { Application, Container, Graphics } from "pixi.js";
import { Viewport } from "pixi-viewport";
import type { VenueDocument } from "@ep/venue-model";
import { createViewer } from "@ep/venue-model/viewer";
import {
  objectGesture,
  objectHandle,
  type EditObject,
} from "@ep/venue-interaction";
import { world } from "@ep/venue-geometry";
import { createOverview } from "./overview";
import { createLayer, fitScene } from "./layer";
import type { DrawShape } from "./shape";
import { projectDocument } from "./project";

export type ObjectSnapshot = {
  document: VenueDocument;
  draftId: string;
  revision: number;
  selection: readonly string[];
  locked: readonly string[];
  floorId?: string;
};
export type ObjectIntent = {
  draftId: string;
  revision: number;
  ids: string[];
  dx: number;
  dz: number;
  degrees: number;
};
type Options = {
  select: (ids: string[]) => void;
  commit: (intent: ObjectIntent) => void;
  /** CPU time through Pixi command submission, not GPU presentation. */
  onRender?: (durationMs: number, dragging: boolean) => void;
  enabled: () => boolean;
  snap: () => boolean;
};
type Gesture = ReturnType<typeof objectGesture>;

/** Only projected shapes are mutable. Replacing a snapshot aborts any pending edit. */
export async function mountObjectEditor(
  host: HTMLElement,
  initial: ObjectSnapshot,
  options: Options,
) {
  const app = new Application();
  await app.init({
    autoStart: false,
    backgroundAlpha: 0,
    antialias: true,
    resolution: Math.min(2, devicePixelRatio),
    autoDensity: true,
    preference: "webgl",
  });
  const canvas = app.canvas;
  canvas.style.touchAction = "none";
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "二维桌椅编辑画布");
  const view = new Viewport({
    events: app.renderer.events,
    passiveWheel: false,
  });
  app.stage.addChild(view);
  const layer = createLayer(view.addChild(new Container()));
  const overview = createOverview();
  view.addChild(overview.sprite);
  const overlay = view.addChild(new Graphics());
  const events = new AbortController(),
    config = { signal: events.signal };
  let snapshot: ObjectSnapshot, shapes: DrawShape[];
  let objects: EditObject[] = [],
    scale = 1,
    selection: string[] = [],
    frame = 0;
  const byId = new Map<string, EditObject>();
  let session: { pointer: number; gesture: Gesture } | undefined;
  let pan: { pointer: number; x: number; y: number } | undefined;
  let preview: ReturnType<Gesture> | undefined;
  let tables: DrawShape[] = [];
  function paint() {
    const start = performance.now();
    frame = 0;
    const zoom = view.scale.x;
    const ids = preview?.ids ?? selection,
      change = preview?.change;
    const moved = new Set(change?.ids);
    for (const { b } of shapes) {
      const o = byId.get(b.id);
      if (!o) continue;
      const edit = moved.has(b.id) ? change : undefined;
      b.x = o.x + (edit?.delta.x ?? 0);
      b.y = o.y + (edit?.delta.y ?? 0);
      b.rotation = o.rotation + (edit?.degrees ?? 0);
    }
    const compact = tables.length > 0 && zoom < 0.42;
    overview.sprite.visible = compact;
    if (compact)
      overview.draw(
        tables,
        snapshot.document.presentation?.palette ?? [],
        moved,
      );
    layer.draw(
      app,
      view,
      compact
        ? shapes.filter(
            ({ b }) =>
              moved.has(b.id) || !(b.kind === "table" || b.kind === "rows"),
          )
        : shapes,
      snapshot.document.presentation?.palette ?? [],
      new Set(),
      zoom >= 1.65,
    );
    overlay.clear();
    const stroke = { color: 0x156bea, width: 1.8 / zoom };
    const chosen = new Set(ids);
    for (const { b } of shapes) {
      if (!chosen.has(b.id)) continue;
      const base = byId.get(b.id)!;
      const o = { ...base, x: b.x, y: b.y, rotation: b.rotation };
      const w = o.w / 2,
        h = o.h / 2,
        cy = o.cy ?? 0;
      const corners = [
        [-w, -h],
        [w, -h],
        [w, h],
        [-w, h],
      ].map(([x, y]) => world(o, { x, y: y + cy }));
      overlay
        .poly(corners)
        .stroke({ ...stroke, color: base.locked ? 0xb7791f : stroke.color });
      if (ids[0] === o.id && !ids.some((id) => byId.get(id)?.locked)) {
        const edge = world(o, { x: 0, y: cy - h }),
          p = objectHandle(o, zoom);
        overlay.moveTo(edge.x, edge.y).lineTo(p.x, p.y).stroke(stroke);
        overlay
          .circle(p.x, p.y, 7 / zoom)
          .fill(0xffffff)
          .stroke(stroke);
      }
    }
    const rect = preview?.marquee;
    if (rect)
      overlay
        .rect(rect.x, rect.y, rect.w, rect.h)
        .fill({ color: stroke.color, alpha: 0.1 })
        .stroke(stroke);
    for (const { from, to, gap } of preview?.guides ?? [])
      if (gap === undefined)
        overlay
          .moveTo(from.x, from.y)
          .lineTo(to.x, to.y)
          .stroke({ color: 0xe05280, width: 1.5 / zoom });
    app.render();
    options.onRender?.(performance.now() - start, !!change);
  }
  function draw() {
    if (!frame) frame = requestAnimationFrame(paint);
  }
  function cancel() {
    const id = session?.pointer ?? pan?.pointer;
    pan = undefined;
    session = undefined;
    preview = undefined;
    if (id !== undefined && canvas.hasPointerCapture(id))
      canvas.releasePointerCapture(id);
    draw();
  }
  function fit() {
    cancel();
    app.renderer.resize(
      Math.max(1, host.clientWidth),
      Math.max(1, host.clientHeight),
    );
    view.resize(app.screen.width, app.screen.height);
    fitScene(app, view, shapes);
  }
  function select(ids: readonly string[]) {
    selection = ids.filter((id) => byId.has(id));
    draw();
  }
  function update(next: ObjectSnapshot) {
    const floor = next.floorId ?? next.document.floors[0]?.id;
    const projection = projectDocumentChecked(next.document);
    const list = projection.floors.get(floor);
    if (!list) throw new RangeError("未知楼层");
    const reset =
      !snapshot ||
      snapshot.draftId !== next.draftId ||
      snapshot.floorId !== next.floorId ||
      scale !== projection.scale;
    cancel();
    snapshot = next;
    scale = projection.scale;
    shapes = list;
    overview.invalidate();
    tables =
      list.length >= 300
        ? list.filter(({ b }) => b.kind === "table" || b.kind === "rows")
        : [];
    const locked = new Set(next.locked);
    objects = [];
    byId.clear();
    for (const { b, w, h, cy } of list)
      if (["rows", "stage", "table"].includes(b.kind)) {
        const o = {
          id: b.id,
          x: b.x,
          y: b.y,
          rotation: b.rotation,
          w,
          h,
          cy,
          locked: locked.has(b.id),
        };
        objects.push(o);
        byId.set(o.id, o);
      }
    select(next.selection);
    if (reset) fit();
  }
  function projectDocumentChecked(doc: VenueDocument) {
    createViewer(doc).destroy();
    return projectDocument(doc);
  }
  function point(e: MouseEvent) {
    const rect = canvas.getBoundingClientRect();
    return view.toWorld(e.clientX - rect.left, e.clientY - rect.top);
  }
  const observer = new ResizeObserver(fit);
  function destroy() {
    events.abort();
    observer.disconnect();
    cancel();
    cancelAnimationFrame(frame);
    overview.destroy();
    layer.clear();
    app.destroy(true, { children: true });
  }
  try {
    host.appendChild(canvas);
    update(initial);
    observer.observe(host);
  } catch (e) {
    destroy();
    throw e;
  }
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (session || pan) {
        cancel();
        return;
      }
      if (e.button === 1) {
        e.preventDefault();
        canvas.setPointerCapture(e.pointerId);
        pan = {
          pointer: e.pointerId,
          x: view.x - e.clientX,
          y: view.y - e.clientY,
        };
        return;
      }
      if (!e.isPrimary || e.button !== 0 || !options.enabled()) return;
      canvas.focus({ preventScroll: true });
      canvas.setPointerCapture(e.pointerId);
      const gesture = objectGesture(
        objects,
        selection,
        point(e),
        view.scale.x,
        e.shiftKey || e.ctrlKey || e.metaKey,
      );
      session = { pointer: e.pointerId, gesture };
      preview = gesture(point(e));
      draw();
    },
    config,
  );
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (pan?.pointer === e.pointerId) {
        view.position.set(pan.x + e.clientX, pan.y + e.clientY);
        draw();
        return;
      }
      if (session?.pointer !== e.pointerId) return;
      preview = session.gesture(point(e), options.snap() && !e.altKey);
      draw();
    },
    config,
  );
  canvas.addEventListener(
    "pointerup",
    (e) => {
      if (pan?.pointer === e.pointerId) {
        cancel();
        return;
      }
      if (session?.pointer !== e.pointerId) return;
      const { ids, change } = session.gesture(
        point(e),
        options.snap() && !e.altKey,
      );
      const { draftId, revision } = snapshot;
      cancel();
      if (!options.enabled()) return;
      select(ids);
      options.select([...ids]);
      if (change)
        options.commit({
          draftId,
          revision,
          ids: change.ids,
          dx: change.delta.x * scale,
          dz: change.delta.y * scale,
          degrees: change.degrees,
        });
    },
    config,
  );
  for (const name of ["lostpointercapture", "pointercancel"] as const)
    canvas.addEventListener(
      name,
      (e) => {
        if (session?.pointer === e.pointerId || pan?.pointer === e.pointerId)
          cancel();
      },
      config,
    );
  window.addEventListener("blur", cancel, config);
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") cancel();
    },
    config,
  );
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (session || pan) return;
      const anchor = point(e),
        old = view.scale.x;
      const next = Math.max(
        0.005,
        Math.min(10, old * Math.exp(-e.deltaY * 0.0015)),
      );
      view.setZoom(next, false);
      view.position.set(
        view.x + anchor.x * (old - next),
        view.y + anchor.y * (old - next),
      );
      draw();
    },
    { ...config, passive: false },
  );
  return {
    update,
    select,
    fit,
    cancel,
    destroy,
    screenPoint(x: number, z: number) {
      return {
        x: view.x + (x / scale) * view.scale.x,
        y: view.y + (z / scale) * view.scale.y,
      };
    },
  };
}
