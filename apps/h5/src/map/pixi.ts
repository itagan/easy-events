import type { SeatVisualState, VenueDocument } from "@itagan/venue-engine";
import { diffMarkers, migrateVenueDocument, type VenueMarker } from "@itagan/venue-engine/scene";
import type { ProjectedMarker } from "@itagan/venue-engine/profiles";
import type { PaintState, SeatMapHandle } from "./port";

/** 选座页和大场景基准共用的单实例缓存上限，单位为字节。 */
export const seatMapCacheBudget = {
  overviewBytes: 4 * 1024 ** 2,
  rowBytes: 12 * 1024 ** 2,
  stampBytes: 2 * 1024 ** 2,
} as const;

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
): SeatMapHandle {
  type Viewer = ReturnType<typeof import("@itagan/venue-engine/profiles").createSceneViewer>;
  let viewer: Viewer | undefined;
  let offs: Array<() => void> = [];
  let disposed = false;
  let state = initial;
  let appliedStyles: ReadonlyMap<string, string> | undefined;
  let appliedImages: PaintState["underlayImages"];
  let appliedMarkers = new Map<string, VenueMarker>();
  const standing = new Set(
    doc.entities.filter((e) => e.kind === "standing").map((e) => e.id),
  );
  const entityIds = new Set(doc.entities.map((e) => e.id));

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
   * 计算前后两帧席位样式映射的增量差异补丁。
   *
   * @param prev 上一帧样式映射
   * @param next 当前帧样式映射
   * @returns 增量补丁数组
   */
  function diffStyles(
    prev: ReadonlyMap<string, string>,
    next: ReadonlyMap<string, string>,
  ): Array<[string, SeatVisualState | null]> {
    const changes: Array<[string, SeatVisualState | null]> = [];
    for (const [id, colorKey] of next) {
      if (prev.get(id) !== colorKey) {
        changes.push([id, { colorKey }]);
      }
    }
    for (const id of prev.keys()) {
      if (!next.has(id)) {
        changes.push([id, null]);
      }
    }
    return changes;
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
    if (stylesChanged) {
      if (!appliedStyles) {
        v.setSeatStates(toVisualStates(state.styles));
      } else {
        const changes = diffStyles(appliedStyles, state.styles);
        if (changes.length > 0) {
          v.patchSeatStates(changes);
        }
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
    const changes = diffMarkers(appliedMarkers, next);
    if (changes.length) {
      v.patchMarkers(changes);
      v.select(nextSelected);
      appliedMarkers = next;
    }
  }

  /**
   * 卸载所有事件监听并销毁查看器实例。
   */
  function destroy() {
    if (disposed) return;
    disposed = true;
    for (const off of offs) off();
    offs = [];
    appliedMarkers.clear();
    onMarkers?.([]);
    viewer?.destroy();
    viewer = undefined;
  }

  /**
   * 异步加载查看器模块、执行 Schema 迁移、挂载画布并绑定交互与压测回调。
   */
  async function start() {
    const { createSceneViewer } = await import("@itagan/venue-engine/profiles");
    if (disposed) return;
    const normalized = migrateVenueDocument(doc);
    const current: Viewer = createSceneViewer(normalized, {
      preset: "performance",
      renderProfile: "auto",
      cacheBudget: seatMapCacheBudget,
      input: { focusable: t => t.kind !== "entity" || standing.has(t.id) },
      markers: { labelMode: onMarkers ? "external" : "canvas" },
      onTexturePressure() {
        current.trimCaches();
      },
      isSelectableArea: (entity) => entity.kind === "standing",
      labels: {
        companion: "伴",
        emptyBlock: "空",
        standingCapacity: (name, capacity) => `${name} · ${capacity} 人`,
        canvasAriaLabel: "演出选座画布",
      },
    });
    viewer = current;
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
    if (onZoom) {
      let lastZoom = Math.round(current.zoom);
      onZoom(lastZoom);
      offs.push(
        current.onViewportChange((vp) => {
          const nextZoom = Math.round(vp.zoom);
          if (nextZoom !== lastZoom) {
            lastZoom = nextZoom;
            onZoom(nextZoom);
          }
        }),
      );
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
      viewer?.fit();
    },
    zoomBy(factor: number) {
      viewer?.scale(factor);
    },
    switchFloor(floorId: string) {
      viewer?.switchFloor(floorId);
    },
    focus(placeId: string) {
      if (!viewer) return;
      if (viewer.getSeat(placeId)) {
        viewer.focusSeat(placeId);
      } else if (entityIds.has(placeId)) {
        viewer.focusEntity(placeId);
      }
    },
    destroy,
  };
}
