import { strict as assert } from "node:assert";
import { protectedSite, verifySite } from "./browser-smoke";

const scope = "george-sterpus-projects",
  site = "https://lacey.january.ie";
async function command(args: string[], capture = false) {
  const child = Bun.spawn(args, {
    stdout: capture ? "pipe" : "inherit",
    stderr: "inherit",
  });
  const output = capture
    ? await new Response(child.stdout as ReadableStream).text()
    : "";
  if ((await child.exited) !== 0)
    throw new Error(`Release stopped: ${args.slice(0, 4).join(" ")}`);
  return output.trim();
}
const cli = (...args: string[]) =>
  command(["bunx", "--bun", "vercel@65.16.0", ...args, "--scope", scope], true);
const json = (text: string) => JSON.parse(text.slice(text.indexOf("{")));
assert.equal(
  await command(["git", "status", "--porcelain"], true),
  "",
  "Commit changes before releasing",
);
assert.equal(
  await command(["git", "branch", "--show-current"], true),
  "main",
  "Release from main",
);
const config = await Bun.file(".vercel/project.json").json();
assert.equal(
  config.projectId,
  "prj_dMJPR26hdpOfYyHecvwO6aMNeiNi",
  "Wrong linked project",
);
assert.equal(
  config.orgId,
  "team_r2QjamnMXJytuHyHNJwIIxoj",
  "Wrong Vercel team",
);
await cli("project", "inspect", "--non-interactive");
const revision = await command(["git", "rev-parse", "HEAD"], true);
const archived = (await Bun.file("vercel.json").json()).buildCommand === "bun scripts/build-archive.ts";
for (const script of ["check", "test", archived ? "build:archive" : "build:vercel"])
  await command([process.execPath, "run", script]);

// This also requires the independent browser guard on the same Git revision.
let passed = false;
for (let attempt = 0; attempt < 18; attempt++) {
  const runs = JSON.parse(
    await command(
      [
        "gh",
        "run",
        "list",
        "--repo",
        "georgesterpu/lacey",
        "--workflow",
        "quality.yml",
        "--commit",
        revision,
        "--limit",
        "1",
        "--json",
        "status,conclusion",
      ],
      true,
    ),
  );
  if (runs[0]?.status === "completed") {
    assert.equal(
      runs[0].conclusion,
      "success",
      "GitHub quality/browser checks failed",
    );
    passed = true;
    break;
  }
  console.log("Waiting for GitHub quality/browser checks on this revision…");
  await Bun.sleep(10000);
}
assert.ok(passed, "GitHub checks did not pass; nothing promoted");
const previous = json(await cli("inspect", site, "--json"));
assert.ok(
  previous.url?.endsWith(".vercel.app"),
  "Cannot identify rollback deployment",
);
console.log("Staging production build without changing the live domain…");
const staged = json(
  await cli("deploy", "--prod", "--skip-domain", "--yes", "--build-env", `LACEY_RELEASE_REVISION=${revision}`),
).deployment;
assert.ok(
  staged?.url?.startsWith("https://lacey-") &&
    new URL(staged.url).hostname.endsWith(".vercel.app"),
  "Unexpected staged deployment",
);
const retiredRoutes = [
  ["GET", "/api/watchlist"], ["POST", "/api/watches"], ["POST", "/api/feedback"],
  ["POST", "/confirm-email"], ["POST", "/api/internal/dispatch"], ["POST", "/api/internal/backup"],
];
async function verifyClosed(status: (method: string, path: string) => Promise<number>) {
  for (const [method, path] of retiredRoutes) {
    const code = await status(method, path);
    assert.ok(code === 404 || code === 405, `Retired route ${method} ${path} returned ${code}`);
  }
}
if (archived) {
  await verifyClosed(async (method, path) => Number(await command([
    "bunx", "--bun", "vercel@65.16.0", "curl", path, "--deployment", staged.url,
    "--scope", scope, "--", "--silent", "--max-time", "10", "--request", method,
    "--output", "/dev/null", "--write-out", "%{http_code}",
  ], true)));
} else {
  await command([process.execPath, "--env-file=.env.operations.local", "scripts/write-smoke.ts", staged.url]);
}
const proxy = await protectedSite(staged.url, archived);
try {
  assert.equal((await (await fetch(new URL('/api/health', proxy.url),{signal:AbortSignal.timeout(10000)})).json()).revision, revision, 'Staged release revision does not match');
  await verifySite(proxy.url.origin, 8000, archived);
} finally {
  proxy.stop(true);
}
console.log("Staged readiness, catalogue and browser checks passed. Promoting this exact deployment…");
await cli("promote", staged.url, "--yes");
try {
  assert.equal((await (await fetch(new URL('/api/health', site),{signal:AbortSignal.timeout(10000)})).json()).revision, revision, 'Live release revision does not match');
  if (archived) await verifyClosed(async (method, path) =>
    (await fetch(new URL(path, site), { method, signal: AbortSignal.timeout(10000), redirect: "manual" })).status);
  await verifySite(site, 8000, archived);
  console.log(
    `Released ${revision.slice(0, 7)} to ${site}; public browser checks passed.`,
  );
} catch (error) {
  console.error(
    "Public smoke failed after promotion; restoring the previous deployment.",
  );
  await cli("rollback", `https://${previous.url}`, "--yes");
  throw error;
}
