import { Application, Container, Graphics, Text } from "pixi.js";
import { Viewport } from "pixi-viewport";
import {
  geometry,
  ovalRow,
  world,
  fitViewport,
  focusViewport,
  type Shape,
} from "@ep/venue-model";
import {
  sameRing,
  bounds as groupBounds,
  createInteraction,
  box,
  type Editor,
  type PointerInput,
} from "@ep/venue-core";
import { drawFan, seatPath, paintShape } from "./render";

export function createScene(ed: Editor) {
  const { ref } = ed.state;
  let host: HTMLElement | undefined;
  const camera = ref({ x: 0, y: 0, scale: 1, width: 0, height: 0 });
  const measureText = new Text({
    text: "",
    style: { fontSize: 13, fontWeight: "600", fill: "#fff" },
  });
  measureText.anchor.set(0.5);
  measureText.visible = false;
  const zoom = ref(100),
    ready = ref(false);
  let initialized = false;
  let view: Viewport,
    app: Application,
    base = 1,
    closed = false,
    observer: ResizeObserver,
    frame = 0,
    detail = false;
  const { shapes, preview, chosen, plan } = ed;
  const layer = new Container(),
    overlay = new Graphics();
  const cache = new Map<
    string,
    { shape: Shape; key: string; node: Container }
  >();
  let draftNode: Container | undefined;

  const input = createInteraction(ed, {
    worldAt: position,
    screenAt: (x, y) => view.toScreen(x, y),
    origin: () => ({ x: view.x, y: view.y }),
    scale: () => view.scale.x,
    pan: (x, y) => {
      view.position.set(x, y);
      sync();
    },
    capture(id) {
      view.plugins.pause("wheel");
      app.canvas.setPointerCapture(id);
    },
    release() {
      view.plugins.resume("wheel");
    },
    hint(title, cursor) {
      app.canvas.title = title;
      app.canvas.style.cursor = cursor;
    },
    redraw,
  });
  const {
    down,
    move,
    end,
    cancel,
    clearHover,
    clearPolygon,
    space,
    tooltip,
    corners,
    polygonKey,
    finishPolygon,
    distances,
    brushing,
    touched,
    guides,
  } = input;
  const stop = [
    ed.on("toolChange", () => {
      input.clearCurve();
      input.clearMeasure();
      clearPolygon();
      clearHover();
    }),
    ed.on("change", () => {
      input.clearMeasure();
      clearHover();
      redraw();
    }),
    ed.on("selectionChange", redraw),
    ed.on("areaChange", () => {
      cancel();
      fit();
    }),
  ];
  // Reuse unchanged Pixi objects while moving blocks and drawing a marquee.
  function draw() {
    if (!ready.value) return;
    const { hovered, cursor, drag, draft } = input;
    overlay.clear();
    const line = input.measurement.value;
    measureText.visible = !!line;
    if (line) {
      const { from, to, meters } = line,
        px = 1 / view.scale.x;
      const x = (from.x + to.x) / 2,
        y = (from.y + to.y) / 2 - 19 * px;
      overlay
        .moveTo(from.x, from.y)
        .lineTo(to.x, to.y)
        .stroke({ color: "#fff", width: 4 * px });
      overlay
        .moveTo(from.x, from.y)
        .lineTo(to.x, to.y)
        .stroke({ color: "#1266b1", width: 2 * px });
      for (const pt of [from, to])
        overlay
          .circle(pt.x, pt.y, 4 * px)
          .fill("#fff")
          .stroke({ color: "#1266b1", width: 2 * px });
      measureText.text = meters.toFixed(3) + " m";
      measureText.scale.set(px);
      measureText.position.set(x, y);
      const w = measureText.width + 18 * px;
      overlay
        .roundRect(x - w / 2, y - 12 * px, w, 24 * px, 5 * px)
        .fill("#195584");
    }
    const ink = plan.value.bands.find((b) => b.id === ed.band.value)?.color;
    for (const { x, y, angle } of touched.values())
      seatPath(overlay, x, y, angle)
        .fill({ color: ink, alpha: hovered ? 0.4 : 1 })
        .stroke({
          color: hovered ? "#162e38" : "#123c39",
          width: (hovered ? 2 : 1) / view.scale.x,
        });
    for (const { from, to, gap, seam } of guides.value) {
      if (seam) {
        const px = 1 / view.scale.x;
        overlay
          .moveTo(from.x, from.y)
          .lineTo(to.x, to.y)
          .stroke({ color: "#e57317", width: 3 * px });
        for (const v of [from, to])
          overlay
            .circle(v.x, v.y, 5 * px)
            .fill("white")
            .stroke({ color: "#e57317", width: 2 * px });
        continue;
      }
      const color = gap ? "#ad5712" : "#3475df",
        tick = 4 / view.scale.x;
      overlay.moveTo(from.x, from.y).lineTo(to.x, to.y);
      if (gap)
        for (const p of [from, to]) {
          const u = from.x === to.x ? tick : 0,
            v = u ? 0 : tick;
          overlay.moveTo(p.x - u, p.y - v).lineTo(p.x + u, p.y + v);
        }
      overlay.stroke({ color, width: 1.3 / view.scale.x });
    }

    draftNode?.destroy({ children: true });
    draftNode = undefined;
    const vertices = corners.value;
    if (vertices.length) {
      const size = 1 / view.scale.x;
      const line = cursor ? [...vertices, cursor] : vertices;
      if (line.length > 2)
        overlay
          .poly(line.flatMap((p) => [p.x, p.y]))
          .fill({ color: "#168677", alpha: 0.12 });
      overlay.moveTo(vertices[0].x, vertices[0].y);
      for (const p of line.slice(1)) overlay.lineTo(p.x, p.y);
      overlay.stroke({ color: "#08776d", width: 2 * size });
      vertices.forEach((p, i) =>
        overlay
          .circle(p.x, p.y, (i ? 4 : 6) * size)
          .fill(i ? "#fff" : "#08776d")
          .stroke({ color: "#08776d", width: 1.5 * size }),
      );
    }
    const selection = preview.value ? new Set<string>() : chosen.value;
    const palette = plan.value.bands.map((b) => b.id + b.color).join(",");
    const blocks = shapes.value;
    const live = new Set(blocks.map((o) => o.b.id));
    for (const [id, entry] of cache)
      if (!live.has(id)) {
        entry.node.destroy({ children: true });
        cache.delete(id);
      }
    // Quantized overscan keeps cached labels stable during small pans.
    const unitSize = 192 / view.scale.x;
    const edge = (px: number) => Math.floor(px / 192) * unitSize;
    const visible = {
      x: edge(-view.x) - unitSize,
      y: edge(-view.y) - unitSize,
      right: edge(app.screen.width - view.x) + 2 * unitSize,
      bottom: edge(app.screen.height - view.y) + 2 * unitSize,
    };
    blocks.forEach((o, index) => {
      const b = o.b;
      if (b.layout === "扇形" && selection.has(b.id))
        drawFan(
          overlay,
          b,
          1 / view.scale.x,
          selection.size === 1 ||
            (ed.ringSelection.value && ed.selected.value[0] === b),
          selection.size > 1,
        );
      if (b.ellipse && selection.has(b.id)) {
        const unit = 1 / view.scale.x,
          depth = (b.rows - 1) * b.step;
        const path: number[] = [];
        for (const offset of [-9, depth + 9]) {
          const row = ovalRow(b.ellipse, offset);
          for (let i = 0; i <= 48; i++) {
            const v = row.at(offset < 0 ? i / 48 : 1 - i / 48);
            const p = world(b, { x: b.mirrored ? -v.x : v.x, y: v.y });
            path.push(p.x, p.y);
          }
        }
        overlay.poly(path).stroke({ color: "#08776d", width: 1.6 * unit });
        for (const y of [-26 * unit, depth + 14 * unit]) {
          const p = world(b, { x: 0, y });
          overlay
            .circle(p.x, p.y, 6 * unit)
            .fill(y < 0 ? "white" : "#08776d")
            .stroke({ color: y < 0 ? "#08776d" : "white", width: 2 * unit });
        }
      }
      const extent = Math.hypot(o.w, o.h) / 2 + Math.abs(o.cy) + 40;
      if (
        b.x + extent < visible.x ||
        b.y + extent < visible.y ||
        b.x - extent > visible.right ||
        b.y - extent > visible.bottom
      ) {
        const hidden = cache.get(b.id);
        if (hidden) hidden.node.visible = false;
        return;
      }
      const clip =
        o.list.length >= 1000 &&
        (detail ||
          extent * view.scale.x > Math.max(app.screen.width, app.screen.height))
          ? visible
          : undefined;
      const marked = selection.has(b.id)
        ? "block"
        : selection.size
          ? o.list
              .filter((s) => selection.has(s.id))
              .map((s) => s.key)
              .join(",")
          : "";
      const joined =
        b.layout === "扇形" &&
        blocks.some(({ b: other }) => other !== b && sameRing(b, other));
      const key = JSON.stringify([
        joined,
        clip,
        clip && [b.x, b.y, b.rotation],
        (b.stadiumId || b.layout === "扇形") &&
          Math.cos((b.rotation * Math.PI) / 180) < 0,
        b.layout === "扇形" && selection.size === 1 && marked === "block",
        palette,
        detail,
        marked,
        b.name,
        b.color,
        b.capacity,
        b.objectType,
        b.tableShape,
        b.fontSize,
        b.section,
        b.polygon,
        b.mirrored,
        b.band,
      ]);
      let entry = cache.get(b.id);
      if (!entry || entry.shape !== o || entry.key !== key) {
        entry?.node.destroy({ children: true });
        const node = paintShape(
          o,
          plan.value.bands,
          selection,
          detail,
          joined,
          clip,
        );
        layer.addChildAt(node, Math.min(index, layer.children.length));
        entry = { node, shape: o, key };
        cache.set(b.id, entry);
      }
      entry.node.visible = true;
      entry.node.position.set(b.x, b.y);
      entry.node.angle = b.rotation;
    });
    if (
      draft &&
      ((draft.kind !== "standing" && draft.kind !== "boundary") ||
        (drag &&
          !corners.value.length &&
          Math.hypot(drag.to.x - drag.from.x, drag.to.y - drag.from.y) *
            view.scale.x >=
            4))
    ) {
      draftNode = layer.addChild(
        paintShape(geometry(draft), plan.value.bands, new Set(), false),
      );
      draftNode.alpha = 0.76;
    }
    if (drag?.mode === "box") {
      const { x, y, w, h } = box(drag.from, drag.to);
      overlay
        .rect(x, y, w, h)
        .fill({ color: "#008876", alpha: 0.1 })
        .stroke({ width: 1.5 / view.scale.x, color: "#076e66" });
    }
  }
  function redraw() {
    if (!closed && !frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
  }
  function sync() {
    const { width, height } = app.screen;
    redraw();
    camera.value = { x: view.x, y: view.y, scale: view.scale.x, width, height };
    zoom.value = Math.round((view.scale.x / base) * 100);
    detail = view.scale.x >= 1.65;
  }
  function fit() {
    if (!ready.value) return;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const { b, w, h, cy } of shapes.value) {
      for (const x of [-w / 2, w / 2])
        for (const y of [cy - h / 2, cy + h / 2]) {
          const p = world(b, { x, y });
          minX = Math.min(minX, p.x);
          maxX = Math.max(maxX, p.x);
          minY = Math.min(minY, p.y);
          maxY = Math.max(maxY, p.y);
        }
    }
    const { width, height } = app.screen;
    const bounds = fitViewport(
      Math.max(400, maxX - minX),
      Math.max(300, maxY - minY),
    );
    base = Math.min(
      1.5,
      (width - 32) / bounds.width,
      (height - 74) / bounds.depth,
    );
    base = Math.max(0.001, base);
    view.setZoom(base, false);
    view.moveCenter(
      isFinite(minX) ? (minX + maxX) / 2 : 0,
      isFinite(minY) ? (minY + maxY) / 2 : 0,
    );
    sync();
  }
  function focusSelection() {
    if (!ready.value || !ed.ids.value.length) return;
    const items = shapes.value.filter((o) => chosen.value.has(o.b.id));
    const { x, y } = groupBounds(items);
    for (const { b, s } of ed.picks.value) {
      const p = world(b, s);
      x[0] = Math.min(x[0], p.x - 9);
      x[1] = Math.max(x[1], p.x + 9);
      y[0] = Math.min(y[0], p.y - 9);
      y[1] = Math.max(y[1], p.y + 9);
    }
    if (!Number.isFinite(x[0])) return;
    const { width, height } = app.screen,
      m = plan.value.metersPerUnit;
    // focusViewport uses meters and an X/Z plane. Pixi uses drawing units and X/Y.
    const frame = focusViewport(
      { x: 0, z: 0, width: (width * m) / base, depth: (height * m) / base },
      { minX: x[0] * m, maxX: x[1] * m, minZ: y[0] * m, maxZ: y[1] * m },
      0.09,
      8,
      { width, height },
    );
    view.setZoom(Math.min(10, (width * m) / frame.width), false);
    view.moveCenter(
      (frame.x + frame.width / 2) / m,
      (frame.z + frame.depth / 2) / m,
    );
    sync();
  }
  function scale(k: number) {
    if (ready.value) {
      view.setZoom(view.scale.x * k, true);
      sync();
    }
  }
  function resize() {
    if (!host || !ready.value) return;
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    app.renderer.resize(w, h);
    view.resize(w, h);
    fit();
  }
  function position(e: PointerInput) {
    const r = app.canvas.getBoundingClientRect();
    return view.toWorld(e.clientX - r.left, e.clientY - r.top);
  }

  async function mount(element: HTMLElement) {
    if (closed || host) throw new Error("Scene already mounted or disposed");
    host = element;
    app = new Application();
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
      const canvas = app.canvas;
      host.appendChild(canvas);
      view = new Viewport({ events: app.renderer.events, passiveWheel: false });
      app.stage.addChild(view);
      view.addChild(layer, overlay, measureText);
      view
        .wheel({ trackpadPinch: true })
        .clampZoom({ minScale: 0.001, maxScale: 10 });
      view.on("zoomed", sync);
      view.on("moved", sync);
      canvas.addEventListener("pointerleave", clearHover);
      canvas.addEventListener("pointerdown", down);
      canvas.addEventListener("pointermove", move);
      canvas.addEventListener("pointerup", end);
      canvas.addEventListener("pointercancel", cancel);
      ready.value = true;
      resize();
      draw();
      observer = new ResizeObserver(resize);
      observer.observe(host);
    } catch (e) {
      console.error(e);
      tooltip.value = "画布初始化失败，请确认浏览器已启用 WebGL 后刷新";
    }
  }
  function destroy() {
    if (closed) return;
    stop.forEach((off) => off());
    cancel();
    closed = true;
    observer?.disconnect();
    cancelAnimationFrame(frame);
    if (initialized) {
      const canvas = app.canvas;
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", end);
      canvas.removeEventListener("pointercancel", cancel);
      canvas.removeEventListener("pointerleave", clearHover);
      app.destroy(true, { children: true });
    }
    cache.clear();
    ready.value = false;
    host = undefined;
  }
  return {
    pick(event: PointerInput) {
      if (!ready.value) return;
      const hit = input.hit(position(event));
      return (
        hit?.seat?.id ?? (hit?.o.b.kind === "standing" ? hit.o.b.id : undefined)
      );
    },
    camera,
    focusSelection,
    measurement: input.measurement,
    mount,
    destroy,
    redraw,
    clearHover,
    fit,
    scale,
    zoom,
    space,
    tooltip,
    ready,
    cancel,
    corners,
    polygonKey,
    finishPolygon,
    clearPolygon,
    distances,
    brushing,
    clearCurve: input.clearCurve,
    busy: input.busy,
    setAlt: input.setAlt,
  };
}
