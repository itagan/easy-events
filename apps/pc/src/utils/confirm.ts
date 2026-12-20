import { ElMessageBox } from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/message-box/style/css";

/**
 * 弹出统一风格的 Element Plus 确认对话框并返回用户是否点击确认。
 */
export async function confirmAction(
  message: string,
  title = "请确认",
  options: {
    confirmText?: string;
    cancelText?: string;
    type?: "warning" | "info";
  } = {},
): Promise<boolean> {
  try {
    await ElMessageBox.confirm(message, title, {
      confirmButtonText: options.confirmText ?? "确定",
      cancelButtonText: options.cancelText ?? "取消",
      type: options.type ?? "warning",
      distinguishCancelAndClose: true,
    });
    return true;
  } catch {
    return false;
  }
}
