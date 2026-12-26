import { ticketCapacity, stageMetric, bestRun, wholeSeatIds, groupIssue } from "@ep/scenarios/performance";
import { type Plan } from "@itagan/venue-engine";
import { seats, uid } from "@itagan/venue-engine/layout";
import { world } from "@itagan/venue-engine/geometry";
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
  /** 额外限量（`null` 表示不限） */
  quota: number | null;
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
  /** 是否启用防孤座规则 */
  preventSingles?: boolean;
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
  const names = new Set<string>();
  for (const t of show.tickets) {
    if (!t.name.trim() || names.has(t.name.trim()))
      return "票种名称不能为空或重复";
    names.add(t.name.trim());
    if (!price(t.price)) return "金额须为非负数，最多两位小数";
    if (t.perOrder != null && (!Number.isInteger(t.perOrder) || t.perOrder < 1))
      return "票种每单上限须为正整数或留空";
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
    const distanceToStage = stageMetric(area.blocks.map(b => ({
      id: b.id, name: b.name, kind: b.kind, objectType: b.objectType,
      x: b.x * scale, z: b.y * scale,
    })));
    return area.blocks.flatMap((b) => {
      const section = b.section || b.name;
      const basic = { index, area: area.name, section, block: b.id };
      const list = seats(b).map((s) => {
        const pos = world(b, s);
        return {
          ...basic,
          id: s.id,
          band: s.band,
          label: (s.row ? s.row + "排 " : "") + s.num + "座",
          note: s.note,
          accessible: !!s.accessible,
          companion: !!s.companion,
          capacity: 1,
          standing: false,
          row: s.rowIndex,
          col: s.columnIndex,
          aisle: s.aisleBefore,
          distance: distanceToStage(pos.x * scale, pos.y * scale, s.x * scale, s.rowIndex * b.step * scale),
        };
      });
      if (b.kind === "standing")
        list.push({
          ...basic,
          id: b.id,
          band: b.band,
          label: "站区",
          note: "",
          accessible: false,
          companion: false,
          capacity: b.capacity,
          standing: true,
          row: 0,
          col: 0,
          aisle: false,
          distance: Infinity,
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
  const options = priceOptions(show, place.band);
  if (!options.length) return "该价位区未关联票种，暂不可选";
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
  const eligible = places.filter(
    (p) =>
      !whole.has(p.id) &&
      !p.standing &&
      !p.accessible &&
      !p.companion &&
      !taken.has(p.id) &&
      priceOptions(show, p.band).length,
  );
  bestRun(eligible, count, (run) => {
    const trial = cart.map((i) => ({ ...i }));
    if (run.some((v) => addItem(show, trial, v, preferred)) || !accept(trial))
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
