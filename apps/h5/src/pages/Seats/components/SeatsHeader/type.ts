/**
 * 选座页顶部导航栏组件属性定义。
 */
export interface SeatsHeaderProps {
  /** 演出标题 */
  title: string;
  /** 场次名称 */
  sessionName: string;
  /** 当前是否处于离线状态 */
  isOffline: boolean;
  /** SSE 实时连接是否已建立 */
  sseConnected: boolean;
  /** 是否显示模拟被抢按钮（mock 模式且已选座） */
  canSimClaim: boolean;
  /** 当前是否处于列表降级模式 */
  fallbackListMode: boolean;
}

/**
 * 选座页顶部导航栏组件事件定义。
 */
export interface SeatsHeaderEmits {
  /** 返回演出详情页 */
  (event: "back"): void;
  /** 模拟座位被抢 */
  (event: "simClaim"): void;
  /** 打开切场弹窗 */
  (event: "switchSession"): void;
  /** 切换图面 / 列表模式 */
  (event: "toggleListMode"): void;
}
