import { expect, test } from "@playwright/test";

import { APP, HARNESS, harness } from "../clients/harness";
import { devicePairing, launchShell, pairServer, type Shell, signInThroughBrowser } from "./shell";

let shell: Shell;

test.beforeEach(async () => {
  shell = await launchShell();
});

test.afterEach(async () => {
  await shell.close();
});

test("setup rejects an address with no Metis server and accepts the harness", async () => {
  const window = shell.window;
  await pairServer(shell, HARNESS);
  await expect(window.getByText(`No Metis server answered at ${HARNESS}.`)).toBeVisible();

  await pairServer(shell, APP);
  await expect(window.getByRole("button", { name: "Sign in with browser" })).toBeVisible();
  await expect(window.getByText(APP)).toBeVisible();
});

test("signs in through the browser and opens the workspace", async () => {
  await pairServer(shell, APP);
  await signInThroughBrowser(shell);
  await expect(shell.window).toHaveURL(new RegExp(`^${APP}/w(/|$)`));
  await expect(shell.window.getByRole("navigation", { name: "App navigation" })).toBeVisible();
});

test("the App settings item opens the Settings window", async () => {
  await pairServer(shell, APP);
  await signInThroughBrowser(shell);
  const window = shell.window;
  await expect(window.getByRole("navigation", { name: "App navigation" })).toBeVisible();

  const account = await harness.account();
  const opened = shell.app.waitForEvent("window");
  await window.getByRole("button", { name: account.name }).click();
  await window.getByRole("menuitem", { name: "App settings" }).click({ noWaitAfter: true });
  const settings = await opened;
  await expect(settings).toHaveTitle("Settings");
  await expect(settings.getByRole("heading", { name: "General" })).toBeVisible();
  const urls = await shell.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((each) => each.webContents.getURL()),
  );
  expect(urls).toContainEqual(expect.stringMatching(new RegExp(`^${APP}/w(/|$)`)));
});

test("signs in with a typed code from another device before any server is saved", async () => {
  const window = shell.window;
  await window.getByRole("button", { name: "Sign in with another device" }).click();
  await window.getByLabel("Server address").fill(APP);
  const { code } = await devicePairing();
  await window.getByLabel("Device code").fill(code.toLowerCase());
  await window.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(window).toHaveURL(new RegExp(`^${APP}/w(/|$)`));
  await expect(window.getByRole("navigation", { name: "App navigation" })).toBeVisible();
});

test("a pasted QR payload asks before using its server, then signs in", async () => {
  const window = shell.window;
  await window.getByRole("button", { name: "Sign in with another device" }).click();
  const { payload } = await devicePairing();
  await window.getByLabel("Device code").fill(payload);
  await window.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(window.getByRole("heading", { name: "Sign in to this server?" })).toBeVisible();
  await window.getByRole("button", { name: "Continue" }).click();
  await expect(window).toHaveURL(new RegExp(`^${APP}/w(/|$)`));
});

test("a wrong code from the sign-in screen shows an error and stays on the screen", async () => {
  const window = shell.window;
  await pairServer(shell, APP);
  await window.getByRole("button", { name: "Sign in with another device" }).click();
  await expect(window.getByLabel("Server address")).toHaveCount(0);
  await window.getByLabel("Device code").fill("00000-00000");
  await window.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(window.getByText("That code isn't valid or has expired.")).toBeVisible();
});
