// cuttlely.com: the home page plus the repository docs, built with Astro and Starlight.
// scripts/sync-docs.mjs copies ../docs (and the README quickstart, CHANGELOG, FAQ, SECURITY, CREDITS) into
// src/content/docs before every build, so the repository stays the single source of truth.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'
import { applyScreenshotZoom } from './scripts/apply-screenshot-zoom.mjs'
import { mediaUrl } from './scripts/media-version.mjs'
import { omitLangflowImportFromSitemaps } from './scripts/omit-langflow-sitemap.mjs'
import { REPO_ONLY_DOCS, REPO_URL, SITE_URL } from './scripts/site-config.mjs'
import { docRoute } from './scripts/sync-docs.mjs'
import { platform, socialAlt, towers } from './src/data/brands.mjs'

const ogImage = `${SITE_URL}${mediaUrl('/social/og-light.png')}`

const sidebarFile = new URL('./src/generated/sidebar.json', import.meta.url)
const sidebar = fs.existsSync(sidebarFile) ? JSON.parse(fs.readFileSync(sidebarFile, 'utf8')) : []

export default defineConfig({
    site: SITE_URL,
    trailingSlash: 'always',
    redirects: {
        // trailingSlash is always, so /migrate and /migrate/ are one route. Render still lists both.
        '/migrate/': '/flowise/',
        ...Object.fromEntries(Array.from(REPO_ONLY_DOCS, ([file, destination]) => [docRoute(file), destination])),
        '/products/prism/': '/grasp/',
        '/iridia/': '/anchor/',
        '/products/iridia/': '/anchor/',
        '/docs/products/iridia/': '/docs/products/anchor/',
        ...Object.fromEntries(towers.map(({ slug, url }) => [`/products/${slug}/`, url])),
        '/docs/products/prism/': '/docs/products/grasp/'
    },
    // No telemetry, analytics or outside requests from the build or the pages.
    devToolbar: { enabled: false },
    integrations: [
        {
            name: 'screenshot-zoom',
            hooks: {
                'astro:build:done': async ({ dir }) => {
                    applyScreenshotZoom(fileURLToPath(dir))
                }
            }
        },
        starlight({
            title: 'Cuttlely',
            description: `${platform.identity}. ${platform.summary}`,
            logo: {
                light: './src/assets/cuttlely-logo-horizontal.svg',
                dark: './src/assets/cuttlely-logo-horizontal-dark.svg',
                alt: 'Cuttlely',
                replacesTitle: true
            },
            favicon: '/favicon.svg',
            head: [
                { tag: 'link', attrs: { rel: 'icon', href: '/favicon.ico', sizes: '48x48' } },
                { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' } },
                { tag: 'link', attrs: { rel: 'manifest', href: '/site.webmanifest' } },
                {
                    tag: 'link',
                    attrs: {
                        rel: 'preload',
                        href: '/fonts/Urbanist-latin-VariableFont_wght.woff2',
                        as: 'font',
                        type: 'font/woff2',
                        crossorigin: ''
                    }
                },
                { tag: 'meta', attrs: { name: 'theme-color', content: '#6A3DF2' } },
                { tag: 'meta', attrs: { property: 'og:image', content: ogImage } },
                { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
                { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
                {
                    tag: 'meta',
                    attrs: {
                        property: 'og:image:alt',
                        content: socialAlt
                    }
                },
                { tag: 'meta', attrs: { name: 'twitter:image', content: ogImage } }
            ],
            social: [{ icon: 'github', label: 'Cuttlely on GitHub', href: REPO_URL }],
            editLink: { baseUrl: `${REPO_URL}/edit/main/docs/` },
            sidebar,
            customCss: ['./src/styles/brand.css', './src/styles/site.css', './src/styles/chromata.css'],
            components: {
                SocialIcons: './src/components/HeaderLinks.astro',
                Footer: './src/components/Footer.astro',
                MarkdownContent: './src/components/MarkdownContent.astro',
                Hero: './src/components/Hero.astro',
                PageTitle: './src/components/PageTitle.astro'
            },
            disable404Route: true,
            lastUpdated: false,
            credits: false,
            pagination: true,
            tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 },
            titleDelimiter: '·'
        }),
        {
            name: 'omit-langflow-import-sitemap',
            hooks: {
                'astro:build:done': async ({ dir }) => {
                    omitLangflowImportFromSitemaps(fileURLToPath(dir))
                }
            }
        }
    ]
})
