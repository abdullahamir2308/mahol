import { defineConfig } from "vitest/config";
import { vitestPreset } from "./vitest/index.mjs";

export default defineConfig(vitestPreset({ environment: "node" }));
