import { createApp } from "vue";
import Root from "./Root.vue";
import { dataKey } from "./data";
import { createMockApi } from "./data/mock";
import "./style.css";
createApp(Root).provide(dataKey, createMockApi()).mount("#app");
