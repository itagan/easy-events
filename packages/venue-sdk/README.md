# @ep/venue-sdk

内部 ESM 包，提供独立类型声明。根入口可用于 Node 或浏览器，不加载 DOM、Vue 或 PixiJS。浏览器端在容器可用后按需导入编辑或查看入口。

```ts
import { createViewer, toVenueDocument, type Plan, type VenueDocument } from "@ep/venue-sdk"

export async function show(container: HTMLElement, document: VenueDocument) {
  const { createPixiViewer } = await import("@ep/venue-sdk/viewer")
  const viewer = createPixiViewer(document)
  await viewer.mount(container)
  return viewer
}

export async function edit(container: HTMLElement, data: Plan) {
  const { VenueEditor } = await import("@ep/venue-sdk/editor")
  const editor = new VenueEditor({ container, data })
  await editor.ready
  return editor
}

export function query(plan: Plan) {
  return createViewer(toVenueDocument(plan))
}
```

编辑保存用 `editor.exportPlan()`，跨端查询用 `editor.exportDocument()`。只读查询可用 `getSeat(id)`、`select(ids)`、`focusSeat(id)`。浏览器调用 `viewer.pick(pointerEvent)` 获得座位或站区 ID，由宿主判断可选性。离开页面调用 `destroy()`。同一容器切换模式时先销毁旧实例。版本 0.1 仍为内部验证，暂未发布。

旧调用方改用 `show(container, toVenueDocument(plan))`。已有快照的应用直接传入 VenueDocument，无需引入编辑器。Viewer 支持旧版 v1 快照的缺省样式。

```ts
import { local, world } from "@ep/venue-sdk/geometry"
import { block, seats } from "@ep/venue-sdk/layout"

const rows = block("rows", "A", 10, 20, "main", { rows: 3, cols: 8 })
const point = world(rows, seats(rows)[0])
const localPoint = local(rows, point)
```

以上两个入口可在 Node 22 和浏览器使用。创建排块需要 crypto.randomUUID。
