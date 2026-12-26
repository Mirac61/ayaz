import { readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { e2eWorkspace } from "../playwright.config";
import { expect, test } from "./test";

// Starts a loopback TCP proxy in front of the ayaz-server (127.0.0.1:34115) so we can
// abruptly drop all active connections (simulating an SSH tunnel break) and restore them.
async function startProxy(targetPort: number) {
  const sockets = new Set<net.Socket>();
  let dropping = false;

  const server = net.createServer((client) => {
    if (dropping) {
      client.destroy();
      return;
    }
    const upstream = net.connect(targetPort, "127.0.0.1");
    sockets.add(client);
    sockets.add(upstream);
    client.pipe(upstream);
    upstream.pipe(client);
    const cleanup = () => {
      sockets.delete(client);
      sockets.delete(upstream);
      client.destroy();
      upstream.destroy();
    };
    client.on("error", cleanup);
    upstream.on("error", cleanup);
    client.on("close", cleanup);
    upstream.on("close", cleanup);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as net.AddressInfo;

  return {
    port: addr.port,
    drop() {
      dropping = true;
      for (const s of sockets) {
        s.destroy();
      }
      sockets.clear();
    },
    restore() {
      dropping = false;
    },
    close() {
      this.drop();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test("reconnects after brief connection drop and continues typing and saving", async ({ page, context }) => {
  const proxy = await startProxy(34115);
  const e2eToken = process.env.AYAZ_SERVER_TOKEN || "e2e-server-token";
  await context.addCookies([
    {
      name: `ayaz_token_${proxy.port}`,
      value: e2eToken,
      domain: "127.0.0.1",
      path: "/",
      httpOnly: true,
      secure: false,
      sameSite: "Strict",
    },
  ]);

  const notesPath = join(e2eWorkspace, "notes.md");
  const originalNotes = readFileSync(notesPath, "utf8");

  try {
    await page.goto(`http://127.0.0.1:${proxy.port}/?renderer=dom`);
    await page.locator(".tree-row").first().waitFor({ timeout: 15_000 });

    // Open a file via the tree
    await page.locator(".tree-row", { hasText: "notes.md" }).click();
    const editor = page.locator(".cm-content");
    await editor.waitFor({ timeout: 10_000 });
    await editor.click();

    // Enter insert mode and type an unsaved marker
    await page.keyboard.press("i");
    await page.keyboard.type("before-drop-");

    // Simulate a brief tunnel drop and verify the reconnect banner appears
    proxy.drop();
    await expect(page.locator(".reconnect-banner")).toBeVisible({ timeout: 10_000 });
    proxy.restore();

    // Wait until the banner clears and connection is back
    await expect(page.locator(".reconnect-banner")).toHaveCount(0, { timeout: 15_000 });

    // Typing and saving continue to work after reconnect
    await editor.click();
    await page.keyboard.type("after-drop");
    await page.keyboard.press("Escape");
    await page.keyboard.type(":w");
    await page.keyboard.press("Enter");

    await expect.poll(() => readFileSync(notesPath, "utf8"), { timeout: 10_000 }).toContain("before-drop-after-drop");
  } finally {
    writeFileSync(notesPath, originalNotes, "utf8");
    await proxy.close();
  }
});
