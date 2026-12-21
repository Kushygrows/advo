<img src="assets/advo-mark.svg" alt="" width="56" height="56" align="left" />

# Advo

Turn research notes into a post, article or video outline. Keep the source beside the claim as you write.

[Watch the 45-second demo](advo-tutorial.mp4) · [Get the desktop app](https://github.com/Kushygrows/advo/releases/latest) · [Read the guide](advo-instructions.md)

## Try it without an account

1. [Open `advo.html` on GitHub](advo.html), choose **Download raw file**, then open the saved file in a modern browser. No server or installation is required for drafting.
2. Pick a fact in the fact bank. Open its source and check that the wording, date and context match what you want to say.
3. Choose a writing angle and a destination. Compare a short caption with an article or a timed video outline. Review the draft before copying it.

Prefer a desktop window? [Releases](https://github.com/Kushygrows/advo/releases) include Windows installers and portable builds, plus Linux AppImage and Debian packages. Windows builds are unsigned. Verify the source and publisher before running downloaded software.

## Choose the right output

| Goal | Start here | Review before sharing |
| --- | --- | --- |
| Adapt one claim to several platforms | Choose a fact and a writing angle, then select the platforms. | Check the character count, source link and any automatic trimming. |
| Write a longer piece | Collect related facts, then choose **Blog post**, **Article** or **School report**. | Check each citation and remove unrelated facts from the draft. |
| Record a video | Assemble a timed outline and practice with the teleprompter. | Read it aloud and compare the spoken claims with the original sources. |

**Advo helps you review a draft. It does not verify that a claim is true.** Source tiers and language flags are prompts to investigate, not judgments about accuracy. Outlet ratings, where shown, are attributed to [AllSides](https://www.allsides.com/media-bias/ratings).

Use **Guided** for a step-by-step walkthrough or **Classic** for all panels at once. **Settings** includes larger text, alternate fonts and reduced motion. The [guide](advo-instructions.md) covers note imports, fact management, shortcuts and video tools.

## What stays local

- **Drafting:** Work with the local file without an account. Autosaved data is stored in the current browser or app profile. By default it is not encrypted. **Privacy & storage** offers optional passphrase encryption for autosaved data. Keep the passphrase safe and export work you need to retain before clearing site data.
- **Research and note extraction:** Sync can use a local model or a configured provider. Online providers may receive your subject or note text, and may charge for usage. Check the destination before sending sensitive material. The optional [cloud worker](cloud-worker) has a separate [setup guide](cloud-worker/SETUP.md).
- **Links and updates:** Following a source or a search link opens an external site. Desktop update checks contact GitHub when enabled in **Settings → Updates**.

## Development

For the desktop app, use [Node.js 24 LTS](https://nodejs.org/) (24.15 or newer in the 24.x line). From a reviewed checkout:

```sh
npm ci
npm start
```

To build locally, use `npm run dist:win` on Windows or `npm run dist:linux` on Linux. See the [desktop workflow](.github/workflows/build.yml) for packaging details.

### Run the tests

Use an isolated Python 3.11 environment with Node on the path. Run these commands from the project root:

```sh
python -m pip install -r tests/requirements.txt
python -m playwright install chromium
node tests/test_main_ipc.js
python tests/run_regression.py
```

On a fresh Linux runner, Chromium may also need system libraries. The regression runner checks the page’s Content Security Policy hashes and the cloud worker’s license handling before the Python tests. The IPC test uses a mock Electron host, not an installed desktop app.

## Contributing

Please include a short example of the behavior you changed, the checks you ran and any platform limitations. Update the [guide](advo-instructions.md) for user-facing changes. Use synthetic examples rather than real notes, keys or account details.

## License and credits

[MIT](LICENSE) · Created by Kushy. The app embeds [Atkinson Hyperlegible](https://github.com/googlefonts/atkinson-hyperlegible) by the Braille Institute of America and [Lexend](https://github.com/googlefonts/lexend) by the Lexend Project Authors. Both are distributed under the SIL Open Font License 1.1. See the [bundled font licenses](fonts-licenses).
