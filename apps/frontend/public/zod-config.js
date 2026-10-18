// apps/frontend/public/zod-config.js
//
// zod（v4）は速く検証するために new Function が使えるかを試す。フロントの CSP は eval を許さないので（src/security/csp.ts）、
// 試すたびにブラウザが CSP の違反を報告する（zod は失敗を捕まえて遅い方に切り替えるので、動きは変わらない）。
// zod は globalThis.__zod_globalConfig を設定として読むので、zod より先に jitless を置いて試させない。
// モジュールのスクリプト（main.ts・zod のチャンク）より先に動くように、index.html から普通のスクリプトとして読む
// （モジュールで import すると、バンドルしたときに zod のチャンクの方が先に評価される）。
// 拡張機能もホストの zod を共有モジュールで受け取るので、同じ設定になる。
globalThis.__zod_globalConfig = Object.assign(globalThis.__zod_globalConfig || {}, {
  jitless: true,
});
