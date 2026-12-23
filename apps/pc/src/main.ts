import { createApp } from "vue";
import Root from "./Root.vue";
import { dataKey } from "./data";
import { createDataApi } from "./data/config";
import "./style.less";
createApp(Root)
  .provide(
    dataKey,
    createDataApi({
      VITE_DATA_SOURCE: import.meta.env.VITE_DATA_SOURCE,
      VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
      VITE_API_TOKEN: import.meta.env.VITE_API_TOKEN,
    }),
  )
  .mount("#app");
