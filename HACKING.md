# Hacking Ren'Py Launch and Sync

This document is both a guide and contains some expectations that you should
know about if you want to make changes to Ren'Py Launch and Sync.

Many of the scripts used during development are executed with `npm run` or
executables in `scripts/`. A UNIX-like system is assumed.

## Style conventions

- Snake case for functions and variables
- Use Prettier to format all source code
- Add user-facing changes under `## Unreleased` in `CHANGELOG.md`
- Update `docs/MANUAL.md` when behavior changes

## Platform support

The extension ships as a single `.vsix` for all platforms. There are no
per-platform builds, so every file in the package must work on Linux, macOS and
Windows.

- Don't add dependencies with native addons or prebuilt binaries unless they
  have universal platform support.
- Prefer pure JavaScript packages
- If a platform-specific binary is unavoidable, its addition should be
  discussed.

## Setup

You will need Node.js 22.18 or newer. Install dependencies using `npm install`.

## Debugging

- Extension logs go to the _Ren'Py Launch and Sync - Extension_ output channel.
- Set the channel's log level to _Trace_ or _Debug_ for more.

Press <kbd>F5</kbd> and pick _Run Extension_ to open the debugger. This builds
once with esbuild before launch. Relaunch the window to pick up changes.

## Testing

Tests can be run with `npm run test`, or more granularly with `test:unit` or
`test:extension`.

## Icon font

The extension's custom icons are defined in `assets/icons.woff` and
`package.json`.

To add an icon:

1. Put an SVG in `icons/`. Use filled paths with `fill="currentColor"`. Strokes
   don't survive the conversion, so outline them first.
2. Add the SVG to the `glyphs` variable in `scripts/build-font.ts` with a free
   codepoint
3. Add a matching entry to `contributes.icons` in `package.json`
4. Run `./scripts/build-font.ts` and commit the resulting `assets/icons.woff`

The script fails if `glyphs` and `contributes.icons` disagree or a codepoint
repeats. The build is deterministic, so rerunning it without changes leaves the
font byte-identical.

## Releasing

`jq` must be on $PATH.

`scripts/release.sh <major|minor|patch>` bumps `package.json` and
`package-lock.json`, renames `## Unreleased` to `## <version> - <date>`, makes a
commit and tags it as `v<version>`.

When pushed, the tag triggers the release workflow at
`.github/workflows/release.yaml`. This workflow:

1. Builds `renpy-warp-v<version>.vsix` and uploads it as a workflow artifact.
2. Publishes the extension to the VS Code Marketplace and Open VSX. Both use
   OIDC trusted publishing.
3. Creates a GitHub release with the `.vsix` attached

The `workflow_dispatch` trigger can be used as a dry run to validate a release
candidate.
