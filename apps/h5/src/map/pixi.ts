import type { SeatVisualState, VenueDocument } from "@itagan/venue-engine";
import { migrateVenueDocument } from "@itagan/venue-engine/scene";
import type { ProjectedMarker } from "@itagan/venue-engine/profiles";
import type { PaintState, SeatMapHandle } from "./port";

/**
 * 在指定 DOM 容器上挂载 H5 PixiJS 座位图查看器（compact 模式 + Schema v2 迁移）。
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
): SeatMapHandle {
  type Viewer = ReturnType<typeof import("@itagan/venue-engine/profiles").createSceneViewer>;
  let viewer: Viewer | undefined;
  let offs: Array<() => void> = [];
  let disposed = false;
  let state = initial;
  let appliedStyles: ReadonlyMap<string, string> | undefined;
  let appliedImages: PaintState["underlayImages"];
  let appliedSelectedKey = "";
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
    const selKey = JSON.stringify(nextSelected);
    if (selKey !== appliedSelectedKey) {
      appliedSelectedKey = selKey;
      v.select(nextSelected);
      /**
       * 序号始终对应购物车的座位顺序。只投影已选座位，站区继续按数量购买。
       */
      v.setMarkers(nextSelected.map((id, index) => ({
        id: "selection:" + id,
        anchor: { kind: "seat", id },
        label: String(index + 1),
        style: "selection",
        priority: -index,
      })));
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
      current.onPick((id) => {
        if (!disposed && (current.getSeat(id) || standing.has(id))) {
          onPlace(id);
        }
      }),
    );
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
