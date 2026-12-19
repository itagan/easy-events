# Vue 2.7 接入指南

在仓库根目录运行 `npm run dev:vue27`，打开 http://localhost:5181/ 。这个示例使用 Vue 2.7.16 和 Vite 5，演示从宿主面板创建扇形看台、切换画笔、接收选区和座数、撤销重做及重挂画布。重挂只在内存中传递座位图，刷新会重置。完整示例见 [Example.vue](Example.vue)。

## 在其他项目内使用

1. 在本仓库运行 `npm run build:sdk`。从 `packages/venue-renderer/dist/` 复制 `venue-editor.mjs` 和 `venue-editor.d.mts` 到目标项目的同一目录。前者包含 PixiJS（已内置轻量 `CameraContainer`，不再依赖 `pixi-viewport`），后者提供类型。SDK 不打包 Vue，不需要共享 Vue 实例。改动共享包后重新构建。
2. 在已有组件中为画布留出明确尺寸的容器。通过 plan 属性传入接口返回的 Plan。每张图至少提供一个区域和一个价位区。单座 ID 使用排块 ID 及行列索引。
3. 组件挂载后创建实例，卸载前销毁。使用普通变量保存实例，只将统计信息和选区等面板数据转为响应式数据。

```vue
<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { VenueEditor } from './venue-editor.mjs'

const props = defineProps({ plan: { type: Object, required: true } })
const host = ref(null)
const total = ref(0)
let editor
onMounted(async () => {
  editor = new VenueEditor({ container: host.value, data: props.plan })
  const sync = () => { total.value = editor.stats.total }
  editor.on('change', sync)
  sync()
  await editor.ready
})
onBeforeUnmount(() => editor?.destroy())
</script>

<template>
  <section>
    <p>全场 {{ total }} 座</p>
    <div ref="host" style="height: 600px"></div>
  </section>
</template>
```

## 调用约定

| 操作 | 接口 |
| --- | --- |
| 拖动绘排 | `editor.setTool('rows', '弧形')` 或 `editor.setTool('rows', '扇形')` |
| 直接添加 | `editor.createFanSection({rows:5, firstRowSeats:10, angle:90, x:0, y:0})` 返回排块 ID |
| 切换已选排块 | `editor.setLayout('直排')`。先用 select 工具选中单个排块 |
| 选择 | `editor.setTool('select')` 选物体，`editor.setTool('seat')` 选单座。读取 `editor.selection` |
| 价位 | `editor.setZone(id)` 设置画笔价位，`editor.setBrush('整排')` 开始涂刷，`editor.applyZone(id)` 直接赋给当前选区 |
| 视口及历史 | `fit()`、`switchArea(index)`、`cancel()`、`undo()`、`redo()` |
| 事件 | `on('change', fn)` 在提交、撤销、重做或加载后触发。另有 selectionChange、areaChange、toolChange。回调读取实例属性，on 返回退订函数 |
| 保存与重载 | `validate()` 返回错误文本或 undefined。通过后由宿主保存 `exportPlan()` 返回的副本。调用 `load(plan)` 重置历史并加载 |
| 释放 | `destroy()` 释放画布、观察器及订阅。重挂时创建新实例 |

SDK 提供画布与编辑命令。宿主负责工具栏、属性面板、快捷键和存储。示例使用支持 ES 模块和 WebGL 的现代 Chrome，旧版 Webpack 及旧浏览器未验证。
