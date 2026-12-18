import { createRouter, createWebHashHistory } from "vue-router";
import ShowDetail from "./pages/ShowDetail.vue";
import Seats from "./pages/Seats.vue";
import Confirm from "./pages/Confirm.vue";
import Result from "./pages/Result.vue";
import Orders from "./pages/Orders.vue";

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", redirect: "/shows/demo-a" },
    { path: "/orders", name: "orders", component: Orders },
    { path: "/shows/:showId", name: "detail", component: ShowDetail },
    { path: "/shows/:showId/seats", name: "seats", component: Seats },
    {
      path: "/shows/:showId/confirm/:lockId",
      name: "confirm",
      component: Confirm,
    },
    {
      path: "/shows/:showId/orders/:orderId",
      name: "result",
      component: Result,
    },
  ],
});
