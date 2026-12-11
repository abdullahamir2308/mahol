export interface VitestPresetOptions {
  environment?: "node" | "jsdom" | "happy-dom";
  include?: string[];
  exclude?: string[];
  setupFiles?: string[];
}

export interface VitestPreset {
  test: {
    environment: "node" | "jsdom" | "happy-dom";
    include: string[];
    exclude: string[];
    setupFiles: string[];
    passWithNoTests: boolean;
    clearMocks: boolean;
    restoreMocks: boolean;
  };
}

export function vitestPreset(options?: VitestPresetOptions): VitestPreset;
