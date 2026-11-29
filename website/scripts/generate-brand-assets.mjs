#!/usr/bin/env node
/* eslint-disable no-console -- asset generation script */
// Rebuild public splash/banner assets from the shared copy, existing vector logo and original mascot.
// This preserves the source artwork; the composition is the SVG in generate-og.mjs.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { renderOg } from './generate-og.mjs'
import { anchor, platform } from '../src/data/brands.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const brand = path.join(root, 'assets/brand')
const light = path.join(brand, 'social/cuttlely-og-light.png')
const dark = path.join(brand, 'social/cuttlely-og-dark.png')
await renderOg({ out: light })
await renderOg({ out: dark, theme: 'dark' })
fs.copyFileSync(light, path.join(root, 'website/public/social/og-light.png'))
fs.copyFileSync(light, path.join(brand, 'readme/cuttlely-readme-header-light.png'))
fs.copyFileSync(dark, path.join(brand, 'readme/cuttlely-readme-header-dark.png'))
await sharp(light)
    .resize(1280, 640, { fit: 'contain', background: '#f5f8fe' })
    .png()
    .toFile(path.join(brand, 'social/cuttlely-github-social-preview.png'))
const manifestPath = path.join(root, 'website/public/site.webmanifest')
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
manifest.name = platform.name
manifest.description = `${platform.identity}. ${platform.summary}`
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 4)}\n`)
const anchorMark = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" role="img">',
    `  <title>${anchor.fullName}</title>`,
    ...anchor.icon.paths.map((d) => `  <path d="${d}" />`),
    '</svg>',
    ''
].join('\n')
fs.writeFileSync(path.join(brand, 'logo/cuttlely-anchor-mark.svg'), anchorMark)
console.log('brand assets: rebuilt website social card, light/dark README splashes, social previews and Anchor mark')
