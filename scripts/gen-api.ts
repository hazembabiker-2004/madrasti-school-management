// lovable-skill: expo-backend-api@11. A newer skill release replaces this file; extend behavior in app code.
//
// `bun run gen:api` regenerates the phone's typed client; `bun run gen:api --check` exits 1 when it is stale.
import path from "node:path";
import { createRunnableDevEnvironment, createServer, type Plugin } from "vite";

import { ContractError, generateFromServer, versionProblems } from "./api-contract";

const check = process.argv.includes("--check");
const root = path.resolve(import.meta.dirname, "..");
process.env["LOVABLE_API_CONTRACT_CLI"] = "1";

// TanStack Start registers the ssr environment as fetchable (worker-style),
// but generateFromServer loads route modules through a server module runner,
// which needs a runnable environment: on a fetchable one the runner's hot
// channel has no outside emitter and the first import dies with "invoke was
// called before connect". This CLI only reads route modules, so it swaps the
// ssr environment for a runnable one; the real dev server and the build keep
// the fetchable environment untouched.
const runnableSsrForContractCli: Plugin = {
  name: "madrasti:contract-cli-runnable-ssr",
  enforce: "post",
  configEnvironment(name, config) {
    if (name !== "ssr") return;
    config.dev = {
      ...config.dev,
      createEnvironment: (envName, envConfig) => createRunnableDevEnvironment(envName, envConfig),
    };
  },
};

const server = await createServer({
  root,
  configFile: path.join(root, "vite.config.ts"),
  appType: "custom",
  logLevel: "error",
  server: { middlewareMode: true, hmr: false, watch: null },
  plugins: [runnableSsrForContractCli],
});
let exitCode = 0;
try {
  for (const problem of versionProblems(root)) {
    console.error(`${problem}; the publish build refuses it`);
    exitCode = 1;
  }
  const result = await generateFromServer(server, { check });
  if (check && result.changed.length > 0) {
    console.error(`stale: ${result.changed.join(", ")}. Run bun run gen:api.`);
    exitCode = 1;
  } else if (result.changed.length > 0) {
    console.log(`wrote ${result.changed.join(", ")} (${result.operations} operations)`);
  } else {
    console.log(`up to date (${result.operations} operations)`);
  }
} catch (error) {
  console.error(error instanceof ContractError ? error.message : error);
  exitCode = 1;
} finally {
  await server.close();
}
process.exit(exitCode);
