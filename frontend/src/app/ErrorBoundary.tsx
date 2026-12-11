import { Button } from 'konsta/react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logUnexpectedError } from '../lib/logger';

type Props = {
  children: ReactNode;
};

type State = {
  hasError: boolean;
};

/** 画面描画中に回復不能な例外が発生した際の最上位の受け皿。 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    logUnexpectedError('画面の描画中に予期しないエラーが発生しました', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-6 py-10 text-app-ink">
        <h1 className="text-xl font-bold">画面を表示できませんでした</h1>
        <p className="text-sm text-app-ink/70">
          予期しないエラーが発生しました。保存前の入力は端末の下書きに残っている場合があります。再読み込みしてお試しください。
        </p>
        <div className="flex flex-wrap gap-2">
          <Button rounded large inline onClick={() => window.location.reload()}>
            再読み込み
          </Button>
          <Button
            rounded
            large
            inline
            clear
            onClick={() => {
              window.location.assign(import.meta.env.BASE_URL);
            }}
          >
            ホームへ戻る
          </Button>
        </div>
      </main>
    );
  }
}
