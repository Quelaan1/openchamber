# Our own version

This branch, `release/tur-290-own-mac-version`, is the newest official OpenChamber release plus our changes. Builds are published as releases of this fork and are named `<official version>-own.<number>`, such as `2.12.0-own.3`.

A build of ours follows only our releases. An official release reaches it merged into our next build, so updating never removes our changes.

## Adding a change

1. Commit it on this branch, or merge a feature branch into it.
2. If a user would notice it, add one line to `changes.md` in the changelog's style. The update window shows the lines the last build did not have.
3. Push to `fork`. The next check picks it up.

The branch is public: commit with GitHub's private address (`…@users.noreply.github.com`). The build refuses commits of ours with another one.

Change `packages/*/package.json` versions never: only the build sets our number, and only in the desktop app. The server inside keeps the official number, which extensions, connected machines and npm installs go by.

## Commands

```sh
bun scripts/own-version/own-version.mjs check     # prints what is waiting to be built, or nothing
bun scripts/own-version/own-version.mjs package   # builds and signs without tests, to try the packaging
bun scripts/own-version/own-version.mjs build     # merges, tests, builds and signs, publishes nothing
bun scripts/own-version/own-version.mjs release   # the same, then publishes
scripts/own-version/release-detached.sh           # release, safe from the end of the shell that started it
```

The build runs only the tests that belong to files we changed; the official release already passed the full run.

`release` stops without publishing when anything fails. When an official release changed the same code as we did, it leaves the merge open and names the files: settle them, keep both behaviours, commit, run it again. When OpenChamber has accepted one of our changes, take their version and drop ours.

## Signing

Builds need the Developer ID certificate in this Mac's keychain. macOS accepts an update only from the same certificate, so all builds must use it.

Without an Apple notary profile, updates work, but a copy downloaded in a browser has to be allowed by hand in System Settings. To notarize, save a profile once with `xcrun notarytool store-credentials openchamber-own`; the build finds it.
