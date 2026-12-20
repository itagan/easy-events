import type { SeatVisualState, VenueDocument } from "@itagan/venue-engine";
import { migrateVenueDocument } from "@itagan/venue-engine/scene";
import type { PaintState, SeatMapHandle } from "./port";

export function attachMap(
  host: HTMLElement,
  doc: VenueDocument,
  initial: PaintState,
  onPlace: (id: string) => void,
  onReady: () => void,
  onFailure: (error: unknown) => void,
  onZoom?: (zoom: number) => void,
): SeatMapHandle {
  type Viewer = ReturnType<typeof import("@itagan/venue-engine/viewer").createPixiViewer>;
  let viewer: Viewer | undefined;
  let offs: Array<() => void> = [];
  let disposed = false;
  let state = initial;
  let appliedStyles: ReadonlyMap<string, string> | undefined;
  let appliedSelectedKey = "";
  const standing = new Set(
    doc.entities.filter((e) => e.kind === "standing").map((e) => e.id),
  );
  const entityIds = new Set(doc.entities.map((e) => e.id));

  function toVisualStates(styles: ReadonlyMap<string, string>) {
    const next = new Map<string, SeatVisualState>();
    for (const [id, colorKey] of styles) {
      next.set(id, { colorKey });
    }
    return next;
  }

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

  function render(paletteChanged: boolean, stylesChanged: boolean) {
    const v = viewer;
    if (!v || disposed) return;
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
    const selKey = nextSelected.join(",");
    if (selKey !== appliedSelectedKey) {
      appliedSelectedKey = selKey;
      v.select(nextSelected);
    }
  }

  function destroy() {
    if (disposed) return;
    disposed = true;
    for (const off of offs) off();
    offs = [];
    viewer?.destroy();
    viewer = undefined;
  }

  async function start() {
    const { createPixiViewer } = await import("@itagan/venue-engine/viewer");
    if (disposed) return;
    const normalized = migrateVenueDocument(doc);
    const current: Viewer = createPixiViewer(normalized, {
      renderProfile: "compact",
      textureWarningBytes: 24 * 1024 * 1024,
      onTexturePressure() {
        current.trimCaches();
      },
      isSelectableArea: (entity) => entity.kind === "standing",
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
