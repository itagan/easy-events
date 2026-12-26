/**
 * 模拟实名观演人信息条目。
 */
export interface MockAttendee {
  /** 观演人唯一标识 */
  id: string;
  /** 脱敏后的观演人姓名 */
  name: string;
  /** 脱敏后的证件号 */
  idNo: string;
}
