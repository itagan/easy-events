import type { Show } from "../../../sales";

/**
 * 现场售票处设置折叠面板组件属性定义。
 */
export interface BoxOfficeSettingsProps {
  /** 当前编辑的场次配置对象（就地编辑 `office` 子对象） */
  show: Show;
  /** 是否处于 HTTP 远端服务器模式 */
  remote: boolean;
}
