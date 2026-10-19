import { createRouter, createWebHistory } from "vue-router";
import LoginView from "@/views/LoginView.vue";
import SelectionView from "@/views/SelectionView.vue";
import RoomListView from "@/views/RoomListView.vue";
import GameView from "@/views/GameView.vue";
import ReplayView from "@/views/ReplayView.vue";
import BotsView from "@/views/BotsView.vue";
import SettingsView from "@/views/SettingsView.vue";
import AdminExtensionsView from "@/views/AdminExtensionsView.vue";
import AdminExtensionStoreView from "@/views/AdminExtensionStoreView.vue";
import AdminUsersView from "@/views/AdminUsersView.vue";
import AdminAuditView from "@/views/AdminAuditView.vue";
import { gameRegistry } from "@engine/extension-host";
import { refreshRemoteExtensions } from "@/extensionBundles/remoteExtensions";

const routes = [
  {
    path: "/",
    redirect: "/selection",
  },
  {
    path: "/login",
    name: "Login",
    component: LoginView,
  },
  {
    path: "/selection",
    name: "Selection",
    component: SelectionView,
  },
  {
    path: "/rooms/:gameType",
    name: "RoomList",
    component: RoomListView,
  },
  {
    path: "/game/:gameType/:roomId",
    name: "Game",
    component: GameView,
  },
  {
    path: "/bots",
    name: "Bots",
    component: BotsView,
  },
  {
    path: "/settings",
    name: "Settings",
    component: SettingsView,
  },
  {
    path: "/admin/extensions",
    name: "AdminExtensions",
    component: AdminExtensionsView,
  },
  {
    path: "/admin/extensions/store",
    name: "AdminExtensionStore",
    component: AdminExtensionStoreView,
  },
  {
    path: "/admin/users",
    name: "AdminUsers",
    component: AdminUsersView,
  },
  {
    path: "/admin/audit",
    name: "AdminAudit",
    component: AdminAuditView,
  },
  {
    path: "/replay/:gameType/:recordId?",
    name: "ReplayPage",
    component: ReplayView,
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

// Guard for authentication
router.beforeEach((to, _from, next) => {
  const isAuthenticated = !!localStorage.getItem("game_token");
  const isGuest = localStorage.getItem("game_is_guest") === "true";
  if (to.name !== "Login" && !isAuthenticated) {
    next({ name: "Login" });
  } else if (to.name === "Login" && isAuthenticated) {
    next({ name: "Selection" });
  } else if (
    (to.name === "Bots" ||
      to.name === "AdminExtensions" ||
      to.name === "AdminExtensionStore" ||
      to.name === "AdminUsers") &&
    isGuest
  ) {
    next({ name: "Selection" });
  } else {
    next();
  }
});

// 知らないゲームの画面（管理画面でインストールされたばかりのゲームの部屋の URL など）を開くときは、
// サーバーの拡張機能の一覧を読み直してから画面を出す
router.beforeEach(async (to) => {
  const gameType = to.params.gameType;
  if (typeof gameType === "string" && !gameRegistry.getDefinition(gameType)) {
    await refreshRemoteExtensions();
  }
});

export default router;
