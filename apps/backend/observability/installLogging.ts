// apps/backend/observability/installLogging.ts
// server.ts の最初に import する（読み込んだ時点で LOG_FORMAT=json の console に差し替える）。
// ほかのモジュールが読み込み中に出すログ（リポジトリの初期化など）も JSON にするため、関数の呼び出しではなく import にする
import { installStructuredLogging } from "@engine/backend/observability/logger";

installStructuredLogging();
