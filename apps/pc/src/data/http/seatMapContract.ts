import {
  toVenueDocument,
  type Block,
  type Plan,
} from "@itagan/venue-engine";
import type { PointXY } from "@itagan/venue-engine/geometry";

/** 区域类型（派生自 `Plan`） */
type PlanArea = Plan["areas"][number];
/** 价格带类型（派生自 `Plan`） */
type PlanBand = Plan["bands"][number];
/** 区块类型枚举（派生自 `Block`） */
type BlockKind = Block["kind"];
/** 单座覆盖属性类型（派生自 `Block`） */
type SeatOverride = Block["overrides"][string];

/**
 * 座位图保存与回显接口的图主体业务元数据。
 */
export interface SeatMapMeta {
  /** 座位图主键（编辑或回显时存在） */
  id?: string | number;
  /** 主办方 ID（必填，用于归属与权限校验） */
  organizerId: string | number;
  /** 项目 ID（必填，用于归属与权限校验） */
  projectId: string | number;
  /** 座位图状态（如 0 草稿 / 1 启用） */
  mapStatus: number;
  /** 是否为模板（0 否 / 1 是） */
  isTemplate: number;
  /** 并发乐观锁版本号 */
  mapVersion: number;
  /** 复制来源座位图 ID（推荐） */
  sourceMapId?: string | number | null;
  /** 备注（推荐） */
  remark?: string | null;
}

/**
 * 价格带保存/回显 DTO。
 */
export interface SeatMapBandDto {
  /** 价格带 ID（回显必返，保存时可为前端临时键或既有 ID） */
  id?: string;
  /** 价格带名称 */
  name: string;
  /** 十六进制颜色值 */
  color: string;
  /** 展示顺序（按数组序从 0 递增） */
  displayOrder: number;
  /** 座位数统计（回显返回，保存时作为参考值） */
  seatCount?: number;
}

/**
 * 区域（楼层/页签）保存/回显 DTO。
 */
export interface SeatMapAreaDto {
  /** 区域 ID（回显必返） */
  id?: string;
  /** 区域名称 */
  areaName: string;
  /** 页签展示顺序（按数组序从 0 递增） */
  displayOrder: number;
  /** 区域焦点 X（可暂缓，留空即可） */
  focalX?: number | null;
  /** 区域焦点 Y（可暂缓，留空即可） */
  focalY?: number | null;
  /** 该区域包含的元素列表 */
  blocks: SeatMapBlockDto[];
}

/**
 * 元素（排块、桌子、站区、物体、文本、边界）保存/回显 DTO。
 */
export interface SeatMapBlockDto {
  /** 元素 ID（回显必返） */
  id?: string;
  /** 所属座位图 ID（回显必返） */
  seatMapId?: string | number;
  /** 所属区域 ID（回显必返） */
  areaId?: string;
  /** 价格带归属 ID */
  bandId: string;
  /** 元素类型（rows / table / standing / stage / text / boundary） */
  blockType: BlockKind;
  /** 元素名称 */
  blockName: string;
  /** 左上角/基准点 X 坐标（画布单位） */
  blockX: number;
  /** 左上角/基准点 Y 坐标（画布单位） */
  blockY: number;
  /** 宽度（画布单位） */
  blockW: number;
  /** 高度（画布单位） */
  blockH: number;
  /** 旋转角度（度） */
  blockRotation: number;
  /** 分区名称 */
  sectionName?: string;
  /** 排数（排座块） */
  rowCount: number;
  /** 每排座位数（排座块） */
  seatsPerRow: number;
  /** 排间距 */
  rowSpacing: number;
  /** 座间距 */
  seatSpacing: number;
  /** 排弧度/弯曲参数 */
  blockCurve: number;
  /** 每排额外座位数（扇形/梯形递增） */
  extraSeatsPerRow: number;
  /** 排号样式（"letter" 字母 / "number" 数字） */
  rowLabelStyle: "letter" | "number";
  /** 座号编号样式（如 consecutive / odd-even 等） */
  seatNumberingStyle: string;
  /** 编号方向（"ltr" 正序 / "rtl" 逆序） */
  numberingDirection: "ltr" | "rtl";
  /** 起始座号 */
  firstSeatNumber: number;
  /** 起始排号 */
  firstRow: number;
  /** 过道位置表达式（逗号分隔） */
  aislesAfterSeats: string;
  /** 站区多边形顶点（站区专属） */
  blockPolygon?: PointXY[];
  /** 物体类型（物体/舞台专属） */
  objectType?: string;
  /** 桌子形状（桌子专属） */
  blockShape?: string;
  /** 桌子椅数（桌子专属） */
  chairCount?: number;
  /** 站区容量（站区专属） */
  blockCapacity?: number;
  /** 镜像排标记（后端补列后可无损回显） */
  mirrored?: boolean;
  /** 逐排水平偏移（后端补列后可无损回显） */
  rowOffsets?: number[];
  /** 自由曲线排控制点（后端补列后可无损回显） */
  path?: PointXY[];
  /** 逐排价格带映射（后端补列后可无损回显） */
  rowBands?: Record<string, string>;
  /** 稳定座位命名空间（后端补列后可防拆分合并 ID 漂移） */
  seatNamespace?: string;
  /** 稳定座位 ID 映射（后端补列后可保留历史身份） */
  seatIds?: Record<string, string>;
  /** 已移除但保留编号空缺的座位 key 列表（对应 Override.removed） */
  removedSeatKeys?: string[];
  /** 逐座覆盖明细（可选无损回显扩展字段，用于还原 note/band/flag/removed） */
  overrides?: Record<string, SeatOverride>;
  /** 原始区块前端 ID（用于关联 seats[]） */
  clientBlockId?: string;
}

/**
 * 座位标识枚举：0 普通，2 轮椅席，3 陪同席。
 */
export type SeatMapSeatFlag = 0 | 2 | 3;

/**
 * 单个座位保存/回显 DTO。
 */
export interface SeatMapSeatDto {
  /** 座位 ID（回显必返） */
  id?: string;
  /** 所属元素 ID（对应 block.id 或 clientBlockId） */
  blockId?: string;
  /** 排标签 */
  rowLabel: string;
  /** 座号数字（无法解析纯数字时为空） */
  seatNumber?: number | null;
  /** 座位显示标签 */
  seatLabel: string;
  /** X 坐标（画布单位，按 metersPerUnit 换算自 SDK 投影） */
  posX: number;
  /** Y 坐标（画布单位，按 metersPerUnit 换算自 SDK 投影） */
  posY: number;
  /** 价格带 ID */
  bandId: string;
  /** 座位标识：0 普通 / 2 轮椅 / 3 陪同 */
  seatFlag: SeatMapSeatFlag;
  /** 轮椅标识布尔值（避免与陪同同时勾选时信息丢失） */
  accessible?: boolean;
  /** 陪同标识布尔值（避免与轮椅同时勾选时信息丢失） */
  companion?: boolean;
  /** 座位备注 */
  seatNote?: string;
  /** 稳定座位身份 ID（对应 SDK `VenueSeat.id`） */
  sourceSeatId?: string;
}

/**
 * 座位图保存请求体。
 */
export interface SeatMapSavePayload extends SeatMapMeta {
  /** 座位图名称 */
  mapName: string;
  /** 单位换算（米/画布单位；后端建议补列，缺省回显按 0.03） */
  metersPerUnit?: number;
  /** 区域列表（含嵌套元素） */
  areas: SeatMapAreaDto[];
  /** 展开后的全部物理座位列表 */
  seats: SeatMapSeatDto[];
  /** 价格带列表 */
  bands: SeatMapBandDto[];
}

/**
 * 座位图回显响应体。
 */
export interface SeatMapDetailPayload extends SeatMapSavePayload {
  /** 座位图主键 */
  id: string | number;
}

/**
 * 与关系型后端字段范围对照后的兼容性/降级提示项。
 */
export interface SeatMapCompatibilityIssue {
  /** 需要后端补列或降级的字段名 */
  field:
    | "metersPerUnit"
    | "boundary"
    | "seatNamespace"
    | "seatIds"
    | "rowBands"
    | "path"
    | "Override.removed"
    | "mirrored"
    | "rowOffsets";
  /** 严重程度：risk 影响身份/售票安全，loss 影响回显完整性 */
  severity: "risk" | "loss";
  /** 涉及的元素名称列表（若有） */
  blockNames: string[];
  /** 中文说明 */
  message: string;
}

/** 缺省单位换算系数（米/画布单位） */
export const DEFAULT_METERS_PER_UNIT = 0.03;

/**
 * 扫描 `Plan` 中依赖后端补列才能无损回显或保活座位身份的字段。
 *
 * @param plan EasyEvents 座位图方案
 * @returns 兼容性/降级提示列表（空数组表示完全匹配关系型字段）
 */
export function inspectSeatMapCompatibility(
  plan: Plan,
): SeatMapCompatibilityIssue[] {
  const issues: SeatMapCompatibilityIssue[] = [];
  const boundaryBlocks: string[] = [];
  const namespaceBlocks: string[] = [];
  const seatIdBlocks: string[] = [];
  const rowBandBlocks: string[] = [];
  const pathBlocks: string[] = [];
  const removedBlocks: string[] = [];
  const mirroredBlocks: string[] = [];
  const rowOffsetBlocks: string[] = [];

  if (
    typeof plan.metersPerUnit === "number" &&
    Math.abs(plan.metersPerUnit - DEFAULT_METERS_PER_UNIT) > 1e-9
  ) {
    issues.push({
      field: "metersPerUnit",
      severity: "loss",
      blockNames: [],
      message: `自定义单位换算 metersPerUnit=${plan.metersPerUnit}，后端未补列时回显将按默认 ${DEFAULT_METERS_PER_UNIT} 解释。`,
    });
  }

  for (const area of plan.areas) {
    for (const blk of area.blocks) {
      if (blk.kind === "boundary") boundaryBlocks.push(blk.name);
      if (blk.seatNamespace) namespaceBlocks.push(blk.name);
      if (blk.seatIds && Object.keys(blk.seatIds).length > 0) {
        seatIdBlocks.push(blk.name);
      }
      if (blk.rowBands && Object.keys(blk.rowBands).length > 0) {
        rowBandBlocks.push(blk.name);
      }
      if (blk.path && blk.path.length > 0) pathBlocks.push(blk.name);
      if (
        Object.values(blk.overrides ?? {}).some((ov) => ov.removed === true)
      ) {
        removedBlocks.push(blk.name);
      }
      if (blk.mirrored) mirroredBlocks.push(blk.name);
      if (blk.rowOffsets && blk.rowOffsets.length > 0) {
        rowOffsetBlocks.push(blk.name);
      }
    }
  }

  const push = (
    field: SeatMapCompatibilityIssue["field"],
    severity: SeatMapCompatibilityIssue["severity"],
    blockNames: string[],
    message: string,
  ) => {
    if (blockNames.length > 0) {
      issues.push({ field, severity, blockNames, message });
    }
  };

  push(
    "seatNamespace",
    "risk",
    namespaceBlocks,
    "存在 seatNamespace，若后端未保存，拆分合并后座位 ID 可能漂移。",
  );
  push(
    "seatIds",
    "risk",
    seatIdBlocks,
    "存在 seatIds 映射，若后端未保存，历史订单引用可能与新 ID 脱钩。",
  );
  push(
    "Override.removed",
    "risk",
    removedBlocks,
    "存在已移除座位（Override.removed），若后端未保存，回显可能重排座号或恢复已删座位。",
  );
  push(
    "boundary",
    "loss",
    boundaryBlocks,
    "存在 boundary 分区边界元素，后端无对应类型时无法回显。",
  );
  push(
    "rowBands",
    "loss",
    rowBandBlocks,
    "存在逐排价格带 rowBands，后端仅支持块级价区时会丢失。",
  );
  push(
    "path",
    "loss",
    pathBlocks,
    "存在自由曲线控制点 path，后端未补列时曲线排无法还原。",
  );
  push(
    "mirrored",
    "loss",
    mirroredBlocks,
    "存在镜像排 mirrored，后端未保存时回显将丢失翻转方向。",
  );
  push(
    "rowOffsets",
    "loss",
    rowOffsetBlocks,
    "存在逐排偏移 rowOffsets，后端未保存时回显将丢失错排布局。",
  );

  return issues;
}

/**
 * 将 `accessible` / `companion` 布尔属性编码为后端 `seatFlag`（0/2/3）。
 * 轮椅优先级高于陪同；同时为真时仍通过布尔字段保留完整状态。
 */
function encodeSeatFlag(
  accessible: boolean,
  companion: boolean,
): SeatMapSeatFlag {
  if (accessible) return 2;
  if (companion) return 3;
  return 0;
}

/**
 * 将座号标签解析为纯整数（如 "12" -> 12），非纯数字返回 `null`。
 */
function parseSeatNumber(label: string): number | null {
  return /^\d+$/.test(label.trim()) ? Number(label.trim()) : null;
}

/**
 * 将 EasyEvents `Plan` 转换为座位图保存请求体。
 * 使用 SDK `toVenueDocument(plan)` 展开物理座位，保证保存坐标与渲染一致。
 *
 * @param plan 座位图方案
 * @param meta 图主体业务元数据
 * @returns 保存请求 DTO
 */
export function toSeatMapSavePayload(
  plan: Plan,
  meta: SeatMapMeta,
): SeatMapSavePayload {
  const mpu = plan.metersPerUnit ?? DEFAULT_METERS_PER_UNIT;
  const doc = toVenueDocument(plan);
  const blockById = new Map<string, Block>();
  for (const area of plan.areas) {
    for (const blk of area.blocks) {
      blockById.set(blk.id, blk);
    }
  }

  /** 按价格带统计实际展开的座位数 */
  const seatCountByBand = new Map<string, number>();
  const seatNoteLookup = new Map<string, string>();
  for (const area of plan.areas) {
    for (const blk of area.blocks) {
      for (const [key, ov] of Object.entries(blk.overrides ?? {})) {
        if (ov.note) {
          const mapped = blk.seatIds?.[key];
          seatNoteLookup.set(mapped ?? key, ov.note);
        }
      }
    }
  }

  const seats: SeatMapSeatDto[] = doc.seats.map((seat) => {
    const blk = blockById.get(seat.entityId);
    const bandId = seat.styleId || blk?.band || plan.bands[0]?.id || "";
    seatCountByBand.set(bandId, (seatCountByBand.get(bandId) ?? 0) + 1);
    const rowIdx = seat.rowIndex;
    const colIdx = seat.columnIndex;
    const fallbackKey =
      rowIdx !== undefined && colIdx !== undefined ? `${rowIdx}-${colIdx}` : "";
    const note =
      seatNoteLookup.get(seat.id) ??
      (fallbackKey ? blk?.overrides?.[fallbackKey]?.note : undefined);

    return {
      blockId: seat.entityId,
      rowLabel: seat.rowLabel,
      seatNumber: parseSeatNumber(seat.seatLabel),
      seatLabel: seat.seatLabel,
      posX: Number((seat.position.x / mpu).toFixed(4)),
      posY: Number((seat.position.z / mpu).toFixed(4)),
      bandId,
      seatFlag: encodeSeatFlag(seat.accessible, seat.companion),
      accessible: seat.accessible,
      companion: seat.companion,
      ...(note ? { seatNote: note } : {}),
      sourceSeatId: seat.id,
    };
  });

  const bands: SeatMapBandDto[] = plan.bands.map((band, index) => ({
    id: band.id,
    name: band.name,
    color: band.color,
    displayOrder: index,
    seatCount: seatCountByBand.get(band.id) ?? 0,
  }));

  const areas: SeatMapAreaDto[] = plan.areas.map((area, areaIndex) => ({
    id: area.id,
    areaName: area.name,
    displayOrder: areaIndex,
    blocks: area.blocks.map((blk): SeatMapBlockDto => {
      const removedSeatKeys = Object.entries(blk.overrides ?? {})
        .filter(([, ov]) => ov.removed === true)
        .map(([key]) => key);

      return {
        id: blk.id,
        clientBlockId: blk.id,
        bandId: blk.band,
        blockType: blk.kind,
        blockName: blk.name,
        blockX: blk.x,
        blockY: blk.y,
        blockW: blk.w,
        blockH: blk.h,
        blockRotation: blk.rotation,
        ...(blk.section ? { sectionName: blk.section } : {}),
        rowCount: blk.rows,
        seatsPerRow: blk.cols,
        rowSpacing: blk.step,
        seatSpacing: blk.gap,
        blockCurve: blk.curve,
        extraSeatsPerRow: blk.extra,
        rowLabelStyle: blk.letters ? "letter" : "number",
        seatNumberingStyle: blk.numbering,
        numberingDirection: blk.reverse ? "rtl" : "ltr",
        firstSeatNumber: blk.start,
        firstRow: blk.first,
        aislesAfterSeats: blk.aisles,
        ...(blk.polygon
          ? { blockPolygon: blk.polygon.map((p) => ({ ...p })) }
          : {}),
        ...(blk.objectType ? { objectType: blk.objectType } : {}),
        ...(blk.kind === "table" && blk.tableShape
          ? { blockShape: blk.tableShape }
          : {}),
        ...(blk.kind === "table" ? { chairCount: blk.cols } : {}),
        ...(blk.kind === "standing" ? { blockCapacity: blk.capacity } : {}),
        ...(blk.mirrored !== undefined ? { mirrored: blk.mirrored } : {}),
        ...(blk.rowOffsets ? { rowOffsets: [...blk.rowOffsets] } : {}),
        ...(blk.path ? { path: blk.path.map((p) => ({ ...p })) } : {}),
        ...(blk.rowBands ? { rowBands: { ...blk.rowBands } } : {}),
        ...(blk.seatNamespace ? { seatNamespace: blk.seatNamespace } : {}),
        ...(blk.seatIds ? { seatIds: { ...blk.seatIds } } : {}),
        ...(removedSeatKeys.length > 0 ? { removedSeatKeys } : {}),
        ...(Object.keys(blk.overrides ?? {}).length > 0
          ? { overrides: structuredClone(blk.overrides) }
          : {}),
      };
    }),
  }));

  return {
    ...meta,
    mapName: plan.name,
    metersPerUnit: mpu,
    areas,
    seats,
    bands,
  };
}

/**
 * 将座位图回显响应体还原为 EasyEvents `Plan` 与元数据。
 * 缺失可选字段（如 `metersPerUnit`）时采用安全默认值并写入 `warnings`。
 *
 * @param detail 后端回显响应
 * @returns 还原后的 `Plan`、元数据与降级提示列表
 */
export function fromSeatMapDetail(detail: SeatMapDetailPayload): {
  plan: Plan;
  meta: SeatMapMeta;
  warnings: string[];
} {
  const warnings: string[] = [];
  const mpu =
    typeof detail.metersPerUnit === "number" && detail.metersPerUnit > 0
      ? detail.metersPerUnit
      : DEFAULT_METERS_PER_UNIT;
  if (typeof detail.metersPerUnit !== "number" || detail.metersPerUnit <= 0) {
    warnings.push(
      `回显缺少 metersPerUnit，已按默认值 ${DEFAULT_METERS_PER_UNIT} 还原坐标语义。`,
    );
  }

  const bands: PlanBand[] = [...detail.bands]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((b, idx) => ({
      id: b.id ?? String(idx),
      name: b.name,
      color: b.color,
    }));

  const areas: PlanArea[] = [...detail.areas]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((a, areaIdx) => ({
      id: a.id ?? `area-${areaIdx}`,
      name: a.areaName,
      elevation: 0,
      blocks: a.blocks.map((dto, blkIdx): Block => {
        const overrides: Record<string, SeatOverride> = dto.overrides
          ? structuredClone(dto.overrides)
          : {};
        if (dto.removedSeatKeys?.length) {
          for (const key of dto.removedSeatKeys) {
            overrides[key] = { ...overrides[key], removed: true };
          }
        }
        const blockId =
          dto.clientBlockId ?? dto.id ?? `blk-${areaIdx}-${blkIdx}`;
        const bandColor =
          bands.find((b) => b.id === dto.bandId)?.color ?? "#3b82f6";

        return {
          id: blockId,
          kind: dto.blockType,
          name: dto.blockName,
          band: dto.bandId,
          x: dto.blockX,
          y: dto.blockY,
          z: 0,
          rotation: dto.blockRotation,
          ...(dto.mirrored !== undefined ? { mirrored: dto.mirrored } : {}),
          ...(dto.sectionName ? { section: dto.sectionName } : {}),
          ...(dto.blockShape ? { tableShape: dto.blockShape } : {}),
          ...(dto.objectType ? { objectType: dto.objectType } : {}),
          ...(dto.blockPolygon
            ? { polygon: dto.blockPolygon.map((p) => ({ ...p })) }
            : {}),
          height: 0,
          pitch: 0,
          roll: 0,
          rise: 0,
          w: dto.blockW,
          h: dto.blockH,
          rows: dto.blockType === "table" ? 1 : dto.rowCount,
          cols:
            dto.blockType === "table" && dto.chairCount !== undefined
              ? dto.chairCount
              : dto.seatsPerRow,
          gap: dto.seatSpacing,
          step: dto.rowSpacing,
          curve: dto.blockCurve,
          extra: dto.extraSeatsPerRow,
          start: dto.firstSeatNumber,
          first: dto.firstRow,
          letters: dto.rowLabelStyle === "letter",
          reverse: dto.numberingDirection === "rtl",
          numbering: dto.seatNumberingStyle,
          ...(dto.rowOffsets ? { rowOffsets: [...dto.rowOffsets] } : {}),
          ...(dto.path ? { path: dto.path.map((p) => ({ ...p })) } : {}),
          aisles: dto.aislesAfterSeats,
          capacity: dto.blockCapacity ?? 0,
          color: bandColor,
          ...(dto.rowBands ? { rowBands: { ...dto.rowBands } } : {}),
          ...(dto.seatNamespace ? { seatNamespace: dto.seatNamespace } : {}),
          ...(dto.seatIds ? { seatIds: { ...dto.seatIds } } : {}),
          overrides,
        };
      }),
    }));

  const meta: SeatMapMeta = {
    id: detail.id,
    organizerId: detail.organizerId,
    projectId: detail.projectId,
    mapStatus: detail.mapStatus,
    isTemplate: detail.isTemplate,
    mapVersion: detail.mapVersion,
    ...(detail.sourceMapId !== undefined
      ? { sourceMapId: detail.sourceMapId }
      : {}),
    ...(detail.remark !== undefined ? { remark: detail.remark } : {}),
  };

  return {
    plan: {
      id: String(detail.id),
      name: detail.mapName,
      version: 1,
      metersPerUnit: mpu,
      bands,
      areas,
    },
    meta,
    warnings,
  };
}
