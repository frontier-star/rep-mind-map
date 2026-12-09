import { spawnSync } from "node:child_process";
import type { IBrowserLauncher } from "../shared/index.js";

export class BrowserLauncher implements IBrowserLauncher {
  constructor() {}

  openInBrowser(pagePath: string): boolean {
    if (process.platform === "win32") {
      return spawnSync("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Start-Process -FilePath $env:REP_MIND_MAP_PAGE -ErrorAction Stop",
      ], {
        env: { ...process.env, REP_MIND_MAP_PAGE: pagePath },
        stdio: "ignore",
        timeout: 5000,
        windowsHide: true,
      }).status === 0;
    }

    const command = process.platform === "darwin" ? "open" : "xdg-open";
    return spawnSync(command, [pagePath], { stdio: "ignore", timeout: 5000 }).status === 0;
  }
}
