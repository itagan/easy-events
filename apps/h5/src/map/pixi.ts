import type { SeatVisualState, VenueDocument } from "@ep/venue-sdk";
import type { PaintState, SeatMapHandle } from "./port";

export function attachMap(
  host: HTMLElement,
  doc: VenueDocument,
  initial: PaintState,
  onPlace: (id: string) => void,
  onReady: () => void,
  onFailure: (error: unknown) => void,
): SeatMapHandle {
  type Viewer = ReturnType<typeof import("@ep/venue-sdk/viewer").createPixiViewer>;
  let viewer: Viewer | undefined;
  let offs: Array<() => void> = [];
  let disposed = false;
  let state = initial;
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

  function render(paletteChanged: boolean, stylesChanged: boolean) {
    const v = viewer;
    if (!v || disposed) return;
    if (paletteChanged) {
      v.setPalette(state.palette);
    }
    if (stylesChanged) {
      v.setSeatStates(toVisualStates(state.styles));
    }
    v.select(state.selected.filter((id) => !!v.getSeat(id)));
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
    const { createPixiViewer } = await import("@ep/venue-sdk/viewer");
    if (disposed) return;
    const current = createPixiViewer(doc);
    viewer = current;
    offs.push(
      current.onContextLost(() => {
        if (disposed) return;
        destroy();
        onFailure(new Error("WebGL 上下文丢失，已自动切换至列表选座"));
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
