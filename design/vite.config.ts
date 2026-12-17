import vue from "@vitejs/plugin-vue2";
export default {
  plugins: [vue()],
  server: { port: 5179, strictPort: true },
};
