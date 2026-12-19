import { ElMessageBox } from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/message-box/style/css";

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
