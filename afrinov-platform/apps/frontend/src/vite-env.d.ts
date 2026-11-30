/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FRONTEND_ONLY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** True only in a production build (`vite build`, production mode); vite.config.ts defines it. Undefined under Vitest. */
declare const __AFRINOV_PRODUCTION_BUILD__: boolean | undefined;