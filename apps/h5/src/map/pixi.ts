import type { VenueDocument } from "@ep/venue-sdk";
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
  let off: (() => void) | undefined;
  let canvasEl: HTMLCanvasElement | null = null;
  let disposed = false;
  let state = initial;
  const standing = new Set(
    doc.entities.filter((e) => e.kind === "standing").map((e) => e.id),
  );

  function handleContextLost(e: Event) {
    e.preventDefault();
    if (disposed) return;
    destroy();
    onFailure(new Error("WebGL 上下文丢失，已自动切换至列表选座"));
  }

  function render(stylesChanged: boolean) {
    const v = viewer;
    if (!v || disposed) return;
    if (stylesChanged) {
      const { palette, styles } = state;
      v.setStyles(palette, (id, base) => styles.get(id) ?? base);
    }
    v.select(state.selected.filter((id) => !!v.getSeat(id)));
  }

  function destroy() {
    if (disposed) return;
    disposed = true;
    if (canvasEl) {
      canvasEl.removeEventListener("webglcontextlost", handleContextLost);
      canvasEl = null;
    }
    off?.();
    off = undefined;
    viewer?.destroy();
    viewer = undefined;
  }

  async function start() {
    const { createPixiViewer } = await import("@ep/venue-sdk/viewer");
    if (disposed) return;
    const current = createPixiViewer(doc);
    viewer = current;
    await current.mount(host);
    if (disposed) {
      current.destroy();
      return;
    }
    canvasEl = host.querySelector("canvas");
    if (canvasEl) {
      canvasEl.addEventListener("webglcontextlost", handleContextLost);
    }
    render(true);
    off = current.onPick((id) => {
      if (!disposed && (current.getSeat(id) || standing.has(id))) {
        onPlace(id);
      }
    });
    onReady();
  }

  void start().catch((error) => {
    if (disposed) return;
    destroy();
    onFailure(error);
  });

  return {
    update(next: PaintState) {
      const changed =
        next.styles !== state.styles || next.palette !== state.palette;
      state = next;
      render(changed);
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
      }
    },
    destroy,
  };
}
