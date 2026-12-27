# Launch configuration

![The Run and Debug view, with a link to create a launch.json file](1_create_launch_config.png)

A launch configuration tells the debugger how to start your game in this
workspace.

To continue, add a `Renpy Launch and Sync: Launch project` configuration to
[.vscode/launch.json](command:workbench.action.debug.configure):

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

Committing this file to source control makes the configuration available to
others working on your project.
