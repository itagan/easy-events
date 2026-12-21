/** H5 本地开发服务绑定的回环地址。 */
export const H5_DEV_HOST = "127.0.0.1";

/** H5 本地开发端口，由 Vite 和 PC 导出弹窗共同读取。 */
export const H5_DEV_PORT = 5181;

/** PC 导出默认指向 H5 本地开发服务。 */
export const DEFAULT_H5_ORIGIN = `http://${H5_DEV_HOST}:${H5_DEV_PORT}`;
