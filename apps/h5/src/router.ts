import { createRouter, createWebHashHistory } from "vue-router";
import { closeToast } from "vant";

/** H5 观众端哈希路由表（路由级懒加载，非选座页不预下载 PixiJS 与查看器） */
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", redirect: "/shows/demo-a" },
    {
      path: "/orders",
      name: "orders",
      component: () => import("./pages/Orders/Orders.vue"),
    },
    {
      path: "/series/:seriesId",
      name: "series",
      component: () => import("./pages/ShowDetail/ShowDetail.vue"),
    },
    {
      path: "/shows/:showId",
      name: "detail",
      component: () => import("./pages/ShowDetail/ShowDetail.vue"),
    },
    {
      path: "/shows/:showId/seats",
      name: "seats",
      component: () => import("./pages/Seats/Seats.vue"),
    },
    {
      path: "/shows/:showId/confirm/:lockId",
      name: "confirm",
      component: () => import("./pages/Confirm/Confirm.vue"),
    },
    {
      path: "/shows/:showId/orders/:orderId",
      name: "result",
      component: () => import("./pages/Result/Result.vue"),
    },
  ],
});

router.afterEach(() => {
  closeToast();
});
