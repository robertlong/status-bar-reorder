# Status Bar Reorder

A minimal VSCode/Cursor extension that lets you reorder status bar items and move them between the left and right sides.

## DISCLAIMER

This whole thing was vibecoded in ~15 minutes with Claude Opus 4.6, including this README.md. As with all AI stuff, please verify yourself before blindly using it. It works perfectly for my use-case, but I've already found some edge cases that it doesn't support. I will not be maintaining this extension, nor am I publishing it to the extension registry. This was built for my own use. I'm publishing this, because Microsoft has not fixed [this issue](https://github.com/microsoft/vscode/issues/35744) that was filed back in October 2017! Feel free to do whatever you want with this project, including republishing it as your own.

## How It Works

The extension patches the editor's workbench HTML file to inject CSS `order` rules and a small script for status bar items. CSS `order` handles reordering within each side. The script uses a `MutationObserver` to move items between the left and right containers when an item is configured on the opposite side from where it naturally appears.

## Installation

```bash
git clone https://github.com/robertlong/status-bar-reorder.git
cd status-bar-reorder
npm install
npm run package
```

This produces a `status-bar-reorder-0.1.0.vsix` file in the project root. To install it:

1. Open VSCode or Cursor
2. Go to **Extensions** (sidebar)
3. Click the **...** (three-dot menu) at the top of the Extensions panel
4. Select **Install from VSIX...**
5. Choose the generated `.vsix` file

## Usage

### 1. Configure your desired order

Add to your `settings.json`:

```json
{
  "statusBarReorder.leftItems": {
    // Format: "css.id": order
    "vscode.git.git.blame": 4,
    "status.problems": 5
  },
  "statusBarReorder.rightItems": {
    "status.editor.indentation": 100
  }
}
```

Keys are the status bar item IDs. Values are numeric CSS `order` values (lower numbers appear further left).

Items are automatically moved between sides if needed. For example, if `status.editor.indentation` normally lives on the right but you put it in `leftItems`, it will be moved to the left side and ordered according to the value you give it. Note that I've found some bugs with this.

### 2. Enable the extension

Open the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`) and run:

> **Status Bar Reorder: Enable**

Click "Reload Window" when prompted.

### 3. Update after changing settings

After modifying `statusBarReorder.leftItems` or `statusBarReorder.rightItems`, run:

> **Status Bar Reorder: Reload**

### 4. Disable

To remove the patch and restore the original workbench:

> **Status Bar Reorder: Disable**

## Finding Status Bar Item IDs

To find the ID of a status bar item, open the Developer Tools (`Help > Toggle Developer Tools`), use the element inspector to click on the status bar item, and look at its `id` attribute in the DOM.

For example, the Problems indicator has the ID `status.problems`, which appears in the DOM as:

```html
<div id="status.problems" ...></div>
```

## Commands

| Command                       | Description                                     |
| ----------------------------- | ----------------------------------------------- |
| `Status Bar Reorder: Enable`  | Patch the workbench HTML with CSS order rules   |
| `Status Bar Reorder: Disable` | Restore the original workbench HTML from backup |
| `Status Bar Reorder: Reload`  | Re-apply the patch with current settings        |

## Known Caveats

- **"Corrupt installation" warning**: After enabling, your editor will show a warning that the installation appears corrupt. This is expected and can be safely dismissed. Click "Don't Show Again" to suppress it permanently.

- **Editor updates overwrite the patch**: When VSCode or Cursor updates, the workbench file is replaced. The extension detects this on startup and will prompt you to re-enable.

- **File permissions**: The workbench file lives inside the editor's installation directory. On some systems you may need to run the editor with elevated permissions (e.g. `sudo`) for the patch to succeed.

- **Requires window reload**: Changes are not applied in real-time. You must reload the window after enabling, disabling, or reloading the patch.

## Development

```bash
npm install
npm run build
```

To test, press `F5` in VSCode/Cursor to launch an Extension Development Host with the extension loaded.
