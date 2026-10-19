import js from "@eslint/js";
import tseslint from "typescript-eslint";
import pluginVue from "eslint-plugin-vue";
import eslintConfigPrettier from "eslint-config-prettier";

// 7. ホスト（apps/*）の import の制限（テストは具体的なゲームを使ってよい）
const hostImportPatterns = [
  {
    group: ["@engine/ext-*"],
    message:
      "ホストは特定のゲームを import しない。ゲームは @engine/extension-host の gameRegistry から引く",
  },
  {
    group: ["@engine/shared/GameRegistry"],
    message:
      "gameRegistry は @engine/extension-host から import する（インストール済みの拡張機能が登録された状態で渡る）",
  },
];
/**
 * dir のコードから forbidden（ワークスペース）を import させない。flat config は同じルールを後のブロックで上書きするので、
 * テスト以外には 7 の制限も一緒に掛け直す
 */
const serverBoundary = (dir, forbidden, message) => {
  const boundary = {
    group: [forbidden, `${forbidden}/*`],
    message: `${message}（共通の部品は @engine/shared に置く）`,
  };
  const tests = [`${dir}/**/*.test.ts`, `${dir}/**/__tests__/**`];
  return [
    {
      files: [`${dir}/**/*.ts`],
      ignores: tests,
      rules: {
        "no-restricted-imports": ["error", { patterns: [...hostImportPatterns, boundary] }],
      },
    },
    {
      files: tests,
      rules: { "no-restricted-imports": ["error", { patterns: [boundary] }] },
    },
  ];
};

/** Vue を使う SDK のエントリ（Vue に依存しない層から import させない） */
const VUE_SDK_MODULES = [
  "@engine/sdk/ui",
  "@engine/sdk/ui/vueBoard",
  "@engine/sdk/ui/gameHost",
  "@engine/sdk/ui/useGameSession",
  "@engine/sdk/ui/useSelectAndMove",
].map((name) => ({
  name,
  message: `${name} は Vue を使う（Vue に依存しない層から import しない）`,
}));

export default [
  // 1. Lintの対象外にするディレクトリ
  {
    ignores: [
      "**/dist/**",
      "**/dist-electron/**",
      "apps/frontend/release/**",
      "**/node_modules/**",
      "**/generated/**",
      ".bun/**",
      "**/coverage/**",
      "**/.venv/**",
      // ビルド済みの拡張機能（bun run ext:build の出力）
      "installed-extensions/**",
      // SDK の公開用のビルドの出力（bun run sdk:build とそのテスト）
      "packages/sdk/dist/**",
      "packages/sdk/.build-test/**",
      "packages/extension-builder/.build-test/**",
    ],
  },

  // 2. 基本的な推奨ルール（JavaScript, TypeScript, Vue）
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs["flat/recommended"],

  // 3. Vueファイルに対するTypeScriptパーサーの設定
  {
    files: ["**/*.vue"],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        sourceType: "module",
      },
    },
  },

  // 4. プロジェクト特有のカスタムルール
  {
    rules: {
      // Vueコンポーネント名を複数単語にしなくてもエラーにしない
      "vue/multi-word-component-names": "off",
      // any型は禁止（型が不明なら unknown にして絞り込む。詳細は AGENTS.md の規約を参照）
      "@typescript-eslint/no-explicit-any": "error",
      // 空のインターフェースを許可する
      "@typescript-eslint/no-empty-object-type": "off",
      // 未使用変数はエラーにする
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "no-useless-assignment": "off",
      "no-undef": "off",
    },
  },
  // 5. SDK（@engine/sdk）は拡張機能としてのゲームが依存する契約なので、エンジン実装・サーバー・クライアントに依存しない。
  //    コア（ui/・react/・templates/ 以外）はバックエンドでも動くよう Vue にも依存しない
  {
    files: ["packages/sdk/**/*.ts"],
    ignores: ["packages/sdk/ui/**", "packages/sdk/react/**", "packages/sdk/templates/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@engine/*",
                "!@engine/sdk",
                "!@engine/sdk/*",
                "@/*",
                ".*",
                "vue",
                "@engine/sdk/ui*",
              ],
              message:
                "@engine/sdk のコアは他のワークスペース・Vue・@engine/sdk/ui に依存しない（SDK 内は @engine/sdk/* で import する）",
            },
          ],
        },
      ],
    },
  },
  // 5b. SDK の UI 層（@engine/sdk/ui）は Vue だけを追加で使える
  {
    files: ["packages/sdk/ui/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@engine/*", "!@engine/sdk", "!@engine/sdk/*", "@/*", ".*"],
              message: "@engine/sdk/ui は @engine/sdk と Vue 以外に依存しない",
            },
          ],
        },
      ],
    },
  },
  // 5b'. 盤面のロジック（@engine/sdk/ui/session）は Vue 版と React 版の共通の中身なので、どちらにも依存しない
  {
    files: ["packages/sdk/ui/session.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: VUE_SDK_MODULES,
          patterns: [
            {
              group: [
                "@engine/*",
                "!@engine/sdk",
                "!@engine/sdk/*",
                "@/*",
                ".*",
                "vue",
                "react",
                "react-dom",
                "react-dom/*",
              ],
              message: "@engine/sdk/ui/session は UI フレームワーク（Vue・React）に依存しない",
            },
          ],
        },
      ],
    },
  },
  // 5b''. React 版の SDK（@engine/sdk/react）は React と、Vue を使わない SDK のファイルだけに依存する
  {
    files: ["packages/sdk/react/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: VUE_SDK_MODULES,
          patterns: [
            {
              group: [
                "@engine/*",
                "!@engine/sdk",
                "!@engine/sdk/*",
                "@/*",
                ".*",
                "vue",
                "vue-i18n",
                "vuetify",
              ],
              message:
                "@engine/sdk/react は React と Vue を使わない SDK のファイル（@engine/sdk/ui/session など）だけに依存する",
            },
          ],
        },
      ],
    },
  },
  // 5c. 拡張機能の雛形は SDK だけに依存する（独立したパッケージになる想定なので、自分のファイルは相対 import）。
  //     テストはテストの道具（@engine/extension-builder/testing）を使う（uge-ext init が公開名に直す）
  {
    files: ["packages/sdk/templates/**/*.{ts,tsx,vue}"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@engine/*", "!@engine/sdk", "!@engine/sdk/*", "@/*"],
              message:
                "拡張機能は @engine/sdk だけに依存する（エンジン実装・ホストの UI を import しない）",
            },
          ],
        },
      ],
    },
  },
  // 6. 拡張機能（extensions/*）は SDK とホストが提供する共有依存だけに依存する（エンジン実装・サーバー・ホストの画面を import しない）。
  //    ローカルでエンジンが要るとき（クライアント側予測）は、ホストが useGameHost().createLocalEngine で渡す。
  //    テスト（*.test.ts / *.vitest.ts）はホストの中で動くので、エンジン（@engine/shared）やホストの部品を使ってよい
  {
    files: ["extensions/**/*.{ts,tsx,vue}"],
    ignores: ["**/*.test.ts", "**/*.vitest.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["@engine/shared", "@engine/backend", "@engine/extension-host"],
          patterns: [
            {
              // gitignore と同じ解釈で、除外したディレクトリの下は ! で戻せないので、禁止するものを列挙する
              group: ["@engine/shared/*", "@engine/backend/*", "@engine/extension-host/*", "@/*"],
              message:
                "拡張機能は @engine/sdk（と共有依存）だけに依存する。エンジン実装・サーバー・ホストの画面は import しない",
            },
          ],
        },
      ],
    },
  },
  // 7. ホスト（アプリ・エンジン）は特定のゲームに依存しない。ゲームはレジストリ（@engine/extension-host）経由で扱う。
  //    テストは具体的なゲームを使ってよい
  {
    files: ["packages/shared/**/*.ts"],
    ignores: ["**/*.test.ts", "**/__tests__/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@engine/ext-*", "@engine/extension-host", "@engine/extension-host/*"],
              message: "エンジンは特定のゲーム・インストール済みの拡張機能に依存しない",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/**/*.{ts,vue}"],
    ignores: ["**/*.test.ts", "**/__tests__/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: hostImportPatterns }],
    },
  },
  // 8. ゲームサーバー（apps/backend）と学習サーバー（apps/rl-server）は互いに import しない（テストも）。
  //    学習用の無認証の RPC を本番のサーバーに持ち込まないため。共通の部品は @engine/shared（rl/ など）に置く
  ...serverBoundary(
    "apps/backend",
    "@engine/rl-server",
    "ゲームサーバーは学習サーバーを import しない",
  ),
  ...serverBoundary(
    "apps/rl-server",
    "@engine/backend",
    "学習サーバーはゲームサーバーを import しない",
  ),
  // Prettierと衝突するESLintのルールを無効化
  eslintConfigPrettier,
];
