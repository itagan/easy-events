import { createDemoVenues } from "./data.js";

const venues = createDemoVenues();

const state = {
  venueKey: "theater", // "theater" | "stadium"
  route: "detail", // "detail" | "seats" | "confirm" | "result"
  sessionId: "th-1",
  floorId: "f1",
  activeZoneId: null, // For stadium drill-down into a specific stand
  priceFilter: "all", // "all" | bandId
  cart: [], // { kind: "seat" | "standing", placeId, zoneId, zoneName, floorId, bandId, rowLabel?, seatLabel?, ticketId, qty }
  conflictIds: new Set(),
  extraSelected: false,
  lock: null, // { id, expiresAt, timer }
  lockRemainingSec: 900,
  lockExpired: false,
  networkError: false,
  order: null, // { id, totalCents, items }
  zoom: 1,
  panX: 0,
  panY: 0,
  sheet: null, // null | { type, ... }
};

const appEl = document.getElementById("app");
const sheetRoot = document.getElementById("sheet-root");
const toastRoot = document.getElementById("toast-root");
const phoneFrame = document.getElementById("phone-frame");

// =========================================================================
// Helpers
// =========================================================================
function venue() {
  return venues[state.venueKey];
}

function currentSession() {
  const v = venue();
  return v.sessions.find((s) => s.id === state.sessionId) || v.sessions[0];
}

function formatYuan(cents) {
  const val = cents / 100;
  return Number.isInteger(val) ? `¥${val.toLocaleString("zh-CN")}` : `¥${val.toFixed(2)}`;
}

function bandById(id) {
  return venue().bands.find((b) => b.id === id);
}

function ticketOptionsForBand(bandId) {
  const v = venue();
  const links = v.linksCents[bandId] || {};
  return v.tickets
    .filter((t) => Object.hasOwn(links, t.id))
    .map((t) => ({
      ...t,
      priceCents: links[t.id] === null ? t.priceCents : links[t.id],
    }));
}

function itemUnitCents(item) {
  const opts = ticketOptionsForBand(item.bandId);
  const found = opts.find((t) => t.id === item.ticketId);
  return found ? found.priceCents : 0;
}

function cartTotalQty() {
  return state.cart.reduce((sum, it) => sum + it.qty, 0);
}

function cartTotalCents() {
  const seatsCents = state.cart.reduce((sum, it) => sum + itemUnitCents(it) * it.qty, 0);
  const extraCents = state.extraSelected && venue().extra ? venue().extra.priceCents : 0;
  return seatsCents + extraCents;
}

function showToast(msg, isError = false) {
  const pill = document.createElement("div");
  pill.className = `toast-pill${isError ? " is-error" : ""}`;
  pill.textContent = msg;
  toastRoot.appendChild(pill);
  setTimeout(() => pill.remove(), 2400);
}

function resetCamera() {
  state.zoom = 1;
  state.panX = 0;
  state.panY = 0;
}

function switchVenue(key) {
  if (state.venueKey === key) return;
  clearLockTimer();
  state.venueKey = key;
  const v = venues[key];
  state.sessionId = v.sessions[0].id;
  state.floorId = v.floors[0].id;
  state.activeZoneId = null;
  state.priceFilter = "all";
  state.cart = [];
  state.conflictIds.clear();
  state.extraSelected = false;
  state.lock = null;
  state.order = null;
  state.networkError = false;
  state.sheet = null;
  resetCamera();
  syncToolbar();
  render();
}

function clearLockTimer() {
  if (state.lock?.timer) {
    clearInterval(state.lock.timer);
  }
}

// =========================================================================
// Business Rules: Accessible Pairing, Limits, Prevent Singles
// =========================================================================
function validateTicketLimit(ticketId, addQty) {
  const v = venue();
  const totalAfter = cartTotalQty() + addQty;
  if (totalAfter > v.limit) {
    showToast(`每单最多限购 ${v.limit} 张`, true);
    return false;
  }
  const ticket = v.tickets.find((t) => t.id === ticketId);
  if (ticket?.perOrder) {
    const currentTicketQty = state.cart
      .filter((it) => it.ticketId === ticketId)
      .reduce((s, it) => s + it.qty, 0);
    if (currentTicketQty + addQty > ticket.perOrder) {
      showToast(`「${ticket.name}」每单限购 ${ticket.perOrder} 张`, true);
      return false;
    }
  }
  return true;
}

function hasWheelchairSelected() {
  const v = venue();
  return state.cart.some((it) => {
    const s = v.seats.find((seat) => seat.id === it.placeId);
    return s?.accessible === "wheelchair";
  });
}

function checkOrphanSeat(candidateSeatId) {
  const v = venue();
  if (!v.preventSingles) return false;
  const seat = v.seats.find((s) => s.id === candidateSeatId);
  if (!seat) return false;
  const rowSeats = v.seats
    .filter((s) => s.zoneId === seat.zoneId && s.rowLabel === seat.rowLabel)
    .sort((a, b) => Number(a.seatLabel) - Number(b.seatLabel));
  const selectedSet = new Set(state.cart.map((c) => c.placeId));
  selectedSet.add(candidateSeatId);

  const isOccupied = (s) => s.status !== "available" || selectedSet.has(s.id);
  for (let i = 1; i < rowSeats.length - 1; i++) {
    const curr = rowSeats[i];
    if (!isOccupied(curr)) {
      const prev = rowSeats[i - 1];
      const next = rowSeats[i + 1];
      // Check adjacent (no wide aisle gap > 32)
      const closeLeft = Math.abs(curr.x - prev.x) <= 32;
      const closeRight = Math.abs(next.x - curr.x) <= 32;
      if ((isOccupied(prev) || !closeLeft) && (isOccupied(next) || !closeRight) && (closeLeft || closeRight)) {
        if (Math.abs(Number(curr.seatLabel) - Number(seat.seatLabel)) === 1) {
          return true;
        }
      }
    }
  }
  return false;
}

function addOrToggleSeat(seatId) {
  const v = venue();
  const seat = v.seats.find((s) => s.id === seatId);
  if (!seat) return;

  if (seat.status === "sold") {
    showToast("该座位已售出，请选择其他座位", true);
    return;
  }
  if (seat.status === "reserved") {
    showToast("该座位暂不可售（场馆预留）", true);
    return;
  }

  const existingIdx = state.cart.findIndex((it) => it.placeId === seatId);
  if (existingIdx >= 0) {
    // Removing seat
    state.cart.splice(existingIdx, 1);
    state.conflictIds.delete(seatId);
    if (seat.accessible === "wheelchair") {
      const hasCompanion = state.cart.some((it) => {
        const s = v.seats.find((x) => x.id === it.placeId);
        return s?.accessible === "companion";
      });
      if (hasCompanion) {
        showToast("已移除轮椅位，请同时移除或补充陪同座", true);
      }
    }
    render();
    return;
  }

  // Accessible companion pairing check
  if (seat.accessible === "companion" && !hasWheelchairSelected()) {
    showToast("陪同座需搭配轮椅席位一同购买，请先选择轮椅位", true);
    return;
  }

  const options = ticketOptionsForBand(seat.bandId);
  if (options.length === 0) {
    showToast("该价位区暂未关联可售票种", true);
    return;
  }

  if (options.length === 1) {
    if (!validateTicketLimit(options[0].id, 1)) return;
    if (checkOrphanSeat(seatId)) {
      showToast("提示：该选法可能留下单个孤立空座");
    }
    state.cart.push({
      kind: "seat",
      placeId: seat.id,
      zoneId: seat.zoneId,
      zoneName: seat.zoneName,
      floorId: seat.floorId,
      bandId: seat.bandId,
      rowLabel: seat.rowLabel,
      seatLabel: seat.seatLabel,
      ticketId: options[0].id,
      qty: 1,
    });
    showToast(`已选 ${seat.zoneName} ${seat.rowLabel}排${seat.seatLabel}座`);
    render();
  } else {
    state.sheet = { type: "ticket", seat, options };
    renderSheet();
  }
}

function addSeatWithTicket(seat, ticketId) {
  if (!validateTicketLimit(ticketId, 1)) return;
  if (checkOrphanSeat(seat.id)) {
    showToast("提示：该选法可能留下单个孤立空座");
  }
  const existing = state.cart.find((it) => it.placeId === seat.id);
  if (existing) {
    existing.ticketId = ticketId;
  } else {
    state.cart.push({
      kind: "seat",
      placeId: seat.id,
      zoneId: seat.zoneId,
      zoneName: seat.zoneName,
      floorId: seat.floorId,
      bandId: seat.bandId,
      rowLabel: seat.rowLabel,
      seatLabel: seat.seatLabel,
      ticketId,
      qty: 1,
    });
  }
  state.sheet = null;
  renderSheet();
  render();
}

function focusSeatOnMap(placeId) {
  const v = venue();
  const seat = v.seats.find((s) => s.id === placeId);
  if (!seat) return;
  state.floorId = seat.floorId;
  if (v.mode === "zone-first") {
    state.activeZoneId = seat.zoneId;
  }
  state.zoom = 1.65;
  state.panX = 250 - seat.x * 1.1;
  state.panY = 230 - seat.y * 1.1;
  state.sheet = null;
  renderSheet();
  render();
  showToast(`已定位到 ${seat.rowLabel}排${seat.seatLabel}座`);
}

// =========================================================================
// Checkout & Lock Simulation
// =========================================================================
function startCheckout() {
  if (cartTotalQty() === 0) return;
  if (state.conflictIds.size > 0) {
    showToast("请先处理冲突座位再继续确认", true);
    return;
  }
  const v = venue();
  const hasCompanion = state.cart.some(
    (it) => v.seats.find((s) => s.id === it.placeId)?.accessible === "companion",
  );
  if (hasCompanion && !hasWheelchairSelected()) {
    showToast("陪同座不能单独购买，请补充轮椅位或移除陪同座", true);
    return;
  }

  clearLockTimer();
  state.lockRemainingSec = 15 * 60;
  state.lockExpired = false;
  state.networkError = false;
  state.lock = {
    id: `LK-${Math.floor(100000 + Math.random() * 900000)}`,
    timer: setInterval(() => {
      if (state.lockRemainingSec > 0) {
        state.lockRemainingSec -= 1;
        if (state.lockRemainingSec === 0) {
          state.lockExpired = true;
          clearLockTimer();
        }
        if (state.route === "confirm") {
          const el = document.getElementById("lock-countdown-val");
          if (el && !state.lockExpired) {
            el.textContent = formatCountdown(state.lockRemainingSec);
          } else {
            render();
          }
        }
      }
    }, 1000),
  };
  state.route = "confirm";
  state.sheet = null;
  renderSheet();
  syncToolbar();
  render();
}

function formatCountdown(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function releaseLockAndBack() {
  clearLockTimer();
  state.lock = null;
  state.lockExpired = false;
  state.route = "seats";
  syncToolbar();
  render();
}

function submitSimulatedOrder() {
  if (state.lockExpired) {
    showToast("锁座已超时，请返回重新选座", true);
    return;
  }
  if (state.networkError) {
    showToast("网络异常，正在使用原幂等键重试...", true);
    return;
  }
  clearLockTimer();
  state.order = {
    id: `ORD-SIM-${Date.now().toString().slice(-6)}`,
    totalCents: cartTotalCents(),
    items: state.cart.map((it) => ({ ...it, unitCents: itemUnitCents(it) })),
  };
  state.cart = [];
  state.lock = null;
  state.route = "result";
  syncToolbar();
  render();
}

// =========================================================================
// Conflict & Exception Simulators
// =========================================================================
function simulateSeatConflict() {
  state.sheet = null;
  renderSheet();
  const seatItem = state.cart.find((it) => it.kind === "seat");
  if (!seatItem) {
    showToast("请先至少选择 1 个座位再模拟被抢冲突", true);
    return;
  }
  const seat = venue().seats.find((s) => s.id === seatItem.placeId);
  if (seat) seat.status = "sold";
  state.conflictIds.add(seatItem.placeId);
  if (state.route === "confirm") {
    releaseLockAndBack();
  }
  showToast("模拟 409：部分已选座位刚被其他观众抢占", true);
  render();
}

function simulateLockExpired() {
  state.sheet = null;
  renderSheet();
  if (state.route !== "confirm") {
    if (cartTotalQty() === 0) {
      showToast("请先选座并进入确认订单页", true);
      return;
    }
    startCheckout();
  }
  clearLockTimer();
  state.lockRemainingSec = 0;
  state.lockExpired = true;
  showToast("模拟 410：锁座已过期，请返回保留有效座位重选", true);
  render();
}

function simulateNetworkToggle() {
  state.sheet = null;
  renderSheet();
  state.networkError = !state.networkError;
  showToast(state.networkError ? "已开启模拟网络异常状态" : "已恢复模拟网络连接");
  render();
}

// =========================================================================
// Render Pages
// =========================================================================
function render() {
  if (state.route === "detail") renderDetailPage();
  else if (state.route === "seats") renderSeatsPage();
  else if (state.route === "confirm") renderConfirmPage();
  else if (state.route === "result") renderResultPage();
}

function renderDetailPage() {
  const v = venue();
  const sess = currentSession();
  appEl.innerHTML = `
    <div class="page">
      <div class="nav-bar">
        <div class="nav-title-wrap">
          <div class="nav-title">演出详情</div>
          <div class="nav-subtitle">EasyEvents 观众购票端</div>
        </div>
        <div class="nav-actions">
          <button class="pill-action" id="btn-toggle-venue">切换为${v.key === "theater" ? "体育场" : "小剧院"}</button>
        </div>
      </div>

      <div class="scroll-body">
        <div class="hero-card ${v.key === "stadium" ? "is-stadium" : ""}">
          <div class="hero-top">
            <div class="hero-poster">
              <span class="poster-tag">${v.key === "theater" ? "室内乐" : "巡回演唱会"}</span>
              <div class="poster-title">${v.title}</div>
            </div>
            <div class="hero-info">
              <div>
                <h1 class="event-title">${v.title}</h1>
                <div class="event-tags">
                  <span class="tag-chip">${v.tag}</span>
                  <span class="tag-chip">实名电子票</span>
                  <span class="tag-chip">在线选座</span>
                </div>
              </div>
              <div class="event-price tnum">${v.priceRange}</div>
            </div>
          </div>
        </div>

        <div class="detail-section">
          <div class="section-heading">
            <span>选择场次</span>
            <span style="font-size:12px;color:var(--ink-muted);font-weight:400;">已选：${sess.date} ${sess.name}</span>
          </div>
          <div class="session-preview-list">
            ${v.sessions
              .map(
                (s) => `
              <button class="session-item ${s.id === sess.id ? "is-active" : ""} ${s.status === "out" ? "is-soldout" : ""}"
                data-session-id="${s.id}" ${s.status === "out" ? "disabled" : ""}>
                <div>
                  <div class="session-name">${s.date} · ${s.name}</div>
                  <div class="session-sub">${v.venueName}</div>
                </div>
                <span class="status-pill is-${s.status}">${s.label}</span>
              </button>
            `,
              )
              .join("")}
          </div>
        </div>

        <div class="detail-section">
          <div class="section-heading">场馆与购票须知</div>
          <div class="meta-row">
            <div class="meta-label">场馆</div>
            <div class="meta-value">${v.venueName}</div>
          </div>
          <div class="meta-row">
            <div class="meta-label">地址</div>
            <div class="meta-value">${v.address}</div>
          </div>
          <div class="meta-row">
            <div class="meta-label">限购</div>
            <div class="meta-value">每单最多购买 ${v.limit} 张；${v.mode === "direct" ? "小剧院支持直接点选单座与无障碍陪同配对" : "大型体育场支持先选看台分区、再放大选座"}。</div>
          </div>
        </div>
        <div style="height: 16px;"></div>
      </div>

      <div class="bottom-bar">
        <button class="cta-btn is-full" id="btn-go-seats">立即选座购票</button>
      </div>
    </div>
  `;

  document.getElementById("btn-toggle-venue").onclick = () => {
    switchVenue(v.key === "theater" ? "stadium" : "theater");
  };
  document.querySelectorAll("[data-session-id]").forEach((btn) => {
    btn.onclick = () => {
      state.sessionId = btn.dataset.sessionId;
      render();
    };
  });
  document.getElementById("btn-go-seats").onclick = () => {
    state.route = "seats";
    resetCamera();
    syncToolbar();
    render();
  };
}

function renderSeatsPage() {
  const v = venue();
  const sess = currentSession();
  const isMacro = v.mode === "zone-first" && !state.activeZoneId;
  const activeZone = state.activeZoneId ? v.zones?.find((z) => z.id === state.activeZoneId) : null;
  const qty = cartTotalQty();

  appEl.innerHTML = `
    <div class="page">
      <div class="nav-bar">
        <button class="nav-back" id="btn-back-detail" aria-label="返回">←</button>
        <div class="nav-title-wrap">
          <div class="nav-title">${v.title}</div>
          <div class="nav-subtitle">${sess.date} ${sess.name} · ${activeZone ? activeZone.name : v.venueName}</div>
        </div>
        <div class="nav-actions">
          <button class="pill-action" id="btn-switch-session">切场</button>
          <button class="pill-action is-warn" id="btn-sim-menu">模拟异常</button>
        </div>
      </div>

      <div class="picker-controls">
        <div class="floor-row">
          <div class="segmented" role="tablist">
            ${v.floors
              .map(
                (f) => `
              <button class="seg-btn ${state.floorId === f.id && !state.activeZoneId ? "is-active" : ""}" data-floor="${f.id}">
                ${f.name}
              </button>
            `,
              )
              .join("")}
          </div>
          <span class="tnum" style="font-size:11px;color:var(--ink-muted);">缩放 ${Math.round(state.zoom * 100)}%</span>
        </div>

        <div class="price-scroll">
          <button class="price-chip ${state.priceFilter === "all" ? "is-active" : ""}" data-band="all">全部价位</button>
          ${v.bands
            .map(
              (b) => `
            <button class="price-chip ${state.priceFilter === b.id ? "is-active" : ""}" data-band="${b.id}">
              <span class="color-dot" style="background:${b.color}"></span>
              <span>${b.name} ${formatYuan(b.baseCents)}</span>
            </button>
          `,
            )
            .join("")}
        </div>
      </div>

      ${
        state.networkError
          ? `<div class="conflict-banner">
              <span>网络连接中断，部分库存可能未实时同步</span>
              <div class="conflict-actions">
                <button class="mini-btn" id="btn-retry-net">重试</button>
              </div>
            </div>`
          : ""
      }

      ${
        state.conflictIds.size > 0
          ? `<div class="conflict-banner">
              <span>${state.conflictIds.size} 个已选座位已被其他观众抢占</span>
              <div class="conflict-actions">
                <button class="mini-btn" id="btn-locate-conflict">定位</button>
                <button class="mini-btn" id="btn-clear-conflict">移除</button>
              </div>
            </div>`
          : ""
      }

      <div class="map-stage" id="map-stage">
        <div class="map-top-floating">
          ${
            activeZone
              ? `<button class="map-badge is-back" id="btn-back-overview">← 返回全场看台</button>`
              : `<div class="map-badge">舞台方向 ▲ ${isMacro ? "点击看台选座" : "点击座位选座"}</div>`
          }
        </div>

        <svg class="map-svg" id="map-svg" viewBox="0 0 500 470" preserveAspectRatio="xMidYMid meet">
          <g id="map-viewport" transform="translate(${state.panX} ${state.panY}) scale(${state.zoom})">
            ${isMacro ? renderStadiumMacroSvg() : renderSeatMapSvg(activeZone)}
          </g>
        </svg>

        <div class="map-hint-pill">${isMacro ? "单指拖动 · 双指缩放 · 点击看台进入" : "单指拖动 · 双指缩放 · 点击选座"}</div>

        <div class="zoom-controls">
          <button class="zoom-btn" id="btn-zoom-in" aria-label="放大">＋</button>
          <button class="zoom-btn" id="btn-zoom-out" aria-label="缩小">－</button>
          <button class="zoom-btn is-text" id="btn-zoom-fit">全图</button>
        </div>
      </div>

      <div class="legend-bar">
        <span class="legend-item"><span class="legend-swatch" style="background:#10B981"></span>可选</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#FF3B5C;color:#fff">✓</span>已选</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#D1D5DB"></span>已售</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#9CA3AF;color:#fff">×</span>不可售</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#0EA5E9;color:#fff">♿</span>无障碍</span>
      </div>

      <div class="bottom-bar">
        <div class="cart-bar-row">
          <button class="cart-summary-btn" id="btn-open-cart">
            <div class="cart-count-line">
              <span>${qty > 0 ? `已选 ${qty} 张 · 查看明细 ⌃` : "未选座位 · 请在上方图区点选"}</span>
            </div>
            <div class="cart-total-line tnum">
              ${formatYuan(cartTotalCents())}
              <span>${qty > 0 ? "含选座明细" : ""}</span>
            </div>
          </button>
          <button class="cta-btn" id="btn-confirm-seats" ${qty === 0 ? "disabled" : ""}>
            确认选座
          </button>
        </div>
      </div>
    </div>
  `;

  bindSeatPageEvents();
}

function renderStadiumMacroSvg() {
  const v = venue();
  const zones = v.zones.filter((z) => state.floorId === "all" || z.floorId === state.floorId);

  const stageSvg = `
    <g>
      <rect x="145" y="24" width="210" height="44" rx="10" fill="#1F2937" />
      <rect x="220" y="68" width="60" height="34" rx="6" fill="#374151" />
      <text x="250" y="51" text-anchor="middle" fill="#FFFFFF" font-size="13" font-weight="700">主舞台 STAGE</text>
      <text x="250" y="88" text-anchor="middle" fill="#D1D5DB" font-size="10">延伸台</text>
    </g>
  `;

  const zonesSvg = zones
    .map((z) => {
      const band = bandById(z.bandId);
      const dimmed = state.priceFilter !== "all" && state.priceFilter !== z.bandId;
      const fill = z.soldOut ? "#D1D5DB" : band.color;
      const textFill = z.soldOut ? "#6B7280" : "#FFFFFF";
      const subText = z.soldOut
        ? "已售罄"
        : z.kind === "standing"
          ? `站区 余${z.remaining}`
          : `${formatYuan(band.baseCents)} · 可选`;
      return `
        <g class="zone-poly" data-zone-id="${z.id}" opacity="${dimmed ? 0.24 : 1}">
          <rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="10" fill="${fill}" stroke="#FFFFFF" stroke-width="2" />
          <text x="${z.x + z.w / 2}" y="${z.y + z.h / 2 - 4}" text-anchor="middle" fill="${textFill}" font-size="12" font-weight="700">${z.name}</text>
          <text x="${z.x + z.w / 2}" y="${z.y + z.h / 2 + 13}" text-anchor="middle" fill="${textFill}" font-size="10" opacity="0.92">${subText}</text>
        </g>
      `;
    })
    .join("");

  return stageSvg + zonesSvg;
}

function renderSeatMapSvg(activeZone) {
  const v = venue();
  const seats = activeZone
    ? v.seats.filter((s) => s.zoneId === activeZone.id)
    : v.seats.filter((s) => s.floorId === state.floorId);

  const selectedSet = new Set(state.cart.map((c) => c.placeId));

  const stageSvg = `
    <g>
      <path d="M 110 34 Q 250 14 390 34 L 370 76 Q 250 62 130 76 Z" fill="#1F2937" />
      <text x="250" y="56" text-anchor="middle" fill="#FFFFFF" font-size="13" font-weight="700">
        ${activeZone ? `${activeZone.name} · 面向舞台` : "舞台方向 STAGE"}
      </text>
    </g>
  `;

  // Row labels (distinct per zone + rowLabel)
  const seenRows = new Set();
  const rowLabels = [];
  for (const s of seats) {
    const key = `${s.zoneId}:${s.rowLabel}`;
    if (!seenRows.has(key)) {
      seenRows.add(key);
      rowLabels.push(`<text x="${s.x - 18}" y="${s.y + 4}" text-anchor="end" fill="#6B7280" font-size="9" font-weight="600">${s.rowLabel}排</text>`);
    }
  }

  const showNumbers = state.zoom >= 1.2;
  const seatsSvg = seats
    .map((s) => {
      const band = bandById(s.bandId);
      const isSelected = selectedSet.has(s.id);
      const isConflict = state.conflictIds.has(s.id);
      const dimmed = !isSelected && state.priceFilter !== "all" && state.priceFilter !== s.bandId;

      let fill = band ? band.color : "#10B981";
      let stroke = "none";
      let icon = "";

      if (s.status === "sold") {
        fill = "#D1D5DB";
      } else if (s.status === "reserved") {
        fill = "#9CA3AF";
        icon = "×";
      } else if (isSelected) {
        fill = "#FF3B5C";
        stroke = "#FFFFFF";
        icon = "✓";
      } else if (s.accessible) {
        fill = s.accessible === "wheelchair" ? "#0EA5E9" : "#38BDF8";
        icon = s.accessible === "wheelchair" ? "♿" : "陪";
      }

      const labelText = icon || (showNumbers && s.status === "available" ? s.seatLabel : "");

      return `
        <g class="seat-node" data-seat-id="${s.id}" opacity="${dimmed ? 0.22 : 1}">
          <rect x="${s.x - 10}" y="${s.y - 10}" width="20" height="20" rx="5"
            fill="${fill}"
            stroke="${isConflict ? "#DC2626" : stroke}"
            stroke-width="${isConflict ? 3 : isSelected ? 2 : 0}"
            class="${isConflict ? "seat-conflict" : ""}" />
          ${
            labelText
              ? `<text x="${s.x}" y="${s.y + 3.5}" text-anchor="middle" fill="#FFFFFF" font-size="${icon ? 10 : 8.5}" font-weight="700">${labelText}</text>`
              : ""
          }
        </g>
      `;
    })
    .join("");

  return stageSvg + rowLabels.join("") + seatsSvg;
}

function bindSeatPageEvents() {
  document.getElementById("btn-back-detail").onclick = () => {
    state.route = "detail";
    syncToolbar();
    render();
  };
  document.getElementById("btn-switch-session").onclick = () => {
    state.sheet = { type: "sessions" };
    renderSheet();
  };
  document.getElementById("btn-sim-menu").onclick = () => {
    state.sheet = { type: "simulator" };
    renderSheet();
  };

  document.querySelectorAll("[data-floor]").forEach((btn) => {
    btn.onclick = () => {
      state.floorId = btn.dataset.floor;
      state.activeZoneId = null;
      resetCamera();
      render();
    };
  });

  document.querySelectorAll("[data-band]").forEach((btn) => {
    btn.onclick = () => {
      state.priceFilter = btn.dataset.band;
      render();
    };
  });

  const backOverview = document.getElementById("btn-back-overview");
  if (backOverview) {
    backOverview.onclick = () => {
      state.activeZoneId = null;
      state.floorId = "all";
      resetCamera();
      render();
    };
  }

  document.getElementById("btn-zoom-in").onclick = () => {
    state.zoom = Math.min(2.6, +(state.zoom + 0.3).toFixed(2));
    render();
  };
  document.getElementById("btn-zoom-out").onclick = () => {
    state.zoom = Math.max(0.7, +(state.zoom - 0.3).toFixed(2));
    render();
  };
  document.getElementById("btn-zoom-fit").onclick = () => {
    resetCamera();
    render();
  };

  document.getElementById("btn-open-cart").onclick = () => {
    state.sheet = { type: "cart" };
    renderSheet();
  };
  document.getElementById("btn-confirm-seats").onclick = startCheckout;

  const btnRetry = document.getElementById("btn-retry-net");
  if (btnRetry) {
    btnRetry.onclick = () => {
      state.networkError = false;
      showToast("已刷新最新库存状态");
      render();
    };
  }
  const btnLocConflict = document.getElementById("btn-locate-conflict");
  if (btnLocConflict) {
    btnLocConflict.onclick = () => {
      const [firstId] = [...state.conflictIds];
      if (firstId) focusSeatOnMap(firstId);
    };
  }
  const btnClearConflict = document.getElementById("btn-clear-conflict");
  if (btnClearConflict) {
    btnClearConflict.onclick = () => {
      state.cart = state.cart.filter((it) => !state.conflictIds.has(it.placeId));
      state.conflictIds.clear();
      showToast("已移除冲突座位");
      render();
    };
  }

  // Pan & Pinch-Zoom on SVG Stage
  const stage = document.getElementById("map-stage");
  const viewportG = document.getElementById("map-viewport");
  let dragging = false;
  let movedDist = 0;
  let startX = 0;
  let startY = 0;
  let originPanX = 0;
  let originPanY = 0;

  stage.onpointerdown = (e) => {
    if (e.target.closest(".zoom-controls") || e.target.closest(".map-top-floating")) return;
    dragging = true;
    movedDist = 0;
    startX = e.clientX;
    startY = e.clientY;
    originPanX = state.panX;
    originPanY = state.panY;
  };
  stage.onpointermove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    movedDist = Math.hypot(dx, dy);
    if (movedDist > 4) {
      state.panX = originPanX + dx;
      state.panY = originPanY + dy;
      viewportG.setAttribute("transform", `translate(${state.panX} ${state.panY}) scale(${state.zoom})`);
    }
  };
  stage.onpointerup = (e) => {
    if (!dragging) return;
    dragging = false;
    if (movedDist < 8) {
      const seatNode = e.target.closest("[data-seat-id]");
      if (seatNode) {
        addOrToggleSeat(seatNode.dataset.seatId);
        return;
      }
      const zoneNode = e.target.closest("[data-zone-id]");
      if (zoneNode) {
        handleZoneTap(zoneNode.dataset.zoneId);
      }
    }
  };
  stage.onwheel = (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    state.zoom = Math.min(2.6, Math.max(0.7, +(state.zoom + delta).toFixed(2)));
    render();
  };
}

function handleZoneTap(zoneId) {
  const z = venue().zones?.find((x) => x.id === zoneId);
  if (!z) return;
  if (z.soldOut) {
    showToast(`${z.name} 已售罄`, true);
    return;
  }
  if (z.kind === "standing") {
    state.sheet = { type: "standing", zone: z };
    renderSheet();
    return;
  }
  state.activeZoneId = z.id;
  state.floorId = z.floorId;
  resetCamera();
  render();
}

function renderConfirmPage() {
  const v = venue();
  const sess = currentSession();
  const total = cartTotalCents();

  appEl.innerHTML = `
    <div class="page">
      <div class="nav-bar">
        <button class="nav-back" id="btn-back-seats">←</button>
        <div class="nav-title-wrap">
          <div class="nav-title">确认订单</div>
          <div class="nav-subtitle">锁座单号 ${state.lock?.id || "LK-DEMO"}</div>
        </div>
        <div class="nav-actions">
          <button class="pill-action is-warn" id="btn-sim-confirm">模拟异常</button>
        </div>
      </div>

      <div class="countdown-banner ${state.lockExpired ? "is-expired" : ""}">
        <span>${state.lockExpired ? "锁座已超时，座位已释放" : "座位已锁定，请在倒计时内确认提交"}</span>
        <span class="tnum" id="lock-countdown-val">${state.lockExpired ? "00:00" : formatCountdown(state.lockRemainingSec)}</span>
      </div>

      <div class="scroll-body">
        <div class="sim-notice">
          本页面为本地模拟核单与交易演示，不连接真实支付通道，不产生真实扣款。
        </div>

        <div class="detail-section">
          <div class="section-heading">${v.title}</div>
          <div class="meta-row">
            <div class="meta-label">场次</div>
            <div class="meta-value">${sess.date} · ${sess.name}</div>
          </div>
          <div class="meta-row">
            <div class="meta-label">场馆</div>
            <div class="meta-value">${v.venueName}</div>
          </div>
        </div>

        <div class="detail-section">
          <div class="section-heading">已锁座位明细 (${cartTotalQty()} 张)</div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${state.cart
              .map((it) => {
                const ticket = v.tickets.find((t) => t.id === it.ticketId);
                return `
                  <div class="cart-item">
                    <div class="cart-item-main">
                      <div class="cart-item-title">
                        ${it.kind === "standing" ? `${it.zoneName}（站区 ×${it.qty}）` : `${it.zoneName} ${it.rowLabel}排${it.seatLabel}座`}
                      </div>
                      <div class="cart-item-sub">${ticket?.name || "标准票"}</div>
                    </div>
                    <div class="tnum" style="font-weight:700;">${formatYuan(itemUnitCents(it) * it.qty)}</div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>

        ${
          v.extra
            ? `<div class="detail-section">
                <div class="section-heading">可选周边附加项</div>
                <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer;">
                  <div>
                    <div style="font-weight:600;font-size:13px;">${v.extra.name}</div>
                    <div style="font-size:12px;color:var(--ink-secondary);">与门票一同现场核销领取</div>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;">
                    <span class="tnum" style="font-weight:700;">${formatYuan(v.extra.priceCents)}</span>
                    <input type="checkbox" id="chk-extra" ${state.extraSelected ? "checked" : ""} style="width:18px;height:18px;" />
                  </div>
                </label>
              </div>`
            : ""
        }
        <div style="height: 16px;"></div>
      </div>

      <div class="bottom-bar">
        <div class="cart-bar-row">
          <div>
            <div style="font-size:12px;color:var(--ink-secondary);">模拟应付总额</div>
            <div class="cart-total-line tnum">${formatYuan(total)}</div>
          </div>
          ${
            state.lockExpired
              ? `<button class="cta-btn" id="btn-expired-back">返回重新选座</button>`
              : `<button class="cta-btn" id="btn-submit-order">提交模拟订单</button>`
          }
        </div>
      </div>
    </div>
  `;

  document.getElementById("btn-back-seats").onclick = releaseLockAndBack;
  document.getElementById("btn-sim-confirm").onclick = () => {
    state.sheet = { type: "simulator" };
    renderSheet();
  };
  const chkExtra = document.getElementById("chk-extra");
  if (chkExtra) {
    chkExtra.onchange = () => {
      state.extraSelected = chkExtra.checked;
      render();
    };
  }
  const btnSubmit = document.getElementById("btn-submit-order");
  if (btnSubmit) btnSubmit.onclick = submitSimulatedOrder;
  const btnExp = document.getElementById("btn-expired-back");
  if (btnExp) btnExp.onclick = releaseLockAndBack;
}

function renderResultPage() {
  const v = venue();
  const sess = currentSession();
  const ord = state.order;
  appEl.innerHTML = `
    <div class="page">
      <div class="nav-bar">
        <div class="nav-title-wrap">
          <div class="nav-title">模拟交易结果</div>
          <div class="nav-subtitle">订单号 ${ord?.id || "ORD-SIM"}</div>
        </div>
      </div>

      <div class="scroll-body">
        <div class="result-hero">
          <div class="result-icon">✓</div>
          <h2 style="margin:0 0 6px;font-size:18px;">模拟下单成功</h2>
          <p style="margin:0;color:var(--ink-secondary);font-size:13px;">
            本订单为 H5 原型本地模拟结果，未产生真实扣款或出票。
          </p>
          <div class="qr-box">模拟电子票二维码<br/>${ord?.id || ""}</div>
        </div>

        <div class="detail-section">
          <div class="section-heading">订单摘要</div>
          <div class="meta-row">
            <div class="meta-label">演出</div>
            <div class="meta-value">${v.title}</div>
          </div>
          <div class="meta-row">
            <div class="meta-label">场次</div>
            <div class="meta-value">${sess.date} · ${sess.name}</div>
          </div>
          <div class="meta-row">
            <div class="meta-label">实付</div>
            <div class="meta-value tnum" style="font-weight:700;color:var(--brand);">${formatYuan(ord?.totalCents || 0)}</div>
          </div>
        </div>
      </div>

      <div class="bottom-bar">
        <button class="cta-btn is-full" id="btn-finish-home">返回演出详情</button>
      </div>
    </div>
  `;

  document.getElementById("btn-finish-home").onclick = () => {
    state.route = "detail";
    state.order = null;
    syncToolbar();
    render();
  };
}

// =========================================================================
// Bottom Sheets (Ticket Type, Standing Qty, Cart Drawer, Sessions, Simulator)
// =========================================================================
function renderSheet() {
  if (!state.sheet) {
    sheetRoot.innerHTML = "";
    return;
  }
  const s = state.sheet;
  let title = "";
  let body = "";

  if (s.type === "ticket") {
    title = `选择票种 · ${s.seat.rowLabel}排${s.seat.seatLabel}座`;
    body = s.options
      .map(
        (opt) => `
      <button class="ticket-option" data-pick-ticket="${opt.id}">
        <div>
          <div class="ticket-name">${opt.name}</div>
          <div class="ticket-desc">${opt.desc}</div>
        </div>
        <div class="ticket-price tnum">${opt.priceCents === 0 ? "免费 ¥0" : formatYuan(opt.priceCents)}</div>
      </button>
    `,
      )
      .join("");
  } else if (s.type === "standing") {
    const existing = state.cart.find((it) => it.placeId === s.zone.id);
    const currentQty = existing ? existing.qty : 1;
    const opt = ticketOptionsForBand(s.zone.bandId)[0];
    title = `${s.zone.name} · 选择数量`;
    body = `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;">
        <div>
          <div style="font-weight:600;">${opt.name}</div>
          <div style="font-size:12px;color:var(--ink-secondary);">余票 ${s.zone.remaining} 张 · 单价 ${formatYuan(opt.priceCents)}</div>
        </div>
        <div class="stepper">
          <button id="st-minus">−</button>
          <span id="st-qty" class="tnum">${currentQty}</span>
          <button id="st-plus">＋</button>
        </div>
      </div>
      <button class="cta-btn is-full" id="st-confirm">确认添加站区票</button>
    `;
  } else if (s.type === "cart") {
    title = `已选明细 (${cartTotalQty()} 张)`;
    if (state.cart.length === 0) {
      body = `<div style="padding:24px 0;text-align:center;color:var(--ink-muted);">暂未选择任何座位</div>`;
    } else {
      body = state.cart
        .map((it) => {
          const isConf = state.conflictIds.has(it.placeId);
          const ticket = venue().tickets.find((t) => t.id === it.ticketId);
          const opts = ticketOptionsForBand(it.bandId);
          return `
            <div class="cart-item ${isConf ? "is-conflict" : ""}">
              <div class="cart-item-main">
                <div class="cart-item-title">
                  ${it.kind === "standing" ? `${it.zoneName} ×${it.qty}` : `${it.zoneName} ${it.rowLabel}排${it.seatLabel}座`}
                </div>
                <div class="cart-item-sub">
                  <span class="tnum">${formatYuan(itemUnitCents(it) * it.qty)}</span>
                  ${
                    opts.length > 1
                      ? `<button class="ticket-switch-chip" data-switch-ticket="${it.placeId}">${ticket?.name} ▾</button>`
                      : `<span>${ticket?.name}</span>`
                  }
                  ${isConf ? `<span style="color:#b91c1c;font-weight:600;">已被抢占</span>` : ""}
                </div>
              </div>
              <div class="cart-item-actions">
                ${it.kind === "seat" ? `<button class="icon-action" data-locate-seat="${it.placeId}">定位</button>` : ""}
                <button class="icon-action" data-remove-item="${it.placeId}">移除</button>
              </div>
            </div>
          `;
        })
        .join("");
    }
  } else if (s.type === "sessions") {
    title = "切换演出场次";
    body = venue()
      .sessions.map(
        (sess) => `
        <button class="session-item ${sess.id === state.sessionId ? "is-active" : ""} ${sess.status === "out" ? "is-soldout" : ""}"
          data-switch-sess="${sess.id}" ${sess.status === "out" ? "disabled" : ""}>
          <div>
            <div class="session-name">${sess.date} · ${sess.name}</div>
            <div class="session-sub">${sess.id === state.sessionId ? "当前场次" : "点击切换并隔离清空当前选座"}</div>
          </div>
          <span class="status-pill is-${sess.status}">${sess.label}</span>
        </button>
      `,
      )
      .join("");
  } else if (s.type === "simulator") {
    title = "异常与冲突状态模拟 (M0 演示)";
    body = `
      <button class="ticket-option" id="sim-conflict">
        <div>
          <div class="ticket-name">模拟座位被抢 (409 Conflict)</div>
          <div class="ticket-desc">将已选座位标记为被他人抢走，保留其余有效座位并提示定位移除</div>
        </div>
      </button>
      <button class="ticket-option" id="sim-expired">
        <div>
          <div class="ticket-name">模拟锁座超时 (410 Lock Expired)</div>
          <div class="ticket-desc">触发确认页倒计时归零，展示超时恢复引导</div>
        </div>
      </button>
      <button class="ticket-option" id="sim-network">
        <div>
          <div class="ticket-name">${state.networkError ? "恢复网络连接" : "模拟网络异常"}</div>
          <div class="ticket-desc">展示断网重试提示并保护已选状态不丢失</div>
        </div>
      </button>
    `;
  }

  sheetRoot.innerHTML = `
    <div class="sheet-backdrop" id="sheet-backdrop">
      <div class="sheet-panel" role="dialog" aria-modal="true">
        <div class="sheet-header">
          <div class="sheet-title">${title}</div>
          <button class="sheet-close" id="sheet-close" aria-label="关闭">✕</button>
        </div>
        <div class="sheet-body">${body}</div>
      </div>
    </div>
  `;

  document.getElementById("sheet-backdrop").onclick = (e) => {
    if (e.target.id === "sheet-backdrop") {
      state.sheet = null;
      renderSheet();
    }
  };
  document.getElementById("sheet-close").onclick = () => {
    state.sheet = null;
    renderSheet();
  };

  // Bind sheet-specific actions
  if (s.type === "ticket") {
    document.querySelectorAll("[data-pick-ticket]").forEach((btn) => {
      btn.onclick = () => addSeatWithTicket(s.seat, btn.dataset.pickTicket);
    });
  } else if (s.type === "standing") {
    let qtyVal = Number(document.getElementById("st-qty").textContent);
    document.getElementById("st-minus").onclick = () => {
      if (qtyVal > 1) {
        qtyVal -= 1;
        document.getElementById("st-qty").textContent = String(qtyVal);
      }
    };
    document.getElementById("st-plus").onclick = () => {
      if (qtyVal < venue().limit) {
        qtyVal += 1;
        document.getElementById("st-qty").textContent = String(qtyVal);
      } else {
        showToast(`每单最多 ${venue().limit} 张`, true);
      }
    };
    document.getElementById("st-confirm").onclick = () => {
      const opt = ticketOptionsForBand(s.zone.bandId)[0];
      const existingIdx = state.cart.findIndex((it) => it.placeId === s.zone.id);
      const prevQty = existingIdx >= 0 ? state.cart[existingIdx].qty : 0;
      if (!validateTicketLimit(opt.id, qtyVal - prevQty)) return;
      const item = {
        kind: "standing",
        placeId: s.zone.id,
        zoneId: s.zone.id,
        zoneName: s.zone.name,
        floorId: s.zone.floorId,
        bandId: s.zone.bandId,
        ticketId: opt.id,
        qty: qtyVal,
      };
      if (existingIdx >= 0) state.cart[existingIdx] = item;
      else state.cart.push(item);
      state.sheet = null;
      renderSheet();
      showToast(`已选择 ${s.zone.name} ×${qtyVal}`);
      render();
    };
  } else if (s.type === "cart") {
    document.querySelectorAll("[data-locate-seat]").forEach((btn) => {
      btn.onclick = () => focusSeatOnMap(btn.dataset.locateSeat);
    });
    document.querySelectorAll("[data-remove-item]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.removeItem;
        state.cart = state.cart.filter((it) => it.placeId !== id);
        state.conflictIds.delete(id);
        renderSheet();
        render();
      };
    });
    document.querySelectorAll("[data-switch-ticket]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.switchTicket;
        const seat = venue().seats.find((x) => x.id === id);
        if (seat) {
          state.sheet = { type: "ticket", seat, options: ticketOptionsForBand(seat.bandId) };
          renderSheet();
        }
      };
    });
  } else if (s.type === "sessions") {
    document.querySelectorAll("[data-switch-sess]").forEach((btn) => {
      btn.onclick = () => {
        const nextId = btn.dataset.switchSess;
        if (nextId === state.sessionId) {
          state.sheet = null;
          renderSheet();
          return;
        }
        if (cartTotalQty() > 0 && !window.confirm("切换场次将清空当前已选座位，是否继续？")) {
          return;
        }
        state.sessionId = nextId;
        state.cart = [];
        state.conflictIds.clear();
        state.sheet = null;
        renderSheet();
        showToast("已切换场次并隔离购物车");
        render();
      };
    });
  } else if (s.type === "simulator") {
    document.getElementById("sim-conflict").onclick = simulateSeatConflict;
    document.getElementById("sim-expired").onclick = simulateLockExpired;
    document.getElementById("sim-network").onclick = simulateNetworkToggle;
  }
}

// =========================================================================
// Preview Toolbar & Hash Sync
// =========================================================================
function syncToolbar() {
  document.querySelectorAll("[data-venue]").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.venue === state.venueKey);
  });
  document.querySelectorAll("[data-route]").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.route === state.route);
  });
}

document.querySelectorAll("[data-width]").forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll("[data-width]").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    phoneFrame.style.setProperty("--frame-width", `${btn.dataset.width}px`);
  };
});

document.querySelectorAll("[data-venue]").forEach((btn) => {
  btn.onclick = () => switchVenue(btn.dataset.venue);
});

document.querySelectorAll("[data-route]").forEach((btn) => {
  btn.onclick = () => {
    const r = btn.dataset.route;
    if (r === "confirm") {
      if (cartTotalQty() === 0) {
        // Auto-pick 1 demo seat for quick confirm preview
        const firstAvail = venue().seats.find((s) => s.status === "available");
        if (firstAvail) addOrToggleSeat(firstAvail.id);
      }
      startCheckout();
      return;
    }
    state.route = r;
    syncToolbar();
    render();
  };
});

function initFromHash() {
  const hash = location.hash.replace(/^#/, "");
  if (hash.startsWith("stadium")) {
    state.venueKey = "stadium";
    state.sessionId = venues.stadium.sessions[0].id;
    state.floorId = venues.stadium.floors[0].id;
  }
  if (hash.endsWith("/seats")) {
    state.route = "seats";
  }
}

initFromHash();
syncToolbar();
render();
