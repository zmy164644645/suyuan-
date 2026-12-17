import { createApp } from "vue";
import ElementPlus from "element-plus";
import zhCn from "element-plus/es/locale/lang/zh-cn";
import "element-plus/dist/index.css";
import { Monitor, EditPen, Search } from "@element-plus/icons-vue";
import App from "./App.vue";
import router from "./router/index.js";
import "./style.css";

const app = createApp(App);
app.component("Monitor", Monitor);
app.component("EditPen", EditPen);
app.component("Search", Search);

app.use(router);
app.use(ElementPlus, {
  locale: zhCn,
});
app.mount("#app");