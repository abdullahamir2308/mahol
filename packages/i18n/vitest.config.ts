import { vitestPreset } from "@mahol/config/vitest";
import { defineConfig } from "vitest/config";

export default defineConfig(vitestPreset({ environment: "node" }));
