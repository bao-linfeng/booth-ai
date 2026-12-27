/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DESIGN_QUOTE_ENABLED?: string
  readonly VITE_APP_TITLE: string
  readonly VITE_API_BASE_URL?: string
  readonly VITE_LINGTONG_API_URL: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
