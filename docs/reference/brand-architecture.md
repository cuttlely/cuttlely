# Cuttlely 2.0 brand architecture

CUTTLELY is the Native Agentic Application Platform that unites interconnected lifecycle capabilities: STUDIO, CHROMATA, ANCHOR, GRASP and SQWD. Chromata is the native execution foundation for the platform’s agent workloads. Other features can use the platform independently of that execution path. [Technical architecture](./chromata-architecture.md).

## Platform message

**CUTTLELY 2.0**

Cuttlely 2.6.0 is the current release. The identities, actions and taglines below are unchanged. Cuttlely 2.0.0 introduced this native platform.

**The Anatomy of Intelligence.**

_Specialized by design. United by Cuttlely._

From design to execution.\
From evidence to understanding.\
From development to scale.

**DESIGN · EXECUTE · VERIFY · UNDERSTAND · SCALE**

**One intelligent platform. Specialized capabilities. A native execution core.**

**United by Cuttlely. Powered by Chromata.**

**Chromata powers intelligence. Anchor grounds intelligence. Grasp delivers intelligence.**

**Built for developers. Engineered for enterprise.**

## Canonical identities

| Brand        | Product identity                    | Action     | Lifecycle responsibility          | Visual personality        |
| ------------ | ----------------------------------- | ---------- | --------------------------------- | ------------------------- |
| **CUTTLELY** | Native Agentic Application Platform | Unite      | Platform integration              | Intelligent, approachable |
| **STUDIO**   | Agent Development Platform          | Design     | Design, develop and govern        | Creative, structured      |
| **CHROMATA** | Scalable Native Agent Harness       | Execute    | Runtime and orchestration         | Adaptive, powerful        |
| **ANCHOR**   | Trusted Intelligence Engine         | Verify     | Evidence and analytical assurance | Grounded, dependable      |
| **GRASP**    | Agentic Business Intelligence       | Understand | Business insights and analysis    | Insightful, actionable    |
| **SQWD**     | Managed Agent Infrastructure        | Scale      | Deployment and operations         | Reliable, distributed     |

Use these names, identities and action verbs exactly. Substitutions require maintainer approval. CUTTLELY is the overarching identity; each capability has a recognizable product identity within the Cuttlely ecosystem.

<span id="five-interconnected-towers" aria-hidden="true"></span>

## Cuttlely Agentic Application Lifecycle

The Agentic Application Lifecycle (AALC) adapts the familiar Software Development Lifecycle (SDLC) to applications that use agents. Teams compose the capabilities they need around Chromata, the native execution core.

The intelligence, adaptability and coordinated capabilities of the cuttlefish inspire the platform. Each capability is a specialized tentacle: it fulfills a distinct responsibility and benefits from the broader ecosystem's intelligence and infrastructure.

The capabilities are interconnected technology domains that applications compose according to their requirements. They must not appear as disconnected products or mandatory sequential execution stages. The order of the action verbs is the canonical messaging order, not a runtime pipeline. Show both each capability's independence and the power of integration.

### STUDIO

**Agent Development Platform · Design**

Where intelligence is designed.

Creative, structured. STUDIO is the development domain for designing agents and agentic applications. Current related guides cover [canvases](../how-to/canvas.md), [building teams](../how-to/harnesses.md) and [drafts and version history](../how-to/versioning.md). STUDIO brings these design capabilities together in the current release, Cuttlely 2.1.

### CHROMATA

**Scalable Native Agent Harness · Execute**

Where intelligence comes alive.

Adaptive, powerful. CHROMATA is the native harness domain for agent execution. CHROMATA provides the native execution path in Cuttlely 2.0.0 and later. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime, maintained in the [cuttlely-hermes](https://github.com/cuttlely/cuttlely-hermes) repository. The [native runtime guide](./kraken-native-runtime.md) covers upgrades from those earlier releases. Kraken remains the development branch name; CHROMATA is the product brand. Paths, API fields and runtime selection values retain their existing names.

<span id="iridia" aria-hidden="true"></span>

### ANCHOR

**Cuttlely Anchor · Trusted Intelligence Engine · Verify**

Intelligence anchored in evidence.

**Don't let intelligence drift.**

Grounded, dependable, precise. Anchor establishes trust through controlled data execution, protected evidence, deterministic outputs for supported contracts and traceable provenance. Related current capabilities include [tested saved queries](../how-to/pinned-queries.md), [trusted output contracts](./trusted-outputs.md) and [evaluations](../how-to/evaluations.md). A tested query is not an approval, and a specific output contract does not verify every answer an agent produces.

### GRASP

**Agentic Business Intelligence · Understand**

Where intelligence becomes insight.

Insightful, actionable. GRASP is the business intelligence domain for agentic analysis and understandable insight. Related current guides cover the [Analyst](../how-to/analyst.md) and [answer tables](../how-to/answer-tables.md). [Dashflows](../how-to/dashflows.md) provides dashboards for authorized teams.

### SQWD

**Managed Agent Infrastructure · Scale**

Where intelligence reaches its full operational potential.

Reliable, distributed. SQWD is the managed infrastructure domain. Its [Docker](../how-to/docker.md), [Render](../how-to/render.md) and [operator](../how-to/instance-operator.md) guides describe installations operated by you.

### CUTTLELY

**Native Agentic Application Platform · Unite**

Specialized by design. United by Cuttlely.

Intelligent, approachable. CUTTLELY unites all five domains. Product pages and diagrams should keep that relationship visible even when presenting only one capability.

## Website registry and visual system

[`website/src/data/brands.mjs`](../../website/src/data/brands.mjs) contains each official brand name, product identity, action verb, tagline, visual personality, accent color, iconography, product page URL, documentation entry point, release and availability status. The homepage, platform overview, product pages, navigation, footer, metadata and social preview generator consume it wherever practical. Change shared definitions there instead of copying product descriptions into components.

The website uses the existing Cuttlely mark, original cuttlefish mascot artwork and Urbanist display typography with system body text. Product headings use the same type family, spacing and card structure to stay visibly related. Color, line symbols and copy distinguish responsibilities; names and verbs must remain readable without color.

The website accent and symbol assignments below define the Cuttlely 2.0 visual system. The registry is the implementation source for these assignments; preserve the canonical names, identities and actions when extending this family.

| Brand    | Accent            | Iconography            |
| -------- | ----------------- | ---------------------- |
| CUTTLELY | Violet `#6a3df2`  | Existing Cuttlely mark |
| STUDIO   | Violet `#7c3aed`  | Design grid            |
| CHROMATA | Magenta `#be185d` | Adaptive branches      |
| ANCHOR   | Teal `#0f766e`    | Minimal line anchor    |
| GRASP    | Amber `#b45309`   | Analytics insight      |
| SQWD     | Blue `#1d4ed8`    | Distributed nodes      |

Product splash sections and product cards use the same established Cuttlely character in distinct poses: laptop for STUDIO, an energetic orchestral conducting pose with a raised baton and sweeping cues for CHROMATA, a detective pose with a magnifying glass for ANCHOR, an analytics dashboard for GRASP and spread tentacles holding connected infrastructure cubes together for SQWD. Preserve the original face, anatomy, blue-violet colors, proportions, three-quarter perspective and soft 3D finish. Distinguish the products through poses and role-specific props, not different characters or recolors. The primary mascot stays with CUTTLELY. The [Product pose assets and final prompts](../../assets/brand/mascots/README.md) are separate transparent PNGs; the original source remains intact. The asset adapter in `website/src/data/brand-artwork.mjs` imports the images, and the registry assigns each placement. Mascots remain at least 96 pixels wide. Five-card layouts center their incomplete row; four-card layouts use paired columns. Splash logos and symbols belong in captions below the artwork, where they cannot cover the mascot or its props.

The SVG composition in `website/scripts/generate-og.mjs` and the `generate-brand-assets.mjs` command regenerate the website social card, light/dark README splashes, light/dark brand social cards and GitHub preview from the existing mark and mascot with the canonical copy.

The lifecycle map places Chromata at the execution core. Each line connects a capability to the execution core. The caption explains how production runs, evaluations, source evidence and business insights can guide subsequent changes in Studio. SQWD is labeled optional for self-hosted installations. Security, governance and observability apply throughout the lifecycle. See [run observability](../how-to/observability.md#harness-runs), [evaluations](../how-to/evaluations.md) and [controlled publishing](../how-to/ab-testing.md).

## Availability and release language

The lifecycle capabilities describe the native platform that is current in Cuttlely 2.1. Cuttlely 2.0.0 introduced that platform. SQWD represents the optional managed infrastructure direction, and self-hosting is supported. Use the approved platform message and product identities throughout the website, documentation and promotional copy, without blanket planned or in-development labels. The registry records this presentation. Feature-specific availability, support requirements and Experimental BETA flags remain explicit in the implementation guides. Published artifact versions and release history follow the release process and [changelog](../../CHANGELOG.md).

Keep package names, file paths, environment variables, saved data and API names stable. Existing guides retain the actual UI labels and commands. Preserve third-party attribution in [CREDITS](../../CREDITS.md), [NOTICE](../../NOTICE) and the licenses. Historical release notes, screenshots and recordings retain their original version context.

## Messaging and rollout checklist

This architecture is authoritative for every surface below. The website uses the approved 2.0 launch presentation; future campaign and packaging work follows the same identities.

| Surface or requirement                             | Cuttlely 2.0 implementation                                                                                                   | Future extension                                                                                      |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Official names, identities, verbs and six taglines | This reference and shared registry                                                                                            | Keep exact wording in future copy                                                                     |
| Homepage and platform-wide message                 | Registry-driven hero, lifecycle section and signoff                                                                           | Review later campaign variants against this reference                                                 |
| Product pages and information architecture         | Platform overview and five product pages with capabilities, illustrated examples, demos and tutorials                         | Extend content as capabilities qualify                                                                |
| Navigation and documentation                       | Product documentation entries, per-page section links and a complete learning hub in main navigation                          | Extend implementation guides when behavior changes                                                    |
| Shared registry fields                             | Identity, action, tagline, personality, accent, icon, URLs, release and availability                                          | Update status only with release evidence                                                              |
| Multi-tentacled, composable platform               | Connected hub map and integration copy                                                                                        | Apply the same model to future diagrams                                                               |
| Logos and iconography                              | Existing platform mark and five related line symbols                                                                          | Final product logo asset suite and review                                                             |
| Typography and accent colors                       | Shared typography and initial registry accents                                                                                | Final visual system review and exported assets                                                        |
| Architecture diagrams                              | Platform map and this composition guidance                                                                                    | Review technical diagrams when their depicted architecture changes                                    |
| Product demonstrations                             | All twenty-four narrated recordings playable in the learning library and mapped to relevant product pages with source context | Record dedicated native runtime, GRASP and managed infrastructure demonstrations when qualified       |
| Social and promotional assets                      | Website and light/dark brand social previews, GitHub preview and reusable messaging blocks                                    | Campaign-specific assets and profile updates                                                          |
| Release announcements                              | Availability language and reusable announcement block                                                                         | Actual 2.0 announcement after release qualification                                                   |
| Future commercial packaging                        | Canonical identities and product relationships recorded                                                                       | Maintainer decisions on offers, pricing and availability                                              |
| Images, mascots and splashes                       | Existing mascot family in product splashes and cards; regenerated light/dark README banners                                   | Final product artwork review; retain historical screenshots and recordings with their version context |

Reusable copy for demonstrations, social posts, promotion and release preparation is in [Cuttlely 2.0 messaging](../../assets/brand/cuttlely-2-messaging.md). Future commercial packaging must preserve these identities and composition rules; this document sets no prices, plans or entitlement boundaries.

## Product content and learning resources

Each product page includes capability highlights, existing UI screenshots, relevant playable demonstrations, a practical starting walkthrough, six tutorial links and connections to the wider platform. `website/src/data/product-content.mjs` maps those resources to the canonical identities; `product-screenshots.mjs` imports existing guide images. The [product documentation](../products/studio.md) starts from the same capabilities and preserves actual UI labels and availability.

The website learning hub at `/learn/` exposes all twenty-four narrated demonstrations and builds its complete how-to index directly from `docs/how-to/`. The onboarding, Query Lab and Grasp walkthroughs show the Cuttlely 2.7.3 interface. Historical demonstrations retain their original version context and link to current feature guides. Extend the media library with additional native runtime, GRASP and infrastructure walkthroughs as needed. Product pages expose videos and tutorials in their local navigation, and the main header and footer link to the complete library.

## GRASP name and launch presentation

The current brief names **GRASP** as the Agentic Business Intelligence domain. Its action is **Understand**, its tagline is **Where intelligence becomes insight.**, and its visual personality is **Insightful, actionable**. GRASP replaces the previous working name throughout active messaging, navigation, documentation and artwork references. Legacy product and documentation URLs redirect to the GRASP entry points. The lifecycle narrative and composable platform relationship are unchanged.
