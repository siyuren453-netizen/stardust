import { defineConfig } from "astro/config";

import { LOCALES } from "./src/i18n/locales.ts";
import { MARKETING_REPOSITORY } from "./src/lib/site.ts";

const expectedRepository = process.env.MARKETING_RELEASE_REPOSITORY?.trim();
if (expectedRepository && expectedRepository !== MARKETING_REPOSITORY) {
  throw new Error(
    `This site publishes T3 Code downloads from ${MARKETING_REPOSITORY}, not ${expectedRepository}. Check the deployment target.`,
  );
}

// Astro loads env with an empty prefix, and under `vp run` Vite+'s loadEnv then reports every
// variable to the task cache. Any env difference (TERM, VP_RAW_SUBCOMMAND, an agent's session
// vars) would rerun `astro check`. Without the runner client, loadEnv reads process.env directly;
// file tracking does not use this client.
delete process.env.VP_RUN_NODE_CLIENT_PATH;

export default defineConfig({
  site: "https://t3.codes",
  // Vercel 308s `/path/` to `/path` (see vercel.ts), so every internal link and canonical uses one form.
  trailingSlash: "never",
  // English stays unprefixed at `/`; see src/i18n/locales.ts for each locale's URL segment.
  i18n: {
    defaultLocale: "en",
    locales: LOCALES.map(({ code, path }) =>
      !path || path === code ? code : { path, codes: [code] },
    ),
    routing: { prefixDefaultLocale: false },
  },
  server: {
    port: Number(process.env.PORT ?? 4173),
  },
});
