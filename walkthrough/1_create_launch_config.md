# Launch configuration

![The Run and Debug view, with a link to create a launch.json file](1_create_launch_config.png)

A launch configuration tells the debugger how to start your game.

> **Note**: You can use an external Ren'Py installation if you like, but this walkthrough
> will only cover starting games from Visual Studio Code.

To continue, create a `Renpy Launch and Sync: Launch project` configuration in
.vscode/launch.json:

```jsonc
{
	"version": "0.2.0",
	"configurations": [
		{
			"type": "renpyWarp",
			"request": "launch",
			"name": "Launch Ren'Py project"
		}
	]
}
```

Committing .vscode/launch.json to source control makes the configuration
available to others working on your project.
