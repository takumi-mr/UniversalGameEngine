// packages/shared/ai/AITensorAdapterRegistry.ts
import type { BaseGameState, BaseGameAction, IAITensorAdapter } from "@engine/sdk";

class AITensorAdapterRegistry {
  // 任意のゲームタイプ文字列に対して、アダプターを保持する
  // （ゲームごとに State/Action 型が異なるため、格納時は型を消去する）
  private adapters = new Map<string, IAITensorAdapter<BaseGameState, BaseGameAction>>();

  public register<TState extends BaseGameState, TAction extends BaseGameAction>(
    gameType: string,
    adapter: IAITensorAdapter<TState, TAction>,
  ): void {
    this.adapters.set(
      gameType.toLowerCase(),
      adapter as unknown as IAITensorAdapter<BaseGameState, BaseGameAction>,
    );
  }

  /** そのゲームのアダプタを外す（拡張機能の版を止めて、そのゲームのアダプタが無くなったとき） */
  public unregister(gameType: string): void {
    this.adapters.delete(gameType.toLowerCase());
  }

  /** アダプタが登録されているゲームタイプ（小文字）。gRPC ボットが指せるゲームの一覧に使う */
  public getRegisteredTypes(): string[] {
    return [...this.adapters.keys()];
  }

  public getAdapter<TState extends BaseGameState, TAction extends BaseGameAction>(
    gameType: string,
  ): IAITensorAdapter<TState, TAction> | undefined {
    return this.adapters.get(gameType.toLowerCase()) as unknown as
      | IAITensorAdapter<TState, TAction>
      | undefined;
  }
}

// シングルトンとしてエクスポート
// 登録は @engine/extension-host が、拡張機能の GameDefinition.tensorAdapter から行う
export const aiTensorRegistry = new AITensorAdapterRegistry();
