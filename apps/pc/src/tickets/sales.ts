import {
  ticketCapacity,
  stageMetric,
  bestRun,
  wholeSeatIds,
  groupIssue,
  createSceneSeatScorer,
  resolveEffectiveSceneMode,
  type SceneMode,
} from "@ep/scenarios/performance";
import { type Plan } from "@itagan/venue-engine";
import { seats, uid } from "@itagan/venue-engine/layout";
import { world } from "@itagan/venue-engine/geometry";

/** 实名制观演人条目（脱敏或演示数据） */
export type AttendeeInfo = {
  /** 观演人姓名 */
  name: string;
  /** 证件号码（支持脱敏格式） */
  idNo: string;
  /** 可选绑定的具体位置 ID */
  placeId?: string;
};

/**
 * 票种配置定义。
 */
export type Ticket = {
  /** 票种唯一 ID */
  id: string;
  /** 票种显示名称 */
  name: string;
  /** 基准原价（元） */
  price: number;
  /** 可选票种说明 */
  description?: string;
  /** 每单该票种购买上限 */
  perOrder?: number | null;
  /** 每单该票种最低起购张数（如双人套票填 `2`） */
  minPerOrder?: number | null;
  /** 额外限量（`null` 表示不限） */
  quota: number | null;
  /** 可选开售时间（`datetime-local` 字符串） */
  saleStartAt?: string;
  /** 可选停售时间（`datetime-local` 字符串） */
  saleEndAt?: string;
};

/**
 * 单个演出场次的售票规则与价位区定价配置。
 */
export type Show = {
  /** 场次唯一 ID */
  id: string;
  /** 所属巡演/系列 ID（选填） */
  seriesId?: string;
  /** 举办城市（选填） */
  city?: string;
  /** 场馆 ID（选填） */
  venueId?: string;
  /** 场馆名称（选填） */
  venueName?: string;
  /** 场次名称 */
  name: string;
  /** 每单总限购张数（`null` 表示不限） */
  limit: number | null;
  /** 是否允许开场前免费同区换座 */
  allowMove?: boolean;
  /** 本地开场时间字符串 */
  startsAt?: string;
  /** 推荐与视觉引导场景模式（默认 `auto` 自动识别影院或演唱会） */
  sceneMode?: SceneMode;
  /** 放映制式或演出特色标签（如 `IMAX 3D`、`四面台`） */
  formatTag?: string;
  /** 预计片长或演出时长（分钟） */
  durationMinutes?: number | null;
  /** 是否启用一票一证实名观演人校验 */
  requireRealName?: boolean;
  /** 现场售票处设置 */
  office?: {
    discount: boolean;
    override: boolean;
    instructions: string;
    start: string;
    end: string;
    only?: string[];
  };
  /** 可选附加项（如演出节目单） */
  extra?: { name: string; price: number };
  /** 整组套票定义 */
  saleGroups?: import("@ep/scenarios/performance").SaleGroup[];
  /** 是否启用防孤座规则（向后兼容旧字段） */
  preventSingles?: boolean;
  /** 防孤座规则力度（off 关闭 / warn 弱提示不拦截 / block 强拦截） */
  preventSinglesMode?: "off" | "warn" | "block";
  /** 场次票种列表 */
  tickets: Ticket[];
  /**
   * 价位区与票种关联定价表（bandId -> ticketId -> 覆盖价或 null）。
   * 缺失键表示未关联；`null` 继承票种基准价；`0` 表示免费票。
   */
  links: Record<string, Record<string, number | null>>;
};

/**
 * 为指定场馆方案创建一个带默认票种与价位区关联的演示场次。
 *
 * @param plan 场馆座位图方案
 * @param i 场次序号（影响默认名称与基准价）
 * @returns 新建的场次对象
 */
export function newShow(plan: Plan, i: number): Show {
  const tickets = [
    { id: uid(), name: "全价票", price: i ? 480 : 580, quota: null },
    { id: uid(), name: "学生票", price: i ? 280 : 380, quota: null },
  ];
  const show: Show = {
    id: uid(),
    name:
      i === 0 ? "周五 · 19:30" : i === 1 ? "周六 · 19:30" : "场次 " + (i + 1),
    limit: 6,
    tickets,
    links: {},
  };
  for (const b of plan.bands) {
    if (!["贵宾席", "标准席", "经济席"].includes(b.name)) {
      show.links[b.id] = {};
      continue;
    }
    const premium = b.name === "贵宾席",
      economy = b.name === "经济席";
    show.links[b.id] = {
      [tickets[0].id]: premium
        ? tickets[0].price + 300
        : economy
          ? tickets[0].price - 200
          : null,
    };
    if (!premium)
      show.links[b.id][tickets[1].id] = economy ? tickets[1].price - 100 : null;
  }
  return show;
}
/**
 * 判断票种在指定时刻的销售窗口状态。
 *
 * @param ticket 票种配置
 * @param now 当前毫秒时间戳
 * @returns `"upcoming"`（未开售）、`"ended"`（已停售）或 `"active"`（可售）
 */
export function ticketSaleStatus(
  ticket: Pick<Ticket, "saleStartAt" | "saleEndAt">,
  now = Date.now(),
): "upcoming" | "active" | "ended" {
  if (ticket.saleStartAt) {
    const startMs = Date.parse(ticket.saleStartAt);
    if (!Number.isNaN(startMs) && startMs > now) return "upcoming";
  }
  if (ticket.saleEndAt) {
    const endMs = Date.parse(ticket.saleEndAt);
    if (!Number.isNaN(endMs) && endMs <= now) return "ended";
  }
  return "active";
}

/**
 * 校验购物车内各票种是否满足最低起购张数与销售时间窗约束。
 *
 * @param show 场次配置
 * @param cart 当前购物车条目
 * @param now 当前毫秒时间戳
 * @returns 校验失败文案；全部通过返回 `undefined`
 */
export function checkTicketOrderRules(
  show: Show,
  cart: Item[],
  now = Date.now(),
): string | undefined {
  for (const t of show.tickets) {
    const qty = quantity(cart, t.id);
    if (!qty) continue;
    const status = ticketSaleStatus(t, now);
    if (status === "upcoming") return `${t.name} 尚未开售`;
    if (status === "ended") return `${t.name} 已停止售票`;
    if (t.minPerOrder != null && qty < t.minPerOrder) {
      return `${t.name} 至少 ${t.minPerOrder} 张起购（当前已选 ${qty} 张）`;
    }
  }
  return undefined;
}

/**
 * 校验一票一证实名观演人列表是否满足场次实名制要求。
 *
 * @param show 场次配置
 * @param totalTickets 订单总票张数
 * @param attendees 提交的实名观演人列表
 * @returns 校验失败提示；合法或未开启实名制返回 `undefined`
 */
export function validateRealNameAttendees(
  show: Pick<Show, "requireRealName">,
  totalTickets: number,
  attendees?: readonly AttendeeInfo[],
): string | undefined {
  if (!show.requireRealName) return undefined;
  if (!attendees || attendees.length !== totalTickets) {
    return `本场为实名制观演（一票一证），需填写 ${totalTickets} 位观演人`;
  }
  const seenIds = new Set<string>();
  for (const att of attendees) {
    const name = att?.name?.trim() ?? "";
    const idNo = att?.idNo?.trim().toUpperCase() ?? "";
    if (!name || idNo.length < 4) {
      return "请完整填写每位观演人的姓名与有效证件号";
    }
    if (seenIds.has(idNo)) {
      return `同一场次每张证件仅限购 1 张票（重复证件：${idNo}）`;
    }
    seenIds.add(idNo);
  }
  return undefined;
}

/**
 * 返回指定价位区已关联的票种及其最终单价（单位：元）。
 *
 * @param show 场次配置
 * @param band 价位区 ID
 * @returns 已解析价格的票种列表
 */
export function priceOptions(show: Show, band: string) {
  const links = show.links[band] || {};
  return show.tickets
    .filter((t) => Object.hasOwn(links, t.id))
    .map((t) => ({ ...t, price: links[t.id] ?? t.price }));
}

/**
 * 校验场次配置（名称、价格精度、限购、现场售票时段与组合套票合法性）。
 *
 * @param show 待校验场次
 * @param plan 可选关联座位图方案（用于校验套票座位存在性）
 * @returns 校验失败提示文案；合法则返回 `undefined`
 */
export function validateShow(show: Show, plan?: Plan) {
  if (plan && show.saleGroups?.length) {
    const issue = groupIssue(
      show.saleGroups,
      inventory(plan)
        .filter((p) => !p.standing)
        .map((p) => p.id),
      show.limit,
    );
    if (issue) return issue;
  }
  const price = (n: number) =>
    Number.isFinite(n) &&
    n >= 0 &&
    n <= 9999999 &&
    Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
  const office = show.office;
  if (office?.start && office.end && office.start >= office.end)
    return "现场销售结束时间须晚于开始时间";
  if (office?.only && !show.tickets.some((t) => office.only?.includes(t.id)))
    return "请勾选现场可售票种";
  if (!show.name.trim()) return "请填写场次名称";
  if (show.extra && (!show.extra.name.trim() || !price(show.extra.price)))
    return "请填写附加项名称和有效价格";
  if (
    show.limit !== null &&
    (!Number.isInteger(show.limit) || show.limit < 1 || show.limit > 100)
  )
    return "每单限购须为 1 至 100 的整数";
  if (
    show.durationMinutes != null &&
    (!Number.isInteger(show.durationMinutes) ||
      show.durationMinutes < 1 ||
      show.durationMinutes > 1440)
  )
    return "演出/放映时长须为 1 至 1440 分钟的整数";
  if (show.formatTag && show.formatTag.trim().length > 40)
    return "制式/场次标签不能超过 40 个字符";
  const names = new Set<string>();
  for (const t of show.tickets) {
    if (!t.name.trim() || names.has(t.name.trim()))
      return "票种名称不能为空或重复";
    names.add(t.name.trim());
    if (!price(t.price)) return "金额须为非负数，最多两位小数";
    if (t.perOrder != null && (!Number.isInteger(t.perOrder) || t.perOrder < 1))
      return "票种每单上限须为正整数或留空";
    if (
      t.minPerOrder != null &&
      (!Number.isInteger(t.minPerOrder) || t.minPerOrder < 1)
    )
      return "票种最低起购须为正整数或留空";
    if (
      t.minPerOrder != null &&
      t.perOrder != null &&
      t.minPerOrder > t.perOrder
    )
      return `${t.name} 的最低起购不能大于每单上限`;
    if (
      t.minPerOrder != null &&
      show.limit !== null &&
      t.minPerOrder > show.limit
    )
      return `${t.name} 的最低起购不能大于整单限购`;
    if (t.saleStartAt && t.saleEndAt && t.saleStartAt >= t.saleEndAt)
      return `${t.name} 的停售时间须晚于开售时间`;
    if (t.quota !== null && (!Number.isInteger(t.quota) || t.quota < 1))
      return "票种限量须为正整数或留空";
  }
  if (
    Object.values(show.links).some((group) =>
      Object.values(group).some((n) => n !== null && !price(n)),
    )
  )
    return "分区价格无效，请输入非负金额或留空";
}
/**
 * 展开场馆方案中的全部可售位置（指定座位与站立区），并附带物理顺序与距舞台距离。
 *
 * @param plan 场馆座位图方案
 * @returns 可售位置扁平列表
 */
export function inventory(plan: Plan) {
  return plan.areas.flatMap((area, index) => {
    const scale = plan.metersPerUnit;
    const floorObjects = area.blocks.map((b) => ({
      id: b.id,
      name: b.name,
      kind: b.kind,
      objectType: b.objectType,
      x: b.x * scale,
      z: b.y * scale,
      w: b.w * scale,
      h: b.h * scale,
      rotation: b.rotation,
    }));
    const distanceToStage = stageMetric(floorObjects);
    const seatCoords: { x: number; z: number }[] = [];
    for (const b of area.blocks) {
      for (const s of seats(b)) {
        const pos = world(b, s);
        seatCoords.push({ x: pos.x * scale, z: pos.y * scale });
      }
    }
    const autoMode = resolveEffectiveSceneMode("auto", floorObjects);
    const cinemaScorer = createSceneSeatScorer(
      floorObjects,
      seatCoords,
      "cinema",
    );
    const concertScorer = createSceneSeatScorer(
      floorObjects,
      seatCoords,
      "concert",
    );
    return area.blocks.flatMap((b) => {
      const section = b.section || b.name;
      const basic = { index, area: area.name, section, block: b.id, autoMode };
      const list = seats(b).map((s) => {
        const pos = world(b, s);
        const wx = pos.x * scale;
        const wz = pos.y * scale;
        const dist = distanceToStage(
          wx,
          wz,
          s.x * scale,
          s.rowIndex * b.step * scale,
        );
        return {
          ...basic,
          id: s.id,
          band: s.band,
          label: (s.row ? s.row + "排 " : "") + s.num + "座",
          rowLabel: s.row ? String(s.row) : "",
          seatLabel: String(s.num),
          note: s.note,
          accessible: !!s.accessible,
          companion: !!s.companion,
          disabled: !!s.disabled,
          tags: s.tags ? [...s.tags] : [],
          capacity: 1,
          standing: false,
          row: s.rowIndex,
          col: s.columnIndex,
          aisle: s.aisleBefore,
          distance: dist,
          cinemaScore: cinemaScorer(wx, wz, dist),
          concertScore: concertScorer(wx, wz, dist),
        };
      });
      if (b.kind === "standing")
        list.push({
          ...basic,
          id: b.id,
          band: b.band,
          label: "站区",
          rowLabel: "",
          seatLabel: "",
          note: "",
          accessible: false,
          companion: false,
          disabled: false,
          tags: [],
          capacity: b.capacity,
          standing: true,
          row: 0,
          col: 0,
          aisle: false,
          distance: Infinity,
          cinemaScore: Infinity,
          concertScore: Infinity,
        });
      return list;
    });
  });
}
/** 可售位置条目类型 */
export type Place = ReturnType<typeof inventory>[number];
/** 试选/核单购物车条目 */
export type Item = { place: Place; ticket: string; qty: number };

/**
 * 计算轮椅席位与陪同席位的数量差值（轮椅 +1，陪同 -1，用于配对校验）。
 *
 * @param cart 当前购物车条目
 * @returns 配对平衡值
 */
export function balance(cart: Item[]) {
  return cart.reduce(
    (sum, i) =>
      sum + i.qty * (i.place.companion ? -1 : i.place.accessible ? 1 : 0),
    0,
  );
}

/**
 * 向购物车添加 1 张指定位置票据并校验限购、配对、票种关联与限量。
 *
 * @param show 场次配置
 * @param cart 待修改的购物车数组
 * @param place 目标位置
 * @param preferred 优先选用的票种名称
 * @returns 失败时返回中文错误提示，成功时返回 `undefined`
 */
export function addItem(
  show: Show,
  cart: Item[],
  place: Place,
  preferred?: string,
) {
  if (place.companion && balance(cart) <= 0)
    return "每个陪同座位需配一个轮椅位";
  if (cart.reduce((n, i) => n + i.qty, 0) >= (show.limit ?? Infinity))
    return "每单最多选择 " + show.limit + " 张";
  const options = priceOptions(show, place.band).filter(
    (t) => ticketSaleStatus(t) === "active",
  );
  if (!options.length) {
    const allLinked = priceOptions(show, place.band);
    if (allLinked.length) {
      const st = ticketSaleStatus(allLinked[0]);
      return st === "upcoming"
        ? `${allLinked[0].name} 尚未到开售时间`
        : `${allLinked[0].name} 已停止售票`;
    }
    return "该价位区未关联票种，暂不可选";
  }
  const used = cart.filter((i) => i.place.id === place.id);
  if (used.reduce((n, i) => n + i.qty, 0) >= place.capacity)
    return "该位置已选满";
  const eligible = options.filter(
    (t) =>
      quantity(cart, t.id) <
      ticketCapacity(t),
  );
  const t = eligible.find((t) => t.name === preferred) ?? eligible[0];
  if (!t) return "该区可用票种已达限量";
  const existing = used.find((i) => i.ticket === t.id);
  if (existing) existing.qty++;
  else cart.push({ place, ticket: t.id, qty: 1 });
}
/**
 * 统计指定票种在购物车中已占用的总张数。
 *
 * @param cart 购物车条目
 * @param id 票种 ID
 * @returns 已选张数
 */
export function quantity(cart: Item[], id: string) {
  return cart.reduce((n, i) => n + (i.ticket === id ? i.qty : 0), 0);
}

/**
 * 计算购物车全部条目的总金额（单位：分）。
 *
 * @param show 场次配置
 * @param cart 购物车条目
 * @returns 总金额（分）
 */
export function totalCents(show: Show, cart: Item[]) {
  return cart.reduce(
    (sum, i) =>
      sum +
      i.qty *
        Math.round(
          priceOptions(show, i.place.band).find((t) => t.id === i.ticket)!
            .price * 100,
        ),
    0,
  );
}

/**
 * 按物理座位顺序推荐最佳连座组合（编号倒序或奇偶号不影响相邻判定）。
 *
 * @param show 场次配置
 * @param places 候选位置列表
 * @param cart 当前已选购物车
 * @param count 所需连座数量
 * @param accept 额外接受条件（如防孤座）
 * @param preferred 优先票种名称
 * @returns 合并推荐席位后的新购物车数组；无解则返回 `undefined`
 */
export function recommend(
  show: Show,
  places: Place[],
  cart: Item[],
  count: number,
  accept: (trial: Item[]) => boolean = () => true,
  preferred?: string,
) {
  const taken = new Set(cart.map((i) => i.place.id));
  let best: Item[] | undefined;
  const whole = wholeSeatIds(show.saleGroups);
  const eligible = places
    .filter(
      (p) =>
        !whole.has(p.id) &&
        !p.standing &&
        !p.accessible &&
        !p.companion &&
        !taken.has(p.id) &&
        priceOptions(show, p.band).some((t) => ticketSaleStatus(t) === "active"),
    )
    .map((p) => {
      const mode =
        show.sceneMode && show.sceneMode !== "auto"
          ? show.sceneMode
          : (p.autoMode ?? "general");
      const score =
        mode === "cinema"
          ? p.cinemaScore
          : mode === "concert"
            ? p.concertScore
            : p.distance;
      return { place: p, distance: score, id: p.id, block: p.block, row: p.row, col: p.col, band: p.band, aisle: p.aisle, index: p.index };
    });
  bestRun(eligible, count, (run) => {
    const trial = cart.map((i) => ({ ...i }));
    if (
      run.some((v) => addItem(show, trial, v.place, preferred)) ||
      !accept(trial)
    )
      return false;
    best = trial;
    return true;
  });
  return best;
}
export const money = (n: number) =>
  "¥" +
  Number(n).toLocaleString("zh-CN", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });

/**
 * 筛选现场售票处允许销售的票种视图。
 *
 * @param show 场次配置
 * @returns 仅保留现场可售票种的场次副本
 */
export function officeShow(show: Show) {
  const only = show.office?.only;
  return only
    ? { ...show, tickets: show.tickets.filter((t) => only.includes(t.id)) }
    : show;
}

/**
 * 判断现场售票处在指定时间戳是否处于关闭状态。
 *
 * @param show 场次配置
 * @param now 当前毫秒时间戳
 * @returns 若未启用或不在起止窗口内返回 `true`
 */
export function officeClosed(show: Show, now: number) {
  const o = show.office;
  return (
    !o ||
    !!(
      (o.start && Date.parse(o.start) > now) ||
      (o.end && Date.parse(o.end) <= now)
    )
  );
}

/** 现场售票结算附加信息 */
export type CounterSale = {
  /** 结算方式 */
  method: "现金" | "刷卡机" | "赠票";
  /** 折扣百分比（0–100，表示减免比例） */
  discount: number;
  /** 手动覆盖总价（元；`null` 表示不覆盖） */
  override: number | null;
};

/**
 * 根据可选的现场售票改价/折扣/赠票规则计算最终应付金额（单位：分）。
 *
 * @param cents 原始总金额（分）
 * @param sale 现场售票结算参数
 * @returns 应付金额（分）
 */
export function payable(cents: number, sale?: CounterSale) {
  if (!sale) return cents;
  if (sale.method === "赠票") return 0;
  const base = sale.override === null ? cents : Math.round(sale.override * 100);
  return Math.round((base * (100 - sale.discount)) / 100);
}
