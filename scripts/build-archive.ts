import { mkdir } from "node:fs/promises";
import { strict as assert } from "node:assert";

const revision = process.env.LACEY_RELEASE_REVISION ?? process.env.VERCEL_GIT_COMMIT_SHA
  ?? Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
assert.match(revision, /^[a-f0-9]{40}$/);
const catalogue = await Bun.file("archive/catalogue.json").json();
assert.ok(catalogue.archived && catalogue.offers.length && catalogue.sources.length === 8);

const output = "dist/archive";
await mkdir(`${output}/api`, { recursive: true });
const page = new HTMLRewriter()
  .on("html", { element: el => void el.setAttribute("data-archive", "") })
  .on("title", { element: el => void el.setInnerContent("Lacey — archived running shoe lookout") })
  .on('meta[name="description"]', { element: el => void el.setAttribute("content", "An archived portfolio demo of Lacey, a running shoe sale lookout.") })
  .on("body", { element: el => void el.prepend(
    '<aside class="retirement-banner" aria-labelledby="retirement-title"><div class="wrap"><strong id="retirement-title">Lacey has been discontinued</strong><p>We ended the live service after a small beta saw limited adoption. This read-only demo preserves the project while we reassess what would make a shoe alert useful. Prices and stock are historical, and alerts have ended.</p></div></aside>',
    { html: true },
  ) })
  .on(".header nav, [data-action=new-watch], #panel-watches, #watch-dialog, #feedback-open, #feedback-dialog", { element: el => void el.remove() })
  .on(".hero-action", { element: el => void el.append(
    '<a class="button button-outline" href="https://github.com/georgesterpu/lacey">Explore the source code ↗</a>',
    { html: true },
  ) })
  .on(".hero-action > span", { element: el => void el.remove() })
  .on("#finds-title", { element: el => void el.setInnerContent("Browse the archived catalogue") })
  .on(".price-note", { element: el => void el.setInnerContent("Historical prices and sizes are shown for demonstration. Retailers set their current prices and stock.") })
  .on("#shop-details > summary", { element: el => void el.setInnerContent("Shops in the snapshot") })
  .on("#shop-details > p:not(#pipeline-status)", { element: el => void el.remove() })
  .transform(new Response(Bun.file("public/index.html")));
const styles = await Bun.file("public/style.css").text();
const archivedStyles = `
.retirement-banner{padding:1rem 0;background:#f0e9fb;color:#2a193e;border-bottom:1px solid #d5c7e9}
.retirement-banner strong{font-size:1.04rem}
.retirement-banner p{max-width:72ch;margin:.25rem 0 0;line-height:1.5}
[data-archive] .header .brand{margin-inline-end:auto}
`;
await Promise.all([
  Bun.write(`${output}/index.html`, await page.text()),
  Bun.write(`${output}/style.css`, styles + archivedStyles),
  Bun.write(`${output}/api/catalogue.json`, JSON.stringify(catalogue)),
  Bun.write(`${output}/api/health.json`, JSON.stringify({ revision, archived: true, frozenAt: catalogue.frozenAt, emailReady: false })),
]);
const client = await Bun.build({ entrypoints: ["src/client.ts"], target: "browser", outdir: output, naming: "app.js", minify: true });
assert.ok(client.success, String(client.logs));
console.log(`Built a static archive of ${catalogue.offers.length} historical offers.`);
