/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  readonly VITE_WS_URL: string;
  readonly VITE_DEV_MODE: string;
  readonly VITE_CAMERA_SHARED?: string;
  readonly VITE_INSTALLATION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
