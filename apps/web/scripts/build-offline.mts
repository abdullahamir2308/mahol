import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderOfflineHtml } from "./offline-html.mts";

const out = fileURLToPath(new URL("../public/offline.html", import.meta.url));
writeFileSync(out, await renderOfflineHtml());
console.log(`wrote ${out}`);
