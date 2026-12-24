import { Component, type ReactNode } from 'react'

/** 続けられない不具合の画面。白い画面のまま止まらず、何が起きたかと、次にすることを出す */
export default function Trouble({ title, children, detail }: { title: string; children: ReactNode; detail?: string }) {
  return (
    <div role="alert" className="h-full overflow-y-auto">
      <div className="min-h-full mx-auto max-w-md px-6 py-10 flex flex-col justify-center">
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="mt-2 text-sm text-ink-muted leading-relaxed">{children}</p>
        <button onClick={() => window.location.reload()} className="mt-5 w-full h-12 rounded-xl bg-accent-blue text-white font-medium">もう一度読み込む</button>
        {detail && <p className="mt-4 text-xs text-ink-muted break-words">詳細: {detail}</p>}
      </div>
    </div>
  )
}

/** 画面を描く途中の不具合を受け止める（受け止めないと、アプリ全体が真っ白になる） */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return <Trouble title="画面を表示できませんでした" detail={error.message}>スポットとメモは、この端末に残っています。もう一度読み込んでも直らないときは、少し時間をおいてお試しください。</Trouble>
  }
}
