# EasyEvents 前端编码与组件组织规范

本文档约束 `easy-events` 仓库内所有前端应用（`@ep/pc`、`@ep/h5` 及后续前端子包）的目录结构、组件命名、职责拆分与注释风格，供人类开发者与各类 AI 编码 Agent 共同遵守。

## 1. 组件文件夹与命名规范

- **大驼峰文件夹 + 同名 SFC**：所有业务组件与页面统一采用 `AaBb/AaBb.vue` 结构，例如：
  - `components/EditorTopbarLayout/EditorTopbarLayout.vue`
  - `components/H5ExportDialog/H5ExportDialog.vue`
  - `pages/Seats/Seats.vue`
  - 应用根入口（`src/App.vue`、`src/Root.vue`）保留在 `src/` 根目录。
- **语义后缀**：
  - **布局组件**统一以 `Layout` 结尾（如 `EditorTopbarLayout`、`EditorToolbarLayout`）。
  - **弹窗/对话框组件**统一以 `Dialog` 结尾（如 `EditorDialog`、`H5ExportDialog`、`RingBuilderDialog`）。
- **大组件自建 `components/`**：
  - 大型组件或页面允许在自身目录下维护 `components/ChildName/ChildName.vue` 子目录。
  - 子组件**自管 `<style scoped lang="less">` 样式**（PC 与 H5 均已安装 Less），避免把子组件样式泄漏到父组件中；对 Element Plus `append-to-body` 弹层或跨组件结构优先使用 `:global(...)` / `:deep(...)` 精准限定作用域。
  - 若子组件在两个及以上同级或上层组件间共用，向上抽取到最近的公共 `components/` 目录。

## 2. 组件目录内职责文件拆分（单数命名）

组件目录内按实际需要就近创建以下单数命名文件（**有内容才建，禁止空占位文件**）：

| 文件名 | 职责 | 示例 |
|---|---|---|
| `AaBb.vue` | 组件视图与编排逻辑（推荐 Vue 3 `<script setup lang="ts">` + 组合式风格） | `RingBuilderDialog.vue` |
| `type.ts` | 组件 `Props` / `Emits` 接口与就近局部类型 | `EditorDialogProps`、`ToolbarItem` |
| `constant.ts` | 纯不可变常量、键名、阈值、文案映射表 | `RING_SHAPES`、`RING_SHAPE_LABELS`、`TOOLBAR_ICONS` |
| `enum.ts` | 业务枚举定义（如存在独立枚举） | `SeatStatusEnum` |
| `config.ts` | 声明式结构配置、菜单/表单描述、默认参数工厂 | `buildToolbarItems()`、`createDefaultRingOptions()` |
| `schema.ts` | 运行时校验规则（JSON Schema / Ajv 等） | 导入导出校验 Schema |
| `useAaBb.ts` | 仅该组件使用的局部组合式状态与动作 | `useSeatsView.ts` |

- **公共向上抽取**：多个组件共用的组合式逻辑放入 `src/composables/useXxx.ts`；公共纯函数放入 `src/utils/`；公共常量/配置集合目录可使用复数（如 `src/constants/`、`src/config/`）。
- **数据与存储边界**：禁止在页面或组件中直接访问 `localStorage` / `sessionStorage` / `navigator.locks` 或具体 Mock 实现，统一收口到 `src/data/`（PC 由 `tests/data.mjs` 自动校验）。

## 3. 组合式风格与拆分原则

- 新增或重构组件统一使用 Vue 3 `<script setup lang="ts">` 与 Composition API。
- 当单个 SFC 出现多块独立职责（如导出弹窗、快捷键监听、顶部工具栏、独立弹层表格）或体量明显膨胀时，优先按职责拆分为：
  1. 独立子组件（视图 + 自管样式）；
  2. 独立 composable（状态 + 副作用 + 生命周期清理）；
  3. 独立 `constant.ts` / `config.ts` / `type.ts`。
- 重构时严格保持现有 `aria-label`、`data-testid`、键盘快捷键及外部契约兼容，确保现有测试回归零退化。

## 4. 代码注释风格规范

- **统一使用多行注释风格**（`/** ... */` JSDoc 块注释），新增和重构代码避免使用 `//` 单行注释解释函数、接口与重要状态。
- **函数与方法必注**：每个函数、方法、composable、工厂函数必须提供多行注释，说明用途，必要时补充 `@param` 与 `@returns`。
- **类型与字段**：`type.ts` 中的接口、枚举及关键字段应使用多行注释说明含义。
- **变量与常量**：重要的 `ref`、`computed`、`const` 配置、状态标记及非显而易见的局部变量应提供简明的多行注释。

## 5. 示例目录结构

```text
apps/pc/src/
  App.vue
  Root.vue
  components/
    EditorDialog/
      EditorDialog.vue
      type.ts
    EditorToolbarLayout/
      EditorToolbarLayout.vue
      config.ts
      constant.ts
      type.ts
    EditorTopbarLayout/
      EditorTopbarLayout.vue
      type.ts
    RingBuilderDialog/
      RingBuilderDialog.vue
      config.ts
      constant.ts
  composables/
    useEditorShortcuts.ts
    useH5Export.ts
    usePath.ts
  utils/
    confirm.ts
  tickets/
    Buyer/
      Buyer.vue
      components/
        PriceSheet/
          PriceSheet.vue
          type.ts
```

## 6. 提交前自检清单

- [ ] 组件目录与 SFC 均为大驼峰 `AaBb/AaBb.vue`，布局组件以 `Layout` 结尾，弹窗组件以 `Dialog` 结尾。
- [ ] 组件内拆分文件采用单数命名（`type.ts` / `constant.ts` / `enum.ts` / `config.ts` / `schema.ts`），无空文件。
- [ ] 大组件内部子组件放在自身 `components/` 并自管 `<style scoped lang="less">`，共用部分已上提。
- [ ] 新增/修改的函数、方法及重要变量均使用 `/** ... */` 多行注释。
- [ ] 已运行 `npm run verify`（或受影响模块对应的 `typecheck`、`test:docs`、`test:pc` / `test:h5`）。
