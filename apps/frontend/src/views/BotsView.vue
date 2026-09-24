<template>
  <v-app>
    <v-app-bar flat border="none" color="surface">
      <v-btn icon="mdi-arrow-left" variant="text" data-testid="back" @click="back" />
      <v-app-bar-title :class="mobile ? 'text-h6' : 'text-h5'" class="font-weight-bold">
        <v-icon icon="mdi-robot" color="primary" class="mr-2" />
        {{ $t("bots.title") }}
      </v-app-bar-title>
      <div v-if="!mobile" class="px-4 text-body-2 text-medium-emphasis">
        {{ $t("common.logged_in_as", { username: authStore.username }) }}
      </div>
    </v-app-bar>

    <v-main style="height: 100vh; height: 100dvh; overflow-y: auto">
      <v-container class="pa-3 pa-sm-6" style="max-width: 960px">
        <p class="text-body-1 text-medium-emphasis mb-6">{{ $t("bots.description") }}</p>

        <div class="d-flex align-center mb-4">
          <h2 class="text-h5 font-weight-bold">{{ $t("bots.nav") }}</h2>
          <v-spacer />
          <v-btn
            icon="mdi-refresh"
            variant="text"
            size="small"
            :loading="botStore.loading"
            @click="reload"
          />
          <v-btn
            color="primary"
            variant="flat"
            prepend-icon="mdi-plus"
            class="ml-2 rounded-lg"
            data-testid="open-register"
            @click="openRegister"
          >
            {{ $t("bots.register") }}
          </v-btn>
        </div>

        <v-alert v-if="error" type="error" variant="tonal" class="mb-4" data-testid="error">
          {{ error }}
        </v-alert>

        <v-sheet
          v-if="!botStore.loading && botStore.mine.length === 0"
          class="text-center pa-6 pa-sm-12 rounded-xl"
          color="transparent"
          data-testid="empty"
        >
          <v-icon icon="mdi-robot-off" size="64" color="medium-emphasis" class="mb-4" />
          <p class="text-body-1 text-medium-emphasis">{{ $t("bots.empty") }}</p>
        </v-sheet>

        <v-row v-else>
          <v-col v-for="bot in botStore.mine" :key="bot.id" cols="12" md="6">
            <v-card class="rounded-xl pa-2" border="none" :data-testid="`bot-${bot.id}`">
              <v-card-item>
                <template #prepend>
                  <v-badge :color="bot.online ? 'success' : 'grey'" dot offset-x="2" offset-y="2">
                    <v-icon icon="mdi-robot" size="32" color="primary" />
                  </v-badge>
                </template>
                <v-card-title class="font-weight-bold">{{ bot.name }}</v-card-title>
                <v-card-subtitle>
                  <span :class="bot.online ? 'text-success' : 'text-medium-emphasis'">
                    {{ bot.online ? $t("bots.online") : $t("bots.offline") }}
                  </span>
                  ·
                  {{
                    bot.visibility === "public" ? $t("bots.public_short") : $t("bots.private_short")
                  }}
                </v-card-subtitle>
              </v-card-item>
              <v-card-text class="pt-0">
                <v-chip
                  v-for="type in bot.gameTypes"
                  :key="type"
                  size="small"
                  variant="tonal"
                  color="secondary"
                  class="mr-1 mb-1"
                >
                  {{ gameName(type) }}
                </v-chip>
              </v-card-text>
              <v-card-actions>
                <v-btn variant="text" size="small" prepend-icon="mdi-pencil" @click="openEdit(bot)">
                  {{ $t("bots.edit") }}
                </v-btn>
                <v-btn
                  variant="text"
                  size="small"
                  prepend-icon="mdi-key-variant"
                  @click="confirmRotate(bot)"
                >
                  {{ $t("bots.rotate_token") }}
                </v-btn>
                <v-spacer />
                <v-btn
                  variant="text"
                  size="small"
                  color="error"
                  prepend-icon="mdi-delete"
                  @click="confirmDelete(bot)"
                >
                  {{ $t("bots.delete") }}
                </v-btn>
              </v-card-actions>
            </v-card>
          </v-col>
        </v-row>
      </v-container>
    </v-main>

    <!-- 登録 / 編集 -->
    <v-dialog v-model="showForm" max-width="520" persistent>
      <v-card class="rounded-xl pa-4">
        <v-card-title class="text-h5 font-weight-bold">
          {{ editing ? editing.name : $t("bots.register") }}
        </v-card-title>
        <v-card-text>
          <v-form @submit.prevent="submitForm">
            <v-text-field
              v-model="form.name"
              :label="$t('bots.name')"
              variant="outlined"
              counter="32"
              class="mb-2"
              data-testid="bot-name"
            />
            <v-select
              v-model="form.gameTypes"
              :items="gameTypeItems"
              item-title="label"
              item-value="value"
              :label="$t('bots.game_types')"
              :hint="$t('bots.game_types_hint')"
              persistent-hint
              multiple
              chips
              variant="outlined"
              class="mb-4"
              data-testid="bot-game-types"
            />
            <v-radio-group v-model="form.visibility" :label="$t('bots.visibility')" hide-details>
              <v-radio :label="$t('bots.private')" value="private" />
              <v-radio :label="$t('bots.public')" value="public" />
            </v-radio-group>
            <v-alert v-if="formError" type="error" variant="tonal" density="compact" class="mt-4">
              {{ formError }}
            </v-alert>
          </v-form>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="showForm = false">{{ $t("bots.cancel") }}</v-btn>
          <v-btn
            color="primary"
            variant="flat"
            :loading="saving"
            :disabled="!formValid"
            data-testid="bot-submit"
            @click="submitForm"
          >
            {{ editing ? $t("bots.save") : $t("bots.register") }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- トークン表示（1 回だけ） -->
    <v-dialog v-model="showToken" max-width="560" persistent>
      <v-card class="rounded-xl pa-4">
        <v-card-title class="text-h5 font-weight-bold">
          <v-icon icon="mdi-key-variant" class="mr-2" />{{ $t("bots.token_title") }}
        </v-card-title>
        <v-card-text>
          <v-alert type="warning" variant="tonal" density="compact" class="mb-4">
            {{ $t("bots.token_desc") }}
          </v-alert>
          <v-text-field
            :model-value="issuedToken"
            readonly
            variant="outlined"
            density="compact"
            class="token-field"
            data-testid="bot-token"
            :append-inner-icon="copied ? 'mdi-check' : 'mdi-content-copy'"
            @click:append-inner="copyToken"
          />
          <div class="text-caption text-medium-emphasis">{{ $t("bots.run_hint") }}</div>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn color="primary" variant="flat" @click="showToken = false">
            {{ $t("bots.close") }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- 確認 -->
    <v-dialog v-model="confirm.open" max-width="420">
      <v-card class="rounded-xl pa-4">
        <v-card-text class="text-body-1">{{ confirm.message }}</v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="confirm.open = false">{{ $t("bots.cancel") }}</v-btn>
          <v-btn
            :color="confirm.color"
            variant="flat"
            :loading="saving"
            data-testid="confirm-ok"
            @click="confirm.action"
          >
            {{ confirm.label }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-app>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { useDisplay } from "vuetify";
import { useAuthStore } from "@/store/auth";
import { BotApiError, useBotStore, type BotInput, type BotView } from "@/store/bots";

const router = useRouter();
const authStore = useAuthStore();
const botStore = useBotStore();
const { t, te } = useI18n();
const { smAndDown: mobile } = useDisplay();

const error = ref("");
const saving = ref(false);

const describeError = (err: unknown): string => {
  if (err instanceof BotApiError) {
    const key = `bots.errors.${err.code}`;
    if (te(key)) return t(key);
    return err.message || t("bots.errors.UNKNOWN");
  }
  return t("bots.errors.UNKNOWN");
};

/** ゲームタイプの表示名（i18n の games.<type>.name。無ければそのまま） */
const gameName = (type: string) => (te(`games.${type}.name`) ? t(`games.${type}.name`) : type);
const gameTypeItems = computed(() =>
  botStore.playableGameTypes.map((type) => ({ value: type, label: gameName(type) })),
);

const reload = async () => {
  error.value = "";
  try {
    await Promise.all([botStore.fetchMine(), botStore.fetchPlayableGameTypes()]);
  } catch (err) {
    error.value = describeError(err);
  }
};
onMounted(reload);

// --- 登録 / 編集フォーム ---
const showForm = ref(false);
const editing = ref<BotView | null>(null);
const form = reactive<BotInput>({ name: "", gameTypes: [], visibility: "private" });
const formError = ref("");
const formValid = computed(
  () => form.name.trim().length > 0 && form.name.trim().length <= 32 && form.gameTypes.length > 0,
);

const openRegister = () => {
  editing.value = null;
  Object.assign(form, { name: "", gameTypes: [], visibility: "private" });
  formError.value = "";
  showForm.value = true;
};
const openEdit = (bot: BotView) => {
  editing.value = bot;
  Object.assign(form, {
    name: bot.name,
    gameTypes: [...bot.gameTypes],
    visibility: bot.visibility,
  });
  formError.value = "";
  showForm.value = true;
};

// --- トークン表示 ---
const showToken = ref(false);
const issuedToken = ref("");
const copied = ref(false);
const revealToken = (token: string) => {
  issuedToken.value = token;
  copied.value = false;
  showToken.value = true;
};
const copyToken = async () => {
  try {
    await navigator.clipboard.writeText(issuedToken.value);
    copied.value = true;
  } catch {
    copied.value = false;
  }
};

const submitForm = async () => {
  if (!formValid.value) return;
  saving.value = true;
  formError.value = "";
  try {
    const input: BotInput = {
      name: form.name.trim(),
      gameTypes: [...form.gameTypes],
      visibility: form.visibility,
    };
    if (editing.value) {
      await botStore.update(editing.value.id, input);
      showForm.value = false;
    } else {
      const { token } = await botStore.register(input);
      showForm.value = false;
      revealToken(token);
    }
  } catch (err) {
    formError.value = describeError(err);
  } finally {
    saving.value = false;
  }
};

// --- 確認ダイアログ（再発行 / 削除） ---
const confirm = reactive({
  open: false,
  message: "",
  label: "",
  color: "primary",
  action: async () => {},
});
const confirmRotate = (bot: BotView) => {
  Object.assign(confirm, {
    open: true,
    message: t("bots.rotate_confirm"),
    label: t("bots.rotate_token"),
    color: "primary",
    action: async () => {
      saving.value = true;
      try {
        const token = await botStore.rotateToken(bot.id);
        confirm.open = false;
        revealToken(token);
      } catch (err) {
        error.value = describeError(err);
        confirm.open = false;
      } finally {
        saving.value = false;
      }
    },
  });
};
const confirmDelete = (bot: BotView) => {
  Object.assign(confirm, {
    open: true,
    message: t("bots.delete_confirm"),
    label: t("bots.delete"),
    color: "error",
    action: async () => {
      saving.value = true;
      try {
        await botStore.remove(bot.id);
      } catch (err) {
        error.value = describeError(err);
      } finally {
        saving.value = false;
        confirm.open = false;
      }
    },
  });
};

const back = () => router.push("/selection");
</script>

<style scoped>
.token-field :deep(input) {
  font-family: monospace;
  font-size: 0.85rem;
}
</style>
