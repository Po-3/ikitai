/** 色は index.css の変数で持つ。明るい画面と暗い画面で同じ名前のまま切り替わる */
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  // hover: は、マウスのある端末だけに効かせる（スマホで、押したあとに色が残らないように）
  future: { hoverOnlyWhenSupported: true },
  theme: {
    extend: {
      // 横向きのスマホなど、高さが足りないとき
      screens: { short: { raw: '(max-height: 480px)' } },
      colors: {
        ink: {
          DEFAULT: v('ink'), // ページ背景
          soft: v('ink-soft'), // カード・セクション・シート
          card: v('ink-card'), // チップ・セグメント・インセット
          line: v('ink-line'), // 区切り線・枠
          muted: v('ink-muted'), // 副次テキスト
          text: v('ink-text'), // 主テキスト
        },
        // green は印や進み具合の線など、文字を載せない場所だけに使う。白い文字を載せるときは greenSolid
        accent: { green: v('green'), greenText: v('green-text'), greenSolid: v('green-solid'), red: v('red'), blue: v('blue') },
        // 地図の点・一覧の印の色（アプリのアイコンのハートと同じ系統）
        spot: v('spot'),
        warn: { text: v('warn-text'), bg: v('warn-bg'), line: v('warn-line'), solid: v('warn-solid') },
      },
      // 文字色だけは、暗い画面で背景色より明るくする
      textColor: { accent: { red: v('red-text'), blue: v('blue-text') } },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', 'Hiragino Sans', 'Noto Sans JP', 'sans-serif'],
      },
      // 最新情報ラベル用の「はっきりチカチカ」する明滅（pulseのゆるいフェードより気づきやすい）
      keyframes: {
        blink: { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0.15' } },
      },
      animation: {
        // 気づいてもらえたら止める（5秒を超えて点滅し続けると、ほかの文章が読みにくくなるため）
        blink: 'blink 0.7s steps(1, end) 7',
      },
    },
  },
  plugins: [],
}
