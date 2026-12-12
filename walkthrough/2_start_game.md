# Running your game

The first time you run the debugger, you will be prompted with a few dialogs:

1. **You will be asked which Ren'Py SDK version to use.** If unsure, select the
   latest version available. Your choice is written to a `.renpy-version` file
   in your workspace for future runs.

   You can also point this at an existing SDK in your operating system.

   ![The Ren'Py SDK version picker](2_pick_sdk.png)

   You can change the version at any time by clicking it in the status bar at
   the bottom right.

2. **You will be asked if it's okay to download this version of Ren'Py.** SDKs
   are downloaded from https://www.renpy.org/dl/ and are stored in the
   applications data directory.
3. **You will be asked if extensions should be used.** These connect the running
   game to Visual Studio Code. Most features depend on this being enabled. Your
   choice is stored in the `renpyWarp.renpyExtensionsEnabled` setting.

Afterwards, the game will start. On future launches it will start right away.

While the game runs, the dialogue it shows is highlighted in the editor, and its
output appears in the _Debug Console_.
