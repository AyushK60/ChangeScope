# Run ChangeScope locally

Use a trusted copy of ChangeScope with [Node.js 24 and npm](https://nodejs.org/). Git is needed for local revision commands. For browser analysis, use a recent desktop browser with Web Workers and WebGL. Edge on Windows was used for the captures. Folder and drop APIs vary across browsers.

## Windows

1. Open the project directory and double-click [Start.bat](../Start.bat). The launcher checks installed dependencies against the lockfile and runs npm when necessary. The first run may need registry access.
2. Keep the terminal open. The default browser opens on localhost. If port 5173 is busy the server can choose another port. Starting the same checkout again reopens it.
3. Double-click [Stop.bat](../Stop.bat) in the same directory when done. This stops the launcher-managed server for that checkout.

## Terminal

Run these in the directory containing [package.json](../package.json). In PowerShell you can use `npm.cmd` in place of `npm`.

```sh
npm ci
npm run dev
```

Follow the local URL printed in the terminal. Stop with Ctrl+C. For a local preview with the production content security policy, use the following commands instead after installation.

```sh
npm run build
npm run preview
```

Vite serves `dist` over HTTP. Opening its HTML directly from disk can prevent modules and workers from loading. The [CLI](CLI.md) has its own build.

## First survey

Choose **Explore the demo**, dismiss the tour hint if shown, press `/` and search for `result.ts`. Open the shared module and select **Rehearse**. Seven files import it directly in this fixture. Open **Details** to explore paths.

For a real example, return home and use **Choose folder** to select this checkout’s `src` directory. Pick the source folder itself, without dependency or build directories. Review **Coverage**, then search for `traversal.ts`. This survey includes test files, unlike the filtered README command.

## Troubleshooting

| Symptom | Next step |
| --- | --- |
| Launcher closes or cannot find Node | Install Node.js 24 with npm, reopen the terminal and run the terminal commands to see errors. The launcher rejects Node below 22.12. |
| Installation fails | Check registry access and available disk space. Stop other processes using this checkout before running `npm ci` again. |
| Folder selection or drop unavailable | Try a plain ZIP of the source directory. Narrow the root if the entry or byte limit is reached. |
| Graph unavailable | Check WebGL support and hardware acceleration. Use the text view or the CLI for file relationships. |
| GitHub quota exhausted | Wait for reset, reopen a saved snapshot or use **Open local ZIP**. Confirm the pinned revision before using a cached result. |
| History command fails | Use a normal Git checkout with local commits, a fresh output filename and a Git version supporting `--no-lazy-fetch`. See [exit codes](CLI.md). |

[Walk through the features](FEATURES.md) · [Review limits](LIMITATIONS.md) · [Understand storage](SECURITY.md)
