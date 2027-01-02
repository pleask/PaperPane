# Developing PaperPane

For a ready-to-use app, [download the Mac disk image or Linux package](https://github.com/pleask/PaperPane/releases/latest). The following instructions are for working on the source.

## Run the app

Use Node.js 24 or later with npm on Linux or macOS. Run Electron as a regular desktop user. The Linux app requires a graphical session, the usual Chromium system libraries and a working Chromium sandbox. If your desktop restricts unprivileged user namespaces, use the .deb package with its sandbox helper.

```sh
git clone https://github.com/pleask/PaperPane.git
cd PaperPane
npm ci
npm run check
npm start
```

The renderer is in `src/`. The Electron main process, document loading, citation downloads and ChatGPT integration are in `desktop/`. The four-page interactive guide uses invented data. Regenerate it with `npm run sample` after changing `tools/sample.mjs`.

The development app can use an existing Codex CLI login for live AI requests. To try the same sign-in flow as a recipient, use the packaged build described below. It has its own login and ignores environment API keys. The helper uses standard HTTP and HTTPS proxy settings, including `NO_PROXY`, in either uppercase or lowercase. Keep proxy credentials out of the repository.

## Test a change

`npm run check` runs the type checker, unit tests and formatting checks. To exercise the reader, first build it and install Playwright’s headless Chromium.

```sh
npm run build
npx playwright install chromium --only-shell
npm run test:ui
npm run test:theme
npm run test:native
```

On a Linux machine without a desktop session, use a virtual display such as `xvfb-run -a npm run test:native` for Electron tests.

The UI tests intercept network requests and use test data. The selection tests cover local explanations, linked papers, verified web excerpts, cancellation, privacy preferences and follow-ups on pinned sources. The theme suite checks contrast in light and dark appearances. The reader tests also compare figure colours before and after a live theme change. The native suite runs in hidden Electron windows with temporary reading state. It tests a mix of PDF and HTML tabs, independent sidebars, document updates and annotated snapshots. The snapshot test also checks that a saved page cannot contact a local server.

### Research and public sources

Let the reader choose search terms, public sources and the next step when evidence is weak. Keep permissions, fetching, identifier and passage checks, file identity and user choices in the application. New publishers should need no code change. A stable identifier conversion in `desktop/publications.mjs` is an optional shortcut, never an eligibility rule.

- The reader receives only the permitted task context. Public searches use separate requests. An explanation’s selected name, concept or proposed background paper needs a review before public lookup. A clicked citation and an automatic lookup have different permissions.
- Apply `desktop/public-policy.cjs` at every hop, including DNS selection. Keep the same policy in PaperLedge. Codex reports search activity. Fetch and verify each suggested source independently. Only accept a search PDF after heading and edition checks. The main process binds acceptance to the downloaded file and its digest.
- Check alternate terms, an unlisted archive, ambiguous editions, private lookups and misleading metadata with `node --test tests/{citations,resolve-citation,web-source,research,terra,author-source}.test.mjs`. The renderer tests use synthetic documents and simulated model responses.

### Other local features

For suggested references, `src/Viewer.tsx` measures the visible part of each PDF page. `src/suggestions.ts` ranks links in these bounds, including the unambiguous numbered references recovered in `src/anchors.ts`. After scrolling pauses, `src/Suggestions.tsx` appends up to three previews to the same scrollable list as the reader’s own cards. Only **Pin** transfers a preview into the saved stack used by Ask. Run `node tests/suggestions-ui.mjs` after building to exercise the guide, a PDF without links, switching tabs and the offline controls.

`desktop/snapshot.cjs` parses a saved webpage offline in an isolated Electron session. The renderer receives an allowlisted tree of text, markup and embedded images. `src/webDocument.ts` indexes logical paragraphs and `src/webGeometry.ts` locates selections and highlights after reflow. `src/documentTabs.tsx` manages tab order and keeps only the active workspace attached to the window.

Keep test screenshots and local build files under `work/`. The README uses light and dark screenshots in `docs/`. Use the built-in guide or a fictional example for these images and check both appearances before publishing. To try a real download of the paper cited in the guide, run `TEST_ARXIV=1 npm run test:native`.

Two optional tests use a developer’s ChatGPT plan. `npm run test:terra` searches for a public paper. `npm run test:definitions` times explanations for highlights in the guide after a build.

## Build a Debian package

On a Debian or Ubuntu desktop, install `curl`, `tar`, `dpkg`, `coreutils` and `desktop-file-utils`. Run these commands after `npm ci`. Build on a machine matching the intended CPU architecture. The build targets x86-64 (`amd64`) and ARM64 (`arm64`).

```sh
npm run package
npm run test:deb
```

The build pins the Electron download and verifies both the official Codex archive and the two bundled executable digests. It stages the app in `/opt/PaperPane` and adds a `paperpane` command, icon and **Open With** entry for PDF and HTML files. The package marks Chromium’s sandbox helper as root-owned with mode 4755. Build without elevated privileges and install only a package from a trusted source.

The test checks the checksum, unpacks the .deb in a temporary directory, validates the desktop entry, file permissions, licences, application files and helper binaries, and launches the unpacked reader using Playwright. It verifies the guide in both themes and starts and cancels a ChatGPT sign-in in an isolated profile. No system installation or ChatGPT account is needed for the test.

To check the two apps together, also run `npm run package` in a sibling `../PaperLedge` checkout, then run `npm run test:linux-pair` in PaperPane. Set `PAPERLEDGE` to use a different checkout. This optional test opens both packaged apps with a temporary home. It verifies signed-out suggestions, PDF and snapshot opening, tab reuse and a shared note. Use a virtual display for automated runs.

To install a verified x86-64 build from this checkout, run the following from the repository root. Replace the filename for a different version or architecture.

```sh
cd release/0.9.1
sha256sum -c paperpane_0.9.1_amd64.deb.sha256
sudo apt install ./paperpane_0.9.1_amd64.deb
```

Open documents with `paperpane -- document.pdf page.html`. Subsequent invocations reuse the running reader. Linux uses `$XDG_CONFIG_HOME/PaperPane` (normally `~/.config/PaperPane`) for local data.

## Build a disk image

Install Apple’s command line tools and Python 3.11 or later. To build only the application, run `npm run package`. For the application and installer, run the following in the repository root.

```sh
python3 -m venv work/dmg-python
work/dmg-python/bin/python -m pip install -r tools/requirements.txt
npm run dmg
```

The build uses the pinned Apple silicon Codex executables from a matching local installation or the official npm archive. It checks the archive’s integrity on download, the executable digests and OpenAI’s signing identity. Neither an account nor a copy of a developer’s Codex profile is required to build the app.

The installer test mounts the image without opening Finder, copies the application to a temporary folder, ejects the image and launches the copy. It checks the bundle contents, signature and macOS appearance flag. In the installed copy it verifies the reader and the guide page in the current system appearance, switches the test process to the other theme and restores the system setting. It also starts and cancels a sign-in request before a browser opens. Run `node tools/distribute.mjs --check-only` to repeat this against an existing installer.

The disk image and SHA-256 checksum are in `release/<version>/`. The build uses an ad-hoc signature. It does not sign with a Developer ID or submit the app for notarisation.

## Release builds on GitHub

Open [Build release packages](https://github.com/pleask/PaperPane/actions/workflows/release-build.yml), choose **Run workflow** and select the branch or tag to test. The two jobs build and test an Apple silicon disk image and a Linux x86-64 package. Download the archives from the run page within seven days. Extract them to get the installers and their SHA-256 files. Publication is a separate step.

## Before sharing a build

Keep the source checkout free of personal PDFs, local data and credentials. Upload the installer and its checksum to the same GitHub release. Check that the README download links and screenshots match the version you tested. Never include the PaperPane profile, your Codex home or the test profiles. Before reporting a bug, check that example files and screenshots are safe to share.
