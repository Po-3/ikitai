/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />
/// <reference types="google.maps" />

interface ImportMetaEnv {
  /** Googleマップ（地図の表示と店名検索）のキー。.env.local に書く */
  readonly VITE_GOOGLE_MAPS_API_KEY?: string
  /** クラウド同期（Supabase）の接続先。.env に書く。無ければ同期なしで動く */
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string
}
