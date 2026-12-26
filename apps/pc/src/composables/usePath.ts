import { computed, ref, type Ref } from "vue";
import { samplePath, world, local, type Point as PointXY } from "@itagan/venue-engine/geometry";
import { type Block } from "@itagan/venue-engine";
import type { createEditor } from "@itagan/venue-engine/core";

/**
 * 管理自由曲线座位排的路径点编辑、预览采样与提交交互。
 */
export function usePath(
  ed: ReturnType<typeof createEditor>,
  camera: Ref<PointXY & { scale: number }>,
) {
  const draft = ref<{ points: PointXY[]; gap: number; block?: Block }>();
  const hover = ref<PointXY>();
  let drag = -1;
  /**
   * 启动新建路径或编辑已有曲线块路径的草稿会话。
   *
   * @param block 可选的待编辑曲线排块
   */
  function start(block?: Block) {
    drag = -1;
    hover.value = undefined;
    draft.value = {
      block,
      gap: block?.gap ?? 19,
      points:
        block?.path?.map((p) =>
          world(block, { x: block.mirrored ? -p.x : p.x, y: p.y }),
        ) ?? [],
    };
  }
  /**
   * 将指针屏幕坐标换算为当前画布世界坐标。
   *
   * @param e 指针事件对象
   * @returns 世界坐标点
   */
  function position(e: PointerEvent) {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(),
      c = camera.value;
    return {
      x: (e.clientX - r.left - c.x) / c.scale,
      y: (e.clientY - r.top - c.y) / c.scale,
    };
  }
  /**
   * 处理路径草稿状态下鼠标按下以追加控制点。
   *
   * @param e 指针按下事件
   */
  function down(e: PointerEvent) {
    const d = draft.value!;
    const index = (e.target as SVGElement).getAttribute("data-anchor");
    if (index !== null) {
      if (e.button === 2) {
        d.points.splice(Number(index), 1);
        return;
      }
      drag = Number(index);
    } else {
      if (e.button !== 0 || d.points.length >= 64) return;
      drag = d.points.push(position(e)) - 1;
    }
    hover.value = undefined;
    (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
  }
  /**
   * 移动指针时更新当前悬停控制点预览位置。
   *
   * @param e 指针移动事件
   */
  function move(e: PointerEvent) {
    if (drag >= 0) draft.value!.points[drag] = position(e);
    else hover.value = position(e);
  }
  /**
   * 释放指针结束当前控制点拖动。
   */
  function release() {
    drag = -1;
  }
  /**
   * 按指定路径点序列采样并计算座位预览排布。
   *
   * @param points 控制点序列
   * @returns 采样后的座位位置预览
   */
  function evaluate(points: PointXY[]) {
    const d = draft.value!;
    try {
      if (!Number.isInteger(d.gap) || d.gap < 16 || d.gap > 200)
        throw Error("座距须为 16–200 的整数");
      const dots = samplePath(points, d.gap, d.block?.cols);
      const overlap = dots.some((p, i) =>
        dots.slice(0, i).some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 14),
      );
      return { dots, error: overlap ? "座位过近，请拉开控制点" : "" };
    } catch (e) {
      return { dots: [], error: (e as Error).message };
    }
  }
  const result = computed(() => evaluate(draft.value!.points));
  const preview = computed(() => {
    const d = draft.value!;
    return hover.value && !d.block && d.points.length < 64
      ? evaluate([...d.points, hover.value])
      : result.value;
  });
  /**
   * 完成路径编辑并写入或新建对应的曲线座位排块。
   */
  function finish() {
    const d = draft.value;
    if (!d || result.value.error) return;
    const n = d.points.length;
    const b =
      d.block ??
      ed.make(
        "rows",
        d.points.reduce(
          (acc, p) => ({ x: acc.x + p.x / n, y: acc.y + p.y / n }),
          { x: 0, y: 0 },
        ),
      );
    const path = d.points.map((p) => {
      const q = local(b, p);
      return { x: b.mirrored ? -q.x : q.x, y: q.y };
    });
    if (d.block) ed.edit(() => (b.path = path));
    else
      ed.add(
        Object.assign(b, {
          path,
          rows: 1,
          cols: result.value.dots.length,
          gap: d.gap,
          layout: "linear" as const,
          curve: 0,
        }),
      );
    draft.value = undefined;
  }
  /**
   * 处理路径草稿模式下的 Escape / Enter / Backspace 快捷键。
   *
   * @param e 浏览器键盘事件
   * @returns 已消费该事件时返回 true
   */
  function key(e: KeyboardEvent) {
    if (!draft.value) return false;
    if (e.key === "Escape") draft.value = undefined;
    else if (e.key === "Enter") finish();
    else if (e.target instanceof HTMLInputElement) return true;
    else if (e.key === "Backspace") draft.value.points.pop();
    else return true;
    e.preventDefault();
    return true;
  }
  return {
    draft,
    hover,
    result,
    preview,
    start,
    finish,
    down,
    move,
    release,
    key,
  };
}
