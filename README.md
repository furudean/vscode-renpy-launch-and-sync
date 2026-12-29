<img align="right" src="images/eileen_full.png" width="175" />

# Ren'Py Launch and Sync

Launch and sync your Ren'Py game at the current line directly from inside Visual
Studio Code.

## Features

- Start, stop and restart your Ren'Py game in _Run and Debug_
- Step forward and back through game dialogue, warp to a specific line, or jump
  to label.
- Move cursor position in Visual Studio Code as dialogue progresses with the
  _Follow Cursor_ mode
- File decorations to remind you where you are in the game
- Manage installs of the Ren'Py SDK
- Discover and bind to games that were started outside of Visual Studio Code
- Automatically enable autoreload when files change (with a setting)

## Installing the extension

The easiest way is to install from either extension registry:

- [Visual Studio Code Marketplace][marketplace], for Visual Studio Code
- [Open VSX Registry][openvsx], for VSCodium and other forks

Otherwise, the [GitHub release][releases] also has a packaged extension file you
can use.

[marketplace]: https://marketplace.visualstudio.com/items?itemName=PaisleySoftworks.renpyWarp
[openvsx]: https://open-vsx.org/extension/PaisleySoftworks/renpyWarp
[releases]: https://github.com/furudean/vscode-renpy-warp/releases

## Using the extension

The [_Get started with Ren'Py Launch and Sync_ walkthrough][open-walkthrough]
sets up your project and shows off the main features. To open it, run _Welcome:
Open Walkthrough..._ from the Command Palette (or _Help → Open Walkthrough..._)
and pick it from the list.

See [docs/MANUAL.md](docs/MANUAL.md) for further configuration and use. You can open the manual in Visual Studio Code with
the [_Ren'Py Launch: Open user manual_ command][open-manual].

[open-walkthrough]: https://vscode.dev/redirect?url=vscode%3A%2F%2FPaisleySoftworks.renpyWarp%2Fwalkthrough
[open-manual]: https://vscode.dev/redirect?url=vscode%3A%2F%2FPaisleySoftworks.renpyWarp%2Fmanual

## Version support

Ren'Py 8.3+ supports all features.

On Ren'Py 8.2 and earlier, current line features can't understand `{w}`/`{p}`
and instead show the full line.

Ren'Py 8.0 and earlier does not support .rpe features at all.

Ren'Py 7.x versions may be partially functional, but no support will be provided.

## Development

See [HACKING.md](HACKING.md) for how to build, test and release the extension.
[CONTRIBUTING.md](HACKING.md) covers norms and expectations.

## Attribution

The icon for this extension is a cropped rendition of the Ren'Py mascot, Eileen,
taken from [the Ren'Py website](https://www.renpy.org/artcard.html).
