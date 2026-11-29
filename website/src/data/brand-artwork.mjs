// Existing repository artwork, imported directly so Astro optimizes it for each placement.
// Keep the mascot's original colors, proportions and transparent background.
import primary from '../assets/cuttlely-mascot-primary-1024.webp'
import laptop from '../assets/cuttlely-mascot-laptop-512.webp'
import neutral from '../assets/cuttlely-mascot-neutral-512.webp'
import goggles from '../../../packages/ui/src/assets/images/brand/cuttlely-mascot-goggles.webp'
import lightbulb from '../../../packages/ui/src/assets/images/brand/cuttlely-mascot-lightbulb.webp'
import chromataConductor from '../../../assets/brand/mascots/cuttlely-chromata-conductor.png'
import sqwdSpread from '../../../assets/brand/mascots/cuttlely-sqwd-spread.png'
import anchorDetective from '../../../assets/brand/mascots/cuttlely-anchor-detective.png'
import graspAnalytics from '../../../assets/brand/mascots/cuttlely-grasp-analytics.png'

export const brandArtwork = {
    primary: { image: primary, alt: 'The blue and violet Cuttlely cuttlefish mascot with its tentacles spread.' },
    laptop: { image: laptop, alt: 'The Cuttlely mascot building at a laptop bearing the Cuttlely mark.' },
    neutral: { image: neutral, alt: 'The Cuttlely mascot in its welcoming neutral pose.' },
    goggles: { image: goggles, alt: 'The Cuttlely mascot wearing inspection goggles.' },
    lightbulb: { image: lightbulb, alt: 'The Cuttlely mascot with a glowing idea lightbulb.' },
    'chromata-conductor': {
        image: chromataConductor,
        alt: 'The blue and violet Cuttlely mascot leaning into an energetic conducting cue, with a raised baton and sweeping tentacles.'
    },
    'sqwd-spread': {
        image: sqwdSpread,
        alt: 'The blue and violet Cuttlely mascot holding connected infrastructure cubes together with spread tentacles as its network expands.'
    },
    'anchor-detective': {
        image: anchorDetective,
        alt: 'The blue and violet Cuttlely mascot wearing a detective cap and inspecting evidence through a magnifying glass.'
    },
    'grasp-analytics': {
        image: graspAnalytics,
        alt: 'The blue and violet Cuttlely mascot pointing out insights on an analytics dashboard with bars, a rising trend and a donut chart.'
    }
}
