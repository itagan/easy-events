import { createRouter, createWebHashHistory } from "vue-router";
import ShowDetail from "./pages/ShowDetail.vue";
import Seats from "./pages/Seats.vue";
import Confirm from "./pages/Confirm.vue";
import Result from "./pages/Result.vue";

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", redirect: "/shows/demo-a" },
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
