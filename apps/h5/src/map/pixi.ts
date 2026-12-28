import type { SeatVisualState, VenueDocument } from "@itagan/venue-engine";
import { createSceneSync, migrateVenueDocument, type VenueMarker } from "@itagan/venue-engine/scene";
import type { ProjectedMarker, SeatOverlay } from "@itagan/venue-engine/profiles";
import {
  computeCinemaSweetSpot,
  resolveEffectiveSceneMode,
  type CinemaSweetSpotGuide,
} from "@ep/scenarios/performance";
import { createViewerLabels } from "../../../../config/viewer-budget";
import type { PaintState, SeatMapHandle, ViewportSnapshot } from "./port";

/**
 * 在指定 DOM 容器上挂载 H5 PixiJS 座位图查看器（自适应渲染档位 + Schema v2 迁移）。
 */
export function attachMap(
  host: HTMLElement,
  doc: VenueDocument,
  initial: PaintState,
  onPlace: (id: string) => void,
  onReady: () => void,
  onFailure: (error: unknown) => void,
  onZoom?: (zoom: number) => void,
  onMarkers?: (items: ProjectedMarker[]) => void,
  onFocus?: (point?: { x: number; y: number; label: string }) => void,
  onViewport?: (snapshot: ViewportSnapshot) => void,
  onCanvasTap?: (point: { clientX: number; clientY: number }) => void,
): SeatMapHandle {
  type Viewer = ReturnType<typeof import("@itagan/venue-engine/profiles").createSceneViewer>;
  let viewer: Viewer | undefined;
  let offs: Array<() => void> = [];
  let disposed = false;
  let state = initial;
  let appliedStyles: ReadonlyMap<string, string> | undefined;
  let sceneSync: ReturnType<typeof createSceneSync> | undefined;
  let appliedImages: PaintState["underlayImages"];
  let isTweening = false;
  let snapshotRaf: number | undefined;
  const standing = new Set(
    doc.entities.filter((e) => e.kind === "standing").map((e) => e.id),
  );
  const cinemaGuidesByFloor = new Map<string, CinemaSweetSpotGuide>();
  /** 按楼层缓存带排号的座位列表，供影院模式按视口左边缘实时对齐排号 */
  const cinemaSeatsByFloor = new Map<
    string,
    Array<{ rowLabel: string; x: number; z: number }>
  >();
  for (const seat of doc.seats) {
    if (!seat.rowLabel) continue;
    let list = cinemaSeatsByFloor.get(seat.floorId);
    if (!list) {
      list = [];
      cinemaSeatsByFloor.set(seat.floorId, list);
    }
    list.push({ rowLabel: seat.rowLabel, x: seat.position.x, z: seat.position.z });
  }

  /**
   * 影院模式：按每一排在当前视口内“最贴近左边缘的可见座位”精准计算左侧排号条 Y 坐标。
   * 即使场馆为弧形/倾斜布局，在横向拖动或放大时排号也能始终贴合当前左边缘实际看到的座位行。
   */
  function computeCinemaRowRail(
    floorId: string,
    sb: { minX: number; maxX: number; minY: number; maxY: number },
    wb: { minX: number; maxX: number; minZ: number; maxZ: number },
    viewW: number,
    viewH: number,
    seatPxVal: number,
  ) {
    if (state.sceneMode !== "cinema" && !cinemaGuidesByFloor.has(floorId)) {
      return [];
    }
    const seats = cinemaSeatsByFloor.get(floorId);
    if (!seats?.length) return [];
    const ww = Math.max(1e-6, wb.maxX - wb.minX);
    const wh = Math.max(1e-6, wb.maxZ - wb.minZ);
    const sw = Math.max(1, sb.maxX - sb.minX);
    const sh = Math.max(1, sb.maxY - sb.minY);
    const chipH = Math.max(14, Math.min(48, seatPxVal || 16));
    /** 左侧排号条自身占据约 0..24px，优先对齐紧贴排号条右侧的第一个可见座位 */
    const edgeX = 18;
    const bestByRow = new Map<string, { sx: number; sy: number }>();

    for (const s of seats) {
      const sx = sb.minX + ((s.x - wb.minX) / ww) * sw;
      if (sx < edgeX - chipH * 0.5 || sx > viewW + chipH) continue;
      const sy = sb.minY + ((s.z - wb.minZ) / wh) * sh;
      if (sy < -chipH || sy > viewH + chipH) continue;
      const prev = bestByRow.get(s.rowLabel);
      if (!prev || sx < prev.sx) {
        bestByRow.set(s.rowLabel, { sx, sy });
      }
    }

    return [...bestByRow.entries()]
      .map(([rowLabel, pt]) => ({ rowLabel, screenY: pt.sy, height: chipH }))
      .sort((a, b) => a.screenY - b.screenY);
  }
  const entityIds = new Set(doc.entities.map((e) => e.id));
  const seatPitchMeters = (() => {
    let minD = Infinity;
    for (let i = 1; i < doc.seats.length && i < 600; i++) {
      const a = doc.seats[i - 1];
      const b = doc.seats[i];
      if (a.entityId === b.entityId && a.rowIndex === b.rowIndex) {
        const d = Math.hypot(b.position.x - a.position.x, b.position.z - a.position.z);
        if (d > 0.1 && d < minD) minD = d;
      }
    }
    return Number.isFinite(minD) ? minD : 0.95;
  })();

  /**
   * 将颜色键映射表转换为 SDK 所需的 SeatVisualState 映射。
   *
   * @param styles 席位 ID 到 colorKey 的映射
   * @returns SeatVisualState 映射
   */
  function toVisualStates(styles: ReadonlyMap<string, string>) {
    const next = new Map<string, SeatVisualState>();
    for (const [id, colorKey] of styles) {
      next.set(id, { colorKey });
    }
    return next;
  }

  /**
   * 根据变更标志向查看器同步调色板、席位状态补丁及当前选区。
   *
   * @param paletteChanged 调色板是否变化
   * @param stylesChanged 席位样式是否变化
   */
  function render(paletteChanged: boolean, stylesChanged: boolean) {
    const v = viewer;
    if (!v || disposed) return;
    // 底图异步就绪或移除时只更新背景，保留选座和当前视口。
    v.setLayerVisible("underlay", !state.hideUnderlay);
    if (state.underlayImages !== appliedImages) {
      v.setUnderlayImages(state.underlayImages ?? new Map());
      appliedImages = state.underlayImages;
    }
    if (paletteChanged) {
      v.setPalette(state.palette);
    }
    if (stylesChanged && (appliedStyles !== state.styles || !sceneSync?.seatStates.size)) {
      if (!appliedStyles || !sceneSync?.seatStates.size) {
        sceneSync?.seatStates.update(toVisualStates(state.styles));
      } else {
        /** 颜色表是完整快照。只为变化席位创建状态对象，删除项也经同一同步器投递。 */
        const changes = new Map<string, SeatVisualState | null>();
        for (const [id, colorKey] of state.styles) {
          if (appliedStyles.get(id) !== colorKey) changes.set(id, { colorKey });
        }
        for (const id of appliedStyles.keys()) {
          if (!state.styles.has(id)) changes.set(id, null);
        }
        sceneSync.seatStates.patch(changes);
      }
      appliedStyles = state.styles;
    }
    const nextSelected = state.selected.filter((id) => !!v.getSeat(id));
    /**
     * 座位 ID 是稳定身份，序号随购物车重排。只提交增删和顺序变化的标记，
     * 点击序号与点击对应座位走同一套业务校验。
     */
    const next = new Map<string, VenueMarker>();
    nextSelected.forEach((id, index) => {
      const key = "selection:" + id;
      next.set(key, {
        id: key,
        anchor: { kind: "seat", id },
        label: String(index + 1),
        style: "selection",
        priority: -index,
        interactive: true,
      });
    });
    if (sceneSync?.markers.update(next)) {
      v.select(nextSelected);
    }
    if (sceneSync?.seatOverlays) {
      const overlays = new Map<string, SeatOverlay>();
      const couples = state.coupleSeatIds;
      for (const s of doc.seats) {
        if (s.hasNote) {
          overlays.set(s.id, {
            badgeColor: "#f59e0b",
            ringColor: "#f59e0b",
          });
        } else if (couples?.has(s.id)) {
          overlays.set(s.id, {
            ringColor: "#ec4899",
            badgeColor: "#ec4899",
          });
        }
      }
      sceneSync.seatOverlays.update(overlays);
    }
  }

  /**
   * 卸载所有事件监听并销毁查看器实例。
   */
  function destroy() {
    if (disposed) return;
    disposed = true;
    if (snapshotRaf !== undefined) {
      cancelAnimationFrame(snapshotRaf);
      snapshotRaf = undefined;
    }
    for (const off of offs) off();
    offs = [];
    sceneSync?.reset();
    sceneSync = undefined;
    onMarkers?.([]);
    onFocus?.(undefined);
    viewer?.destroy();
    viewer = undefined;
  }

  /**
   * 异步加载查看器模块、执行 Schema 迁移、挂载画布并绑定交互与压测回调。
   */
  async function start() {
    const [{ createSceneViewer }, { Graphics }] = await Promise.all([
      import("@itagan/venue-engine/profiles"),
      import("pixi.js"),
    ]);
    if (disposed) return;
    const normalized = migrateVenueDocument(doc);
    const scaleMeters = normalized.presentation?.metersPerUnit ?? 0.03;
    cinemaGuidesByFloor.clear();
    for (const floor of normalized.floors) {
      const floorObjects = normalized.entities
        .filter((e) => e.floorId === floor.id)
        .map((e) => ({
          id: e.id,
          kind: e.kind,
          name: e.name,
          objectType: e.appearance?.objectType,
          x: e.position.x,
          z: e.position.z,
          w: e.width,
          h: e.depth,
          rotation: e.rotation,
        }));
      if (resolveEffectiveSceneMode(state.sceneMode, floorObjects) !== "cinema") {
        continue;
      }
      const pts = normalized.seats
        .filter((s) => s.floorId === floor.id)
        .map((s) => ({ x: s.position.x, z: s.position.z }));
      const guide = computeCinemaSweetSpot(floorObjects, pts);
      if (guide) cinemaGuidesByFloor.set(floor.id, guide);
    }
    const seatNumberEnv = import.meta.env.VITE_H5_SEAT_NUMBERS;
    /**
     * 基于 RC.1 实测结果，默认采用 deferDetailDuringTransition + seatLabelPolicy: "settle"：
     * 动画与手势期间保持概览/隐藏普通座号以确保 60 FPS，停稳后自然恢复座号显示。
     * 可通过 VITE_H5_SEAT_NUMBERS=auto|settle|never（兼容 off）按部署需要切换。
     */
    const seatLabelPolicy =
      seatNumberEnv === "auto"
        ? "auto"
        : seatNumberEnv === "never" || seatNumberEnv === "off"
          ? "never"
          : "settle";
    const current: Viewer = createSceneViewer(normalized, {
      profile: "compact",
      renderProfile: "auto",
      maxResolution: Math.min(2, Math.max(1, window.devicePixelRatio || 1)),
      minHitRadiusPx: 12,
      lod: {
        deferDetailDuringTransition: true,
        seatLabelPolicy,
        detailLabelMinScale: 1.65,
      },
      input: { focusable: t => t.kind !== "entity" || standing.has(t.id) },
      markers: {
        labelMode: onMarkers ? "external" : "canvas",
        seatPlacement: "auto",
      },
      overlayLabelMode: "none",
      isSelectableArea: (entity) => entity.kind === "standing",
      labels: createViewerLabels("演出选座画布"),
    });
    viewer = current;
    sceneSync = createSceneSync(current);

    if (cinemaGuidesByFloor.size > 0) {
      type PixiGraphics = InstanceType<typeof Graphics>;
      let guideGfx: PixiGraphics | undefined;
      const drawDashed = (
        g: PixiGraphics,
        pts: readonly { x: number; y: number }[],
        dash: number,
        gap: number,
        close = false,
      ) => {
        const total = close ? pts.length : pts.length - 1;
        for (let i = 0; i < total; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % pts.length];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy);
          if (len <= 1e-4) continue;
          const ux = dx / len;
          const uy = dy / len;
          for (let t = 0; t < len; t += dash + gap) {
            const end = Math.min(len, t + dash);
            g.moveTo(a.x + ux * t, a.y + uy * t).lineTo(
              a.x + ux * end,
              a.y + uy * end,
            );
          }
        }
      };
      current.registerLayer("cinema-guides", {
        before: "venue",
        draw(container, frame) {
          if (!guideGfx || guideGfx.destroyed) {
            guideGfx = new Graphics();
            container.addChild(guideGfx);
          }
          guideGfx.clear();
          const guide = cinemaGuidesByFloor.get(frame.floorId);
          if (!guide) return;
          const inv = 1 / Math.max(frame.scale, 1e-4);
          const toDraw = (mx: number, mz: number) => ({
            x: mx / scaleMeters,
            y: mz / scaleMeters,
          });
          const p0 = toDraw(guide.screenCenter.x, guide.screenCenter.z);
          const p1 = toDraw(guide.axisEnd.x, guide.axisEnd.z);
          drawDashed(guideGfx, [p0, p1], 6 * inv, 5 * inv, false);
          guideGfx.stroke({ color: "#94a3b8", width: 1.2 * inv, alpha: 0.55 });

          const [dMin, dMax] = guide.sweetDepthRange;
          const hw = guide.sweetHalfWidth;
          const corner = (depth: number, lat: number) =>
            toDraw(
              guide.screenCenter.x +
                guide.depthAxis.x * depth +
                guide.lateralAxis.x * lat,
              guide.screenCenter.z +
                guide.depthAxis.z * depth +
                guide.lateralAxis.z * lat,
            );
          const rect = [
            corner(dMin, -hw),
            corner(dMin, hw),
            corner(dMax, hw),
            corner(dMax, -hw),
          ];
          guideGfx.moveTo(rect[0].x, rect[0].y);
          for (let i = 1; i < rect.length; i++) {
            guideGfx.lineTo(rect[i].x, rect[i].y);
          }
          guideGfx.closePath();
          guideGfx.fill({ color: "#f43f5e", alpha: 0.035 });
          drawDashed(guideGfx, rect, 7 * inv, 5 * inv, true);
          guideGfx.stroke({ color: "#f43f5e", width: 1.4 * inv, alpha: 0.62 });
        },
      });
    }
    offs.push(
      current.onContextLost(() => {
        if (disposed) return;
        destroy();
        onFailure(new Error("WebGL 上下文丢失，已自动切换至列表选座"));
      }),
    );
    offs.push(
      current.onRenderError((err) => {
        if (disposed) return;
        destroy();
        onFailure(err);
      }),
    );
    await current.mount(host);
    if (disposed) {
      current.destroy();
      return;
    }
    render(true, true);
    offs.push(
      current.onPickTarget((hit) => {
        if (disposed) return;
        if (hit.kind === "marker") {
          if (hit.anchor.kind === "seat") onPlace(hit.anchor.id);
        } else if (hit.kind === "seat" || standing.has(hit.id)) {
          onPlace(hit.id);
        }
      }),
    );
    /**
     * 长按只定位，抬手由 SDK 抑制选择。焦点提示与业务选中状态分离，
     * 确认操作仍由 onPickTarget 统一处理。
     */
    offs.push(current.onInteraction("longPress", ({ target }) => {
      const anchor = target?.kind === "marker" ? target.anchor : target;
      if (anchor?.kind === "seat") current.focusSeat(anchor.id);
    }));
    if (onFocus) offs.push(current.onInteraction("focus", ({ x, y, target }) => {
      const anchor = target?.kind === "marker" ? target.anchor : target;
      const seat = anchor?.kind === "seat" ? current.getSeat(anchor.id) : undefined;
      const label = seat ? [seat.rowLabel, seat.seatLabel].join(" ") : target?.id;
      onFocus(label ? { x, y, label } : undefined);
    }));
    if (onMarkers) {
      offs.push(current.onViewportChange(() => {
        if (!disposed) onMarkers(current.projectMarkers());
      }));
    }
    const flushSnapshot = () => {
      snapshotRaf = undefined;
      if (disposed || !onViewport) return;
      const m = current.getViewportMetrics();
      const wb = m.content.worldBounds;
      const sb = m.content.screenBounds;
      const sw = Math.max(1, sb.maxX - sb.minX);
      const sh = Math.max(1, sb.maxY - sb.minY);
      const ww = wb.maxX - wb.minX;
      const wh = wb.maxZ - wb.minZ;
      const rx = wb.minX + ((0 - sb.minX) / sw) * ww;
      const rz = wb.minZ + ((0 - sb.minY) / sh) * wh;
      const rw = (m.screen.width / sw) * ww;
      const rh = (m.screen.height / sh) * wh;
      const seatPx = ww > 0 ? seatPitchMeters * (sw / ww) : 0;
      const rowRail = computeCinemaRowRail(
        current.floorId,
        sb,
        wb,
        m.screen.width,
        m.screen.height,
        seatPx,
      );
      onViewport({
        zoom: m.zoom,
        seatPx,
        rowRail,
        hasCinemaGuide: cinemaGuidesByFloor.has(current.floorId),
        visibleRect: { x: rx, z: rz, w: rw, h: rh },
        worldBounds: {
          minX: wb.minX,
          maxX: wb.maxX,
          minZ: wb.minZ,
          maxZ: wb.maxZ,
        },
      });
    };

    const emitSnapshot = (immediate = false) => {
      if (disposed || !onViewport) return;
      if (immediate) {
        if (snapshotRaf !== undefined) {
          cancelAnimationFrame(snapshotRaf);
          snapshotRaf = undefined;
        }
        flushSnapshot();
        return;
      }
      if (isTweening || snapshotRaf !== undefined) return;
      snapshotRaf = requestAnimationFrame(flushSnapshot);
    };

    if (onZoom || onViewport) {
      let lastZoom = Math.round(current.zoom);
      onZoom?.(lastZoom);
      emitSnapshot(true);
      offs.push(
        current.onViewportChange((vp) => {
          const nextZoom = Math.round(vp.zoom);
          if (onZoom && nextZoom !== lastZoom) {
            lastZoom = nextZoom;
            onZoom(nextZoom);
          }
          emitSnapshot(false);
        }),
      );
    }

    if (onCanvasTap) {
      let downPoint: { x: number; y: number; at: number } | null = null;
      const handlePointerDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        downPoint = { x: e.clientX, y: e.clientY, at: Date.now() };
      };
      const handlePointerUp = (e: PointerEvent) => {
        if (!downPoint) return;
        const dist = Math.hypot(e.clientX - downPoint.x, e.clientY - downPoint.y);
        const elapsed = Date.now() - downPoint.at;
        downPoint = null;
        if (dist <= 6 && elapsed < 400) {
          onCanvasTap({ clientX: e.clientX, clientY: e.clientY });
        }
      };
      host.addEventListener("pointerdown", handlePointerDown, { passive: true });
      host.addEventListener("pointerup", handlePointerUp, { passive: true });
      offs.push(() => {
        host.removeEventListener("pointerdown", handlePointerDown);
        host.removeEventListener("pointerup", handlePointerUp);
      });
    }
    onReady();
  }

  void start().catch((error) => {
    if (disposed) return;
    destroy();
    onFailure(error);
  });

  return {
    update(next: PaintState) {
      const paletteChanged = next.palette !== state.palette;
      const stylesChanged = next.styles !== state.styles;
      state = next;
      render(paletteChanged, stylesChanged);
    },
    fit() {
      isTweening = false;
      viewer?.fit({ durationMs: 240 });
    },
    zoomBy(factor: number) {
      viewer?.scale(factor);
    },
    zoomToAt(
      targetZoomPct: number,
      clientPoint?: { clientX: number; clientY: number },
    ) {
      if (!viewer) return;
      const m = viewer.getViewportMetrics();
      if (m.zoom <= 0 || targetZoomPct <= m.zoom) return;
      const targetScale = m.baseScale * (targetZoomPct / 100);
      const finishTween = () => {
        isTweening = false;
        if (!disposed && viewer) {
          const next = viewer.getViewportMetrics();
          const wb = next.content.worldBounds;
          const sb = next.content.screenBounds;
          const sw = Math.max(1, sb.maxX - sb.minX);
          const sh = Math.max(1, sb.maxY - sb.minY);
          const ww = wb.maxX - wb.minX;
          const wh = wb.maxZ - wb.minZ;
          const seatPxNow = ww > 0 ? seatPitchMeters * (sw / ww) : 0;
          const rowRail = computeCinemaRowRail(
            viewer.floorId,
            sb,
            wb,
            next.screen.width,
            next.screen.height,
            seatPxNow,
          );
          onZoom?.(Math.round(next.zoom));
          onViewport?.({
            zoom: next.zoom,
            seatPx: seatPxNow,
            rowRail,
            hasCinemaGuide: cinemaGuidesByFloor.has(viewer.floorId),
            visibleRect: {
              x: wb.minX + ((0 - sb.minX) / sw) * ww,
              z: wb.minZ + ((0 - sb.minY) / sh) * wh,
              w: (next.screen.width / sw) * ww,
              h: (next.screen.height / sh) * wh,
            },
            worldBounds: {
              minX: wb.minX,
              maxX: wb.maxX,
              minZ: wb.minZ,
              maxZ: wb.maxZ,
            },
          });
        }
      };
      if (clientPoint) {
        const hit = viewer.hitTest(clientPoint);
        if (hit.placeId && viewer.getSeat(hit.placeId)) {
          isTweening = true;
          viewer.focusSeat(hit.placeId, {
            minScale: targetScale,
            durationMs: 240,
            onComplete: finishTween,
            onCancel: () => {
              isTweening = false;
            },
          });
          return;
        }
        const rect = host.getBoundingClientRect();
        const sb = m.content.screenBounds;
        const wb = m.content.worldBounds;
        const sw = Math.max(1, sb.maxX - sb.minX);
        const sh = Math.max(1, sb.maxY - sb.minY);
        const ww = wb.maxX - wb.minX;
        const wh = wb.maxZ - wb.minZ;
        const localX = clientPoint.clientX - rect.left;
        const localY = clientPoint.clientY - rect.top;
        const wx = wb.minX + ((localX - sb.minX) / sw) * ww;
        const wz = wb.minZ + ((localY - sb.minY) / sh) * wh;
        const ratio = m.scale / targetScale;
        const halfW = ((m.availableScreen.width / sw) * ww * ratio) / 2;
        const halfH = ((m.availableScreen.height / sh) * wh * ratio) / 2;
        isTweening = true;
        viewer.focusBounds(
          {
            minX: wx - halfW,
            maxX: wx + halfW,
            minZ: wz - halfH,
            maxZ: wz + halfH,
          },
          {
            padding: 0,
            maxZoom: targetScale,
            durationMs: 240,
            onComplete: finishTween,
            onCancel: () => {
              isTweening = false;
            },
          },
        );
        return;
      }
      viewer.scale(targetZoomPct / m.zoom);
    },
    zoomToSeatSize(
      targetSeatPx: number,
      minZoomPct: number,
      clientPoint?: { clientX: number; clientY: number },
    ) {
      if (!viewer) return;
      const m = viewer.getViewportMetrics();
      const sb = m.content.screenBounds;
      const wb = m.content.worldBounds;
      const sw = Math.max(1, sb.maxX - sb.minX);
      const ww = Math.max(0.1, wb.maxX - wb.minX);
      const currentSeatPx = seatPitchMeters * (sw / ww);
      const desiredZoom =
        currentSeatPx > 0
          ? m.zoom * (targetSeatPx / currentSeatPx)
          : minZoomPct;
      const targetZoomPct = Math.min(4500, Math.max(minZoomPct, desiredZoom));
      this.zoomToAt(targetZoomPct, clientPoint);
    },
    panToWorld(x: number, z: number) {
      viewer?.moveCenter(x, z);
    },
    switchFloor(floorId: string) {
      viewer?.switchFloor(floorId);
    },
    focus(placeId: string) {
      if (!viewer) return;
      if (viewer.getSeat(placeId)) {
        viewer.focusSeat(placeId, { durationMs: 260 });
      } else if (entityIds.has(placeId)) {
        viewer.focusEntity(placeId, { durationMs: 260 });
      }
    },
    destroy,
  };
}
