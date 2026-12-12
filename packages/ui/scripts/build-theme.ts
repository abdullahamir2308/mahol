import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderThemeCss } from "./theme-css.ts";

const out = fileURLToPath(new URL("../theme.css", import.meta.url));
writeFileSync(out, await renderThemeCss());
console.log(`wrote ${out}`);
