import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import { v4 as uuidv4 } from "uuid";

const MARKER_START = "<!-- STATUS_BAR_REORDER_START -->";
const MARKER_END = "<!-- STATUS_BAR_REORDER_END -->";
const BACKUP_SUFFIX = ".bak-sbr";

// ---------------------------------------------------------------------------
// Part 1: Locate workbench HTML
// ---------------------------------------------------------------------------

function locateWorkbenchHtml(): [string, string] | null {
  const appDir = require.main
    ? path.dirname(require.main.filename)
    : (globalThis as any)._VSCODE_FILE_ROOT;

  if (!appDir) {
    return null;
  }

  const basePath = path.join(appDir, "vs", "code");

  const dirCandidates = [
    path.join(basePath, "electron-browser", "workbench"),
    path.join(basePath, "electron-browser"),
    path.join(basePath, "electron-sandbox", "workbench"),
    path.join(basePath, "electron-sandbox"),
  ];

  const fileCandidates = [
    "workbench-apc-extension.html",
    "workbench-dev.html",
    "workbench.esm.html",
    "workbench.html",
  ];

  for (const dir of dirCandidates) {
    for (const file of fileCandidates) {
      const candidate = path.join(dir, file);
      if (fs.existsSync(candidate)) {
        return [dir, candidate];
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Part 2: Convert settings to CSS
// ---------------------------------------------------------------------------

function generateCSS(
  leftItems: Record<string, number>,
  rightItems: Record<string, number>
): string {
  const rules: string[] = [];

  for (const [id, order] of Object.entries(leftItems)) {
    if (typeof order !== "number") continue;
    const escaped = id.replace(/\./g, "\\.");
    rules.push(
      `footer.part.statusbar > .left-items #${escaped} { order: ${order} !important; }`
    );
  }

  for (const [id, order] of Object.entries(rightItems)) {
    if (typeof order !== "number") continue;
    const escaped = id.replace(/\./g, "\\.");
    rules.push(
      `footer.part.statusbar > .right-items #${escaped} { order: ${order} !important; }`
    );
  }

  return rules.join("\n");
}

function getSettingsCSS(): string {
  const { leftItems, rightItems } = getSettings();
  return generateCSS(leftItems, rightItems);
}

// ---------------------------------------------------------------------------
// Part 3: Patch HTML (Enable / Reload)
// ---------------------------------------------------------------------------

function stripExistingPatch(html: string): string {
  const regex = new RegExp(
    `${escapeRegExp(MARKER_START)}[\\s\\S]*?${escapeRegExp(MARKER_END)}\\n*`,
    "g"
  );
  return html.replace(regex, "");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function removeCSP(html: string): string {
  return html.replace(
    /<meta\s+http-equiv="Content-Security-Policy"[^>]*>\s*/gi,
    ""
  );
}

function generateScript(
  leftItems: Record<string, number>,
  rightItems: Record<string, number>
): string {
  const leftIds = JSON.stringify(Object.keys(leftItems));
  const rightIds = JSON.stringify(Object.keys(rightItems));

  return `(function() {
  var leftIds = ${leftIds};
  var rightIds = ${rightIds};
  var moving = false;

  function moveItems() {
    if (moving) return;
    moving = true;
    observer.disconnect();

    try {
      var statusbar = document.querySelector('footer.part.statusbar');
      if (!statusbar) return;
      var leftContainer = statusbar.querySelector('.left-items');
      var rightContainer = statusbar.querySelector('.right-items');
      if (!leftContainer || !rightContainer) return;

      leftIds.forEach(function(id) {
        var escaped = CSS.escape(id);
        var el = rightContainer.querySelector('#' + escaped);
        if (el) leftContainer.appendChild(el);
      });

      rightIds.forEach(function(id) {
        var escaped = CSS.escape(id);
        var el = leftContainer.querySelector('#' + escaped);
        if (el) rightContainer.appendChild(el);
      });
    } finally {
      var sb = document.querySelector('footer.part.statusbar');
      if (sb) observer.observe(sb, { childList: true, subtree: true });
      moving = false;
    }
  }

  var observer = new MutationObserver(function() { moveItems(); });

  function init() {
    var statusbar = document.querySelector('footer.part.statusbar');
    if (statusbar) {
      moveItems();
    } else {
      var bodyObs = new MutationObserver(function() {
        var sb = document.querySelector('footer.part.statusbar');
        if (sb) {
          bodyObs.disconnect();
          moveItems();
        }
      });
      bodyObs.observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'complete') {
    init();
  } else {
    window.addEventListener('load', init);
  }
})();`;
}

function getSettings(): {
  leftItems: Record<string, number>;
  rightItems: Record<string, number>;
} {
  const config = vscode.workspace.getConfiguration("statusBarReorder");
  return {
    leftItems: config.get<Record<string, number>>("leftItems", {}),
    rightItems: config.get<Record<string, number>>("rightItems", {}),
  };
}

function buildPatchBlock(css: string, script: string): string {
  return (
    `${MARKER_START}\n` +
    `<style>\n${css}\n</style>\n` +
    `<script>\n${script}\n</script>\n` +
    `${MARKER_END}\n`
  );
}

async function patchWorkbench(
  workbenchDir: string,
  htmlPath: string
): Promise<void> {
  let html = await fs.promises.readFile(htmlPath, "utf-8");

  const alreadyPatched = html.includes(MARKER_START);

  // Strip any existing patch first
  html = stripExistingPatch(html);

  // Create backup only if there isn't one already
  const backupFiles = (await fs.promises.readdir(workbenchDir)).filter((f) =>
    f.endsWith(BACKUP_SUFFIX)
  );
  if (backupFiles.length === 0) {
    const backupPath = path.join(
      workbenchDir,
      `workbench.${uuidv4()}${BACKUP_SUFFIX}`
    );
    await fs.promises.writeFile(backupPath, html, "utf-8");
  }

  // Remove CSP meta tag so inline styles are allowed
  html = removeCSP(html);

  // Generate CSS and script from settings
  const { leftItems, rightItems } = getSettings();
  const css = generateCSS(leftItems, rightItems);
  const hasItems =
    Object.keys(leftItems).length > 0 || Object.keys(rightItems).length > 0;

  if (!hasItems) {
    vscode.window.showWarningMessage(
      "Status Bar Reorder: No items configured. Add items to statusBarReorder.leftItems or statusBarReorder.rightItems in settings."
    );
    return;
  }

  const script = generateScript(leftItems, rightItems);

  // Inject style and script block before </html>
  const patchBlock = buildPatchBlock(css, script);
  html = html.replace(/(<\/html>)/, `${patchBlock}$1`);

  try {
    await fs.promises.writeFile(htmlPath, html, "utf-8");
  } catch (e: any) {
    if (e.code === "EACCES") {
      vscode.window.showErrorMessage(
        "Status Bar Reorder: Permission denied. Try running your editor with elevated permissions (e.g. sudo)."
      );
    } else {
      vscode.window.showErrorMessage(
        `Status Bar Reorder: Failed to write workbench file: ${e.message}`
      );
    }
    return;
  }

  const action = alreadyPatched ? "reloaded" : "enabled";
  const btn = await vscode.window.showInformationMessage(
    `Status Bar Reorder: CSS ${action} successfully. Reload the window to apply changes.`,
    "Reload Window"
  );
  if (btn === "Reload Window") {
    vscode.commands.executeCommand("workbench.action.reloadWindow");
  }
}

// ---------------------------------------------------------------------------
// Part 4: Restore (Disable)
// ---------------------------------------------------------------------------

async function restoreWorkbench(
  workbenchDir: string,
  htmlPath: string
): Promise<void> {
  const files = await fs.promises.readdir(workbenchDir);
  const backupFiles = files.filter((f) => f.endsWith(BACKUP_SUFFIX));

  if (backupFiles.length === 0) {
    // No backup — try stripping the patch inline instead
    let html = await fs.promises.readFile(htmlPath, "utf-8");
    if (!html.includes(MARKER_START)) {
      vscode.window.showInformationMessage(
        "Status Bar Reorder: No active patch found."
      );
      return;
    }
    html = stripExistingPatch(html);
    try {
      await fs.promises.writeFile(htmlPath, html, "utf-8");
    } catch (e: any) {
      if (e.code === "EACCES") {
        vscode.window.showErrorMessage(
          "Status Bar Reorder: Permission denied. Try running your editor with elevated permissions."
        );
      } else {
        vscode.window.showErrorMessage(
          `Status Bar Reorder: Failed to write workbench file: ${e.message}`
        );
      }
      return;
    }
  } else {
    // Restore from the most recent backup
    const backupPath = path.join(workbenchDir, backupFiles[0]);
    try {
      await fs.promises.copyFile(backupPath, htmlPath);
    } catch (e: any) {
      if (e.code === "EACCES") {
        vscode.window.showErrorMessage(
          "Status Bar Reorder: Permission denied. Try running your editor with elevated permissions."
        );
      } else {
        vscode.window.showErrorMessage(
          `Status Bar Reorder: Failed to restore workbench file: ${e.message}`
        );
      }
      return;
    }

    // Clean up backup files
    for (const f of backupFiles) {
      try {
        await fs.promises.unlink(path.join(workbenchDir, f));
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  const btn = await vscode.window.showInformationMessage(
    "Status Bar Reorder: Disabled. Reload the window to apply changes.",
    "Reload Window"
  );
  if (btn === "Reload Window") {
    vscode.commands.executeCommand("workbench.action.reloadWindow");
  }
}

// ---------------------------------------------------------------------------
// Part 5: Activation
// ---------------------------------------------------------------------------

export function activate(context: vscode.ExtensionContext): void {
  const loc = locateWorkbenchHtml();

  if (!loc) {
    vscode.window.showErrorMessage(
      "Status Bar Reorder: Unable to locate the workbench HTML file. The extension cannot function."
    );
    return;
  }

  const [workbenchDir, htmlPath] = loc;

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand("statusBarReorder.enable", () =>
      patchWorkbench(workbenchDir, htmlPath)
    ),
    vscode.commands.registerCommand("statusBarReorder.disable", () =>
      restoreWorkbench(workbenchDir, htmlPath)
    ),
    vscode.commands.registerCommand("statusBarReorder.reload", async () => {
      await restoreWorkbench(workbenchDir, htmlPath);
      await patchWorkbench(workbenchDir, htmlPath);
    })
  );

  // Check if the patch is stale (settings changed since last patch)
  checkPatchStatus(htmlPath);

  // Listen for configuration changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration("statusBarReorder.leftItems") ||
        e.affectsConfiguration("statusBarReorder.rightItems")
      ) {
        vscode.window
          .showInformationMessage(
            'Status Bar Reorder: Settings changed. Run "Status Bar Reorder: Reload" to apply.',
            "Reload Now"
          )
          .then((btn) => {
            if (btn === "Reload Now") {
              vscode.commands.executeCommand("statusBarReorder.reload");
            }
          });
      }
    })
  );
}

async function checkPatchStatus(htmlPath: string): Promise<void> {
  try {
    const html = await fs.promises.readFile(htmlPath, "utf-8");

    if (!html.includes(MARKER_START)) {
      // No patch present — nothing to check
      return;
    }

    // Extract the currently patched block
    const markerRegex = new RegExp(
      `${escapeRegExp(MARKER_START)}([\\s\\S]*?)${escapeRegExp(MARKER_END)}`
    );
    const match = html.match(markerRegex);
    const patchedBlock = match ? match[1] : "";

    // Rebuild what the patch block should look like with current settings
    const { leftItems, rightItems } = getSettings();
    const currentCSS = generateCSS(leftItems, rightItems);
    const currentScript = generateScript(leftItems, rightItems);
    const expectedBlock =
      `\n<style>\n${currentCSS}\n</style>\n<script>\n${currentScript}\n</script>\n`;

    if (patchedBlock !== expectedBlock) {
      vscode.window
        .showInformationMessage(
          'Status Bar Reorder: Your settings have changed since the last patch. Run "Status Bar Reorder: Reload" to apply.',
          "Reload Now"
        )
        .then((btn) => {
          if (btn === "Reload Now") {
            vscode.commands.executeCommand("statusBarReorder.reload");
          }
        });
    }
  } catch {
    // If we can't read the file, just silently skip the check
  }
}

export function deactivate(): void {
  // Nothing to clean up
}
