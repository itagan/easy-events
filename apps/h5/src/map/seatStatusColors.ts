/**
 * H5 选座画布中"已售出"与"不可售"座位的状态色约定。
 * 皮肤钩子（`seatSkins.ts`）据此区分两类灰态座位，调色板（`useBuyer.ts`）复用同一常量，避免两处漂移。
 */

/** 已售出座位调色板色（`__sold`）：渲染为实心浅灰椅 */
export const SEAT_SOLD_COLOR = "#d1d5db";

/** 暂不可售座位调色板色（`__reserved`：预留/不可用）：渲染为空心灰椅并带斜杠 */
export const SEAT_RESERVED_COLOR = "#9ca3af";
