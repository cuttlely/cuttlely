# cuttlely.com

The Cuttlely website: a home page plus the docs from this repository, built with [Astro](https://astro.build) and [Starlight](https://starlight.astro.build). It is a static site with no analytics and nothing loaded from other sites.

The docs are written in [`docs/`](../docs) and nowhere else. Before every build, `scripts/sync-docs.mjs` copies them into `src/content/docs/` (gitignored), together with the quickstart section of the README, `CHANGELOG.md`, `FAQ.md`, `SECURITY.md`, `CREDITS.md` and `NOTICE`. Links between repository files become site links, and links to code go to GitHub. The sidebar follows the groups in `docs/README.md`.

On the homepage, the renewal release check uses the same synthetic records as Grasp and the API example. The Query Lab switch reproduces the three-order fixture in [the tutorial](../docs/reference/query-lab.md#test-a-revenue-total). Neither demo queries a live database. When changing these examples, reconcile the totals and the enterprise story. Keep managed hosting availability distinct from the self-hosted option.

The animated terminal replays an abridged edit from the [CLI primer](../docs/how-to/cli-primer.md) and three local validation examples. After a CLI change, run the commands on `/developers/#practice` in a fresh copy of the linked ZIP. Verify that only the system message changes. The local check cannot establish how the model will answer.

The workspace section shows four local captures of the 2.x **New UI** in `src/assets/workspace/`. Capture the agent team, approval workflow, renewal evidence and sales dashboard in a local demo workspace with synthetic data. Use the current canvas cards and workspace navigation. Review the full-size images for credentials and customer information before committing. Keep the image descriptions and guide links in `src/data/product-screenshots.mjs` in sync with the captures.

The earlier Grasp lessons use synthesized English narration with the Jane preset of [Pocket TTS by Kyutai](https://huggingface.co/kyutai/pocket-tts-without-voice-cloning). The preset uses p339 from the [CSTR VCTK Corpus v0.92, Yamagishi, Veaux and MacDonald](https://doi.org/10.7488/ds/2645) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Keep attribution in the caption files and video metadata for recordings that use that voice.

The 2.7.3 guide walkthroughs use local Cuttlely browser captures at 1920 × 1080 and 30 frames per second, fictional data, Cuttlely title cards, and xAI Eve narration. Each recording has an English WebVTT track and a WebP poster. Embed it in the companion Markdown page using the [Query Lab examples](../docs/how-to/query-lab.md#video-tutorials-and-usage-guides). Keep each media file within 5,000,000 bytes and use the content hashes from `scripts/media-version.mjs` in player and fallback URLs. Review the finished video, captions, and poster before committing.

The homepage and platform tour share the illustrated renewal example in `src/data/renewal-run.mjs` and five narrated lessons with English captions in `public/media/grasp/`. The sales example uses the five qualifying records from the [Dashflows tutorial](../docs/how-to/dashflows-tutorials.md). The renewal API response is illustrative and uses the same six synthetic deals as the dashboard. The region disclosures use static tutorial data. Check the screenshot selector, request and response switch, and regional totals with JavaScript disabled as well as enabled.

Content screenshots on the home page and in the docs open in a full-screen viewer (zoom, pan, keyboard and touch). With JavaScript off, the same images are links to the full image file. Logos, icons and the mascot are not part of that.

The homepage IBM integration demo and platform walkthrough videos show their posters on first load. Sources stay detached and nothing plays until the visitor clicks play. The walkthrough includes the detailed case study, testing and integrations videos, and product tile loops. The homepage and walkthrough players use the same click-to-play behavior. The testing section uses the same in-place player as the demo. The demo button is centred. The tile button is smaller than the demo button and sits just left of the product name in the preview. The button starts that video from the beginning with sound and pauses any other video. After that click, a product-tile silent loop may play, one at a time, while that tile is on screen, unless Save-Data, reduced motion, or a narrow screen is on. A demo video that was playing with sound returns to the poster, button included. Scrolling that video off screen ends the sound session. Closing a dialog, the narration ending, a media error on that video, or the play being refused can start one on-screen silent loop. An error on any other video leaves the session running. A refused demo play returns the poster. A refused dialog play ends the narration and leaves its sources attached, so the next open plays the file. A volume the visitor set is left as it is. A tile's "Watch with sound" control opens its narrated video. With JavaScript off, that link still opens the file. Captions stay on the testing video.

## Cuttlely 2.0 brand registry

`src/data/brands.mjs` is the shared definition for CUTTLELY and the lifecycle capabilities. It contains official names, identities, actions, taglines, personalities, initial accents and symbols, product/documentation URLs, release and availability. Home, `/platform/`, `/{studio,chromata,anchor,grasp,sqwd}/`, navigation, footer, metadata and the social preview generator consume it. Earlier product routes redirect to the canonical URLs, including the former Anchor product and documentation routes. Product pages identify the 2.0 release and retain feature-specific operating requirements.

The [canonical reference and rollout checklist](../docs/reference/brand-architecture.md) records the complete brief and remaining asset work. Use connected domains rather than sequential stage diagrams. From the repository root, run `node website/scripts/generate-brand-assets.mjs` to regenerate the website social card, light/dark README splashes and brand social previews after changing shared copy. `src/data/brand-artwork.mjs` imports repository mascot art for the registry-selected product splashes and cards. The distinct CHROMATA conductor, SQWD network, ANCHOR detective and GRASP analytics poses live in `assets/brand/mascots/`; all preserve the same Cuttlely character.

The Chromata product page holds the full execution overview and engineering manifesto. The homepage links to it from the API example and next steps. The [benchmark page](src/pages/benchmarks.astro) records the measurements and their limitations, and the [Chromata architecture reference](../docs/reference/chromata-architecture.md) describes the integration boundary and standalone readiness. The [developer](src/pages/developers.astro), [enterprise](src/pages/enterprise.astro) and [2.0 introduction](src/pages/introducing-2-0.astro) pages use the existing API and product documentation as their source.

Keep the [coding agent guide](src/pages/llms.txt.ts) at `/llms.txt` in sync with the developer examples and the released CLI. Check the practice commands against a freshly extracted primer. The [Studio walkthrough](src/components/DataJourney.astro) labels the recording version separately from the current instructions. The enterprise checklist stays in the page and shares only its public URL. These paths use no telemetry.

## Run it

Node 22.22 or newer. The website has its own dependencies and lockfile, separate from the pnpm workspace.

```bash
cd website
npm ci
npm run dev       # http://localhost:4321, after copying the docs
npm run build     # copy the docs, build to dist/, then check the result
npm run preview   # serve dist/
npm test          # unit tests for the build scripts
```

`npm run build` ends with `scripts/check-site.mjs`, which fails the build when:

-   an internal link or `#anchor` does not exist
-   a page loads an image, script or stylesheet from another site
-   an inline script is not listed in the Content-Security-Policy in `render.yaml`

`pnpm verify` at the repository root runs the unit tests and checks every docs link (`node website/scripts/sync-docs.mjs --check-only`) without installing the website.

## What is where

| Path                     | What it is                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| `src/pages/index.astro`  | The home page                                                                                |
| `src/pages/404.astro`    | The page for unknown addresses                                                               |
| `/faq/`                  | The public FAQ, copied from the repository `FAQ.md`                                          |
| `/flowise/`              | Flowise import page (`src/pages/flowise.astro`). `/migrate/` redirects here                  |
| `/flowise/import-guide/` | Import guide (`src/pages/flowise/import-guide.astro`), body in `src/guides/flowise-import/`  |
| `src/components/`        | Header links, hero, footer, screenshot images and the Starlight components the site replaces |
| `src/scripts/`           | Screenshot viewer (bundled module, no inline script)                                         |
| `src/styles/`            | Brand colors (Cuttle Violet, light and dark) and the site layout                             |
| `src/assets/`, `public/` | Logos, mascot, icons, link preview images and the Urbanist font (SIL OFL)                    |
| `scripts/sync-docs.mjs`  | Copies the docs in and rewrites links                                                        |
| `scripts/check-site.mjs` | Checks the built site                                                                        |
| `render.yaml`            | The Render static site: build, headers and redirects                                         |

## Hosting

The site is a free Render static site named `cuttlely-site`, created from `website/render.yaml` (Blueprint Path `website/render.yaml`; the root `render.yaml` is the Cuttlely Blueprint for users). Render builds with `cd website && npm ci && npm run build` from the repository root, publishes `website/dist`, and redeploys when `website/`, `docs/` or the root docs files change. When a build fails, the last good site stays live.

## Release documentation

The 1.7.0 docs describe the security-exception release features: operator-only service settings, host-log proof from the hosting dashboard or Docker/Compose logs, required backups and operator recovery, and enforcement default Off. Publish the source docs and current README content with the gated release; tag, image and npm availability require separate release checks. Check the deployed homepage announcement, upgrade warnings, operator onboarding and access-key how-to with actual sanitized screenshots. A successful application deploy does not prove the static site is current. Seven approved sanitized figures are in `docs/images/access-keys/`, with product 1.6.1 / feature head `5c08b125` capture provenance. AK02/06/08/09 action-only screenshots remain pending; HTML comments do not supply release assets. The website tooling version is independent of the product version.

## Product pages and learning library

`src/data/product-content.mjs` owns the five capability collections, practical walkthroughs, tutorial selections and nine recorded demonstrations. `src/data/product-screenshots.mjs` imports the workspace captures and documentation screenshots. `ProductDetails.astro` renders capability cards, illustrated examples, click-to-play videos and tutorial cards on each product page. `ProductVideo.astro` uses the existing video player behavior and versioned local media URLs, with a direct file fallback and companion guide.

`/learn/` contains the complete video library and indexes every Markdown task guide in `docs/how-to/` at build time. The five `docs/products/` pages are the product documentation entry points. The lifecycle capabilities use the 2.0 launch presentation; feature-specific Experimental BETA flags and operating requirements remain explicit. Existing recordings retain their original UI and version context.

## Review the served documentation

For a final website review, run `npm run build` and `npm run preview` from the website directory, then test actual HTTP routes as well as the build’s file/link checks. A running development server can retain stale documentation routes after content synchronization and builds. If generated docs exist but the development preview returns 404, restart it or review the built site with `preview`. Validate the destination page after following product tutorial links; a passing static link check alone does not establish that the running preview serves the guide.

### Refresh the CLI primer and terminal replay

Use the exact CLI version in `scripts/cli-primer.py` on your PATH and run
`python3 scripts/cli-primer.py` from this folder. The script calls `project setup`
in a temporary directory, validates all three examples and packages only the
guide, schemas, examples, practice patch and README. It updates the recorded CLI output under
`src/data` and the versioned ZIP under `public/downloads`. Run it when the CLI
examples change. Update the download link in `docs/how-to/cli-primer.md` and
recapture the terminal examples if their output changes. No API key is needed.

Run `python3 scripts/cli-primer.py --check` to test the committed download offline
with the repository CLI. This also runs during `npm test` with Python 3 and Node.
It checks the archive contents, validates each example, compares the results
with the homepage replay and confirms the practice patch changes only the prompt.
