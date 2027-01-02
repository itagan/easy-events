import { getSeatPitchStats, type SeatVisualState, type VenueDocument } from "@itagan/venue-engine";
import { createSceneSync, diffSeatStates, migrateVenueDocument, type VenueMarker } from "@itagan/venue-engine/scene";
import type { ProjectedMarker } from "@itagan/venue-engine/profiles";
import { resolveFloorEnvelopeConfig } from "@ep/scenarios/envelope";
import {
  collectCinemaGuidesByFloor,
  createDisabledSeatTheme,
  drawCinemaGuideLayer,
  drawFloorEnvelopeLayer,
  type CinemaGuideVisualDefaults,
  type DashedPolygonDrawer,
  type OverlayGraphics,
} from "@ep/scenarios/overlays";
import { createViewerLabels } from "../../../../config/viewer-budget";
import { resolveDisabledSeatColor } from "../../../../config/seat-status";
import {
  createSeatSkinHooks,
  getSeatSelectionTheme,
  resolveSeatSkin,
} from "./seatSkins";
import {
  buildInitialSeatOverlays,
  buildSeatOverlayIndex,
  computeSeatOverlayDiff,
  type SeatOverlayIndex,
} from "./overlays";
import { buildViewportSnapshot, computeBoundsForZoomAt } from "./viewport";
import type { PaintState, SeatMapHandle, ViewportSnapshot } from "./port";

/** H5 选座端影院银幕中轴与黄金观影区引导层默认配色与线宽 */
const H5_CINEMA_GUIDE_DEFAULTS: CinemaGuideVisualDefaults = {
  axisColor: "#94a3b8",
  axisWidth: 1.2,
  axisAlpha: 0.55,
  axisDashPx: 6,
  axisGapPx: 5,
  zoneFill: "#f43f5e",
  zoneFillAlpha: 0.035,
  zoneStroke: "#f43f5e",
  zoneStrokeWidth: 1.4,
  zoneStrokeAlpha: 0.62,
  zoneDashPx: 7,
  zoneGapPx: 5,
};

/**
 * 从当前调色板中提取物理禁用席位主题色。
 *
 * @param palette 查看器调色板条目
 * @returns 合法的六位十六进制颜色字符串
 */
function resolveDisabledThemeColor(
  palette: readonly { id: string; color: string }[],
): string {
  return resolveDisabledSeatColor(
    palette.find((entry) => entry.id === "__disabled")?.color,
  );
}

/**
 * 在指定 DOM 容器上挂载 H5 PixiJS 座位图查看器（自适应渲染档位 + Schema v2 迁移）。
 *
 * @param host 画布挂载容器 DOM 元素
 * @param doc 场馆渲染文档
 * @param initial 初始调色板与着色状态
 * @param onPlace 席位/站区点击选中回调
 * @param onReady 查看器就绪回调
 * @param onFailure WebGL 失败或上下文丢失降级回调
 * @param onZoom 缩放百分比变更回调
 * @param onMarkers 外部选区编号标记投影回调
 * @param onFocus 键盘长按焦点提示回调
 * @param onViewport 视口快照与固定排号条同步回调
 * @param onCanvasTap 画布轻点坐标回调（用于一次点击自动放大）
 * @returns 查看器控制句柄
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
  let appliedDisabledColor: string | undefined;
  let appliedSeatShape: "rounded-rect" | "circle" | undefined;
  let appliedSeatSelection: ReturnType<typeof getSeatSelectionTheme>;
  /** 缓存已同步的耦合席位集合引用，避免选座与库存更新时反复全量扫描 doc.seats */
  let appliedCoupleSeatIds: PaintState["coupleSeatIds"];
  /** 标记 seatOverlays 是否已完成首次全量同步 */
  let overlaysSynced = false;
  /** 已实际写入 overlay 的情侣席位 ID（不含备注席与禁用席），用于增量 patch 差分 */
  let appliedCoupleOverlayIds = new Set<string>();
  /** 延迟构建的非禁用备注席位与禁用席位索引（attachMap 生命周期内 doc 固定） */
  let seatOverlayIndex: SeatOverlayIndex | undefined;
  let isTweening = false;
  let snapshotRaf: number | undefined;
  const standing = new Set(
    doc.entities.filter((e) => e.kind === "standing").map((e) => e.id),
  );
  let cinemaGuidesByFloor = new Map<string, ReturnType<typeof collectCinemaGuidesByFloor> extends Map<string, infer V> ? V : never>();
  const entityIds = new Set(doc.entities.map((e) => e.id));
  /** 仅在挂载时计算一次全场最小同行座距，作为无命中席位与 projectRowRail 的回退值 */
  const seatPitchStats = getSeatPitchStats(doc);
  const seatPitchMeters =
    seatPitchStats && seatPitchStats.min > 0.1 ? seatPitchStats.min : 0.95;

  /**
   * 将颜色键映射表转换为 SDK 所需的 `SeatVisualState` 映射。
   */
  function toVisualStates(styles: ReadonlyMap<string, string>) {
    const next = new Map<string, SeatVisualState>();
    for (const [id, colorKey] of styles) {
      next.set(id, { colorKey });
    }
    return next;
  }

  /**
   * 根据当前查看器状态生成 HUD 所需的 `ViewportSnapshot`（含影院排号条投影）。
   */
  function snapshotFor(current: Viewer): ViewportSnapshot {
    const hasCinemaGuide =
      state.sceneMode === "cinema" || cinemaGuidesByFloor.has(current.floorId);
    const rowRail = hasCinemaGuide
      ? current.projectRowRail({
          anchor: "viewport-left",
          floorId: current.floorId,
          seatPitchMeters,
          minHeight: 14,
          maxHeight: 48,
          minGapPx: 2,
        })
      : [];
    return buildViewportSnapshot(
      current.getViewportMetrics(),
      seatPitchMeters,
      cinemaGuidesByFloor.has(current.floorId),
      rowRail,
    );
  }

  /**
   * 根据变更标志向查看器同步调色板、席位状态补丁、选区编号标记与角标覆盖层。
   */
  function render(paletteChanged: boolean, stylesChanged: boolean) {
    const v = viewer;
    if (!v || disposed) return;
    v.setLayerVisible("underlay", !state.hideUnderlay);
    if (state.underlayImages !== appliedImages) {
      v.setUnderlayImages(state.underlayImages ?? new Map());
      appliedImages = state.underlayImages;
    }
    if (paletteChanged) {
      v.setPalette(state.palette);
      const nextDisabledColor = resolveDisabledThemeColor(state.palette);
      if (nextDisabledColor !== appliedDisabledColor) {
        appliedDisabledColor = nextDisabledColor;
        v.setTheme(
          createDisabledSeatTheme(nextDisabledColor, {
            seatNumberRotation: "seat",
            seatShape: appliedSeatShape,
            seatSelection: appliedSeatSelection,
          }),
        );
      }
    }
    if (stylesChanged && (appliedStyles !== state.styles || !sceneSync?.seatStates.size)) {
      if (!appliedStyles || !sceneSync?.seatStates.size) {
        sceneSync?.seatStates.update(toVisualStates(state.styles));
      } else {
        const prev = appliedStyles;
        const changes = diffSeatStates(prev, state.styles, {
          getState: (id) => {
            const colorKey = prev.get(id);
            return colorKey === undefined ? undefined : { colorKey };
          },
        });
        sceneSync.seatStates.patch(changes);
      }
      appliedStyles = state.styles;
    }
    const nextSelected = state.selected.filter((id) => !!v.getSeat(id));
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
    if (
      sceneSync?.seatOverlays &&
      (!overlaysSynced || state.coupleSeatIds !== appliedCoupleSeatIds)
    ) {
      if (!seatOverlayIndex) {
        seatOverlayIndex = buildSeatOverlayIndex(doc.seats);
      }
      const hasSeat = (id: string) => !!v.getSeat(id);
      if (!overlaysSynced) {
        const init = buildInitialSeatOverlays(
          seatOverlayIndex,
          state.coupleSeatIds,
          hasSeat,
        );
        sceneSync.seatOverlays.update(init.overlays);
        appliedCoupleOverlayIds = init.nextCoupleOverlayIds;
        overlaysSynced = true;
      } else {
        const diff = computeSeatOverlayDiff(
          seatOverlayIndex,
          appliedCoupleOverlayIds,
          state.coupleSeatIds,
          hasSeat,
        );
        if (diff.delta.size > 0) {
          sceneSync.seatOverlays.patch(diff.delta);
        }
        appliedCoupleOverlayIds = diff.nextCoupleOverlayIds;
      }
      appliedCoupleSeatIds = state.coupleSeatIds;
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
   * 异步加载查看器模块、执行 Schema 迁移、注册共享叠加层并绑定交互回调。
   */
  async function start() {
    const [{ createSceneViewer, drawDashedPolygon }, { Graphics }] = await Promise.all([
      import("@itagan/venue-engine/profiles"),
      import("pixi.js"),
    ]);
    if (disposed) return;
    const normalized = migrateVenueDocument(doc);
    cinemaGuidesByFloor = collectCinemaGuidesByFloor(normalized, state.sceneMode);

    const seatNumberEnv = import.meta.env.VITE_H5_SEAT_NUMBERS;
    const seatLabelPolicy =
      seatNumberEnv === "auto"
        ? "auto"
        : seatNumberEnv === "never" || seatNumberEnv === "off"
          ? "never"
          : "settle";
    const isCinemaVenue =
      state.sceneMode === "cinema" || cinemaGuidesByFloor.size > 0;
    const hideRowLabels =
      isCinemaVenue ||
      state.sceneMode === "concert" ||
      state.sceneMode === "theater";
    const seatSkin = resolveSeatSkin(
      isCinemaVenue ? "cinema" : state.sceneMode,
      undefined,
      normalized.seats.length,
    );
    const seatShape = seatSkin === "circle" ? "circle" : undefined;
    appliedSeatShape = seatShape;
    const seatSelection = getSeatSelectionTheme(seatSkin);
    appliedSeatSelection = seatSelection;
    const renderHooks = createSeatSkinHooks(seatSkin);
    const initialDisabledColor = resolveDisabledThemeColor(state.palette);
    appliedDisabledColor = initialDisabledColor;
    const current: Viewer = createSceneViewer(normalized, {
      profile: "compact",
      renderProfile: "auto",
      maxResolution: Math.min(2, Math.max(1, window.devicePixelRatio || 1)),
      minHitRadiusPx: 12,
      renderHooks,
      theme: createDisabledSeatTheme(initialDisabledColor, {
        seatNumberRotation: "seat",
        seatShape,
        seatSelection,
      }),
      lod: {
        deferDetailDuringTransition: true,
        seatLabelPolicy,
        detailLabelMinScale: 1.65,
        showRowLabels: !hideRowLabels,
      },
      input: { focusable: (t) => t.kind !== "entity" || standing.has(t.id) },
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

    const rawEnv = (
      normalized as typeof normalized & {
        floorEnvelope?: {
          enabled?: boolean;
          paddingM?: number;
          cornerRadiusM?: number;
          fill?: string;
          stroke?: string;
          strokeWidth?: number;
        };
      }
    ).floorEnvelope;
    const defaultEnvelopeEnabled =
      state.sceneMode === "concert" || state.sceneMode === "theater";
    const envConfig = resolveFloorEnvelopeConfig(
      rawEnv ?? (defaultEnvelopeEnabled ? { enabled: true } : undefined),
    );
    if (envConfig.enabled) {
      type PixiGraphics = InstanceType<typeof Graphics>;
      let envGfx: PixiGraphics | undefined;
      current.registerLayer("floor-envelope", {
        before: "venue",
        draw(container, frame) {
          if (!envGfx || envGfx.destroyed) {
            envGfx = new Graphics();
            container.addChild(envGfx);
          }
          const pts = normalized.seats
            .filter((s) => s.floorId === frame.floorId)
            .map((s) => ({ x: s.position.x, z: s.position.z }));
          drawFloorEnvelopeLayer(
            envGfx as unknown as OverlayGraphics,
            frame,
            pts,
            envConfig,
          );
        },
      });
    }

    if (cinemaGuidesByFloor.size > 0) {
      type PixiGraphics = InstanceType<typeof Graphics>;
      let guideGfx: PixiGraphics | undefined;
      current.registerLayer("cinema-guides", {
        before: "venue",
        draw(container, frame) {
          if (!guideGfx || guideGfx.destroyed) {
            guideGfx = new Graphics();
            container.addChild(guideGfx);
          }
          drawCinemaGuideLayer(
            guideGfx as unknown as OverlayGraphics,
            frame,
            cinemaGuidesByFloor.get(frame.floorId),
            drawDashedPolygon as unknown as DashedPolygonDrawer,
            H5_CINEMA_GUIDE_DEFAULTS,
          );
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
    offs.push(
      current.onInteraction("longPress", ({ target }) => {
        const anchor = target?.kind === "marker" ? target.anchor : target;
        if (anchor?.kind === "seat") current.focusSeat(anchor.id);
      }),
    );
    if (onFocus) {
      offs.push(
        current.onInteraction("focus", ({ x, y, target }) => {
          const anchor = target?.kind === "marker" ? target.anchor : target;
          const seat = anchor?.kind === "seat" ? current.getSeat(anchor.id) : undefined;
          const label = seat ? [seat.rowLabel, seat.seatLabel].join(" ") : target?.id;
          onFocus(label ? { x, y, label } : undefined);
        }),
      );
    }
    if (onMarkers) {
      offs.push(
        current.onViewportChange(() => {
          if (!disposed) onMarkers(current.projectMarkers());
        }),
      );
    }

    const flushSnapshot = () => {
      snapshotRaf = undefined;
      if (disposed || !onViewport) return;
      onViewport(snapshotFor(current));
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
          const snap = snapshotFor(viewer);
          onZoom?.(Math.round(snap.zoom));
          onViewport?.(snap);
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
        const bounds = computeBoundsForZoomAt(
          m,
          host.getBoundingClientRect(),
          clientPoint,
          targetScale,
        );
        isTweening = true;
        viewer.focusBounds(bounds, {
          padding: 0,
          maxZoom: targetScale,
          durationMs: 240,
          onComplete: finishTween,
          onCancel: () => {
            isTweening = false;
          },
        });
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
      const hitSeatId = clientPoint ? viewer.hitTest(clientPoint).placeId : undefined;
      const localPitchMeters =
        (hitSeatId && viewer.getSeatPitchMeters(hitSeatId)) || seatPitchMeters;
      const currentSeatPx = localPitchMeters * (sw / ww);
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
