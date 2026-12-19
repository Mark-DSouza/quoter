import { readFile } from "node:fs/promises";
import { build } from "esbuild";

// Keep the optional GPU renderer independent of the ES5 quote app.
const license = await readFile("node_modules/three/LICENSE", "utf8");
await build({
  entryPoints: ["scene/riotters.js"],
  bundle: true,
  target: "es2020",
  minify: true,
  globalName: "GalaxyScene",
  outfile: "public/galaxy-3d.js",
  banner: { js: "/*! Galaxy Scene by Riotters R&D — https://riotters.dev/galaxy-scene\n" + license + "*/" }
});
