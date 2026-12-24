/* Firefox screenshots can succeed even when assertions fail. Serve a
   test-only wrapper on loopback and require an explicit verdict per suite. */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startStaticServer } from "./lib/server.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const route = "/" + randomUUID();
const suites = ["firefox-smoke", "erd-ui"];
const timeoutMs = 120_000;
const { promise, resolve, reject } = Promise.withResolvers();
let current = 0;
const server = await startStaticServer(root, (request, response) => {
  if (request.url === route) {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<!doctype html><iframe width="1280" height="900" src="/tests/${suites[current]}.html"></iframe>
      <script>
        const frame = document.querySelector("iframe");
        const timer = setInterval(() => {
          const verdict = frame.contentDocument.body?.className;
          if (verdict !== "pass" && verdict !== "fail") return;
          clearInterval(timer);
          location.replace("${route}/" + verdict);
        }, 50);
      </script>`);
    return true;
  }
  if (request.url !== route + "/pass" && request.url !== route + "/fail") return false;
  const suite = suites[current];
  if (request.url.endsWith("/fail")) {
    reject(new Error(`Firefox failed tests/${suite}.html`));
  } else {
    console.log(`Firefox passed tests/${suite}.html`);
    if (++current === suites.length) resolve();
    else response.writeHead(303, { location: route });
  }
  response.end();
  return true;
});

let profile, child, timer;
try {
  // Linux snap Firefox cannot see the host process's private /tmp.
  profile = await mkdtemp(join(process.platform === "linux" ? homedir() : tmpdir(), "sql-cartographer-"));
  child = spawn(process.env.FIREFOX_PATH || "firefox",
    ["--headless", "--no-remote", "--profile", profile, server.url + route], { windowsHide: true });
  child.once("error", reject);
  child.once("exit", code => reject(new Error(`Firefox exited before reporting results (${code})`)));
  timer = setTimeout(() => reject(new Error(`Firefox timed out in ${suites[current]}`)), timeoutMs);
  await promise;
} finally {
  clearTimeout(timer);
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const closed = new Promise(done => child.once("close", done));
    child.kill();
    await closed;
  }
  await server.close();
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
