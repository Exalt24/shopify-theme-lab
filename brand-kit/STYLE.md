# Brand guide for Harrow & Vale, a sample menswear brand

One page that keeps the store's banners and collection graphics looking like one brand.

![Banners and collection cards](out/sheet.png)

## Colour

| Name | Hex | Use |
|---|---|---|
| Ink | #1B1D1F | Main background and body text on light surfaces |
| Paper | #F1ECE3 | Text on dark surfaces, buttons |
| Stone | #CBBFAE | Secondary text on ink, trouser cards |
| Olive | #4C5141 | Outerwear and the hero panel |
| Rust | #8A4B2F | Knitwear, used sparingly |

## Type and layout

A serif for names and headlines, a plain sans for everything read in passing. Small labels are letter spaced capitals. Copy sits on the left at one margin, with one button per banner.

## Voice

Name the garment and the cloth. No countdown language on brand banners; urgency belongs to the sale sections.

## Fabric textures

Each collection has its own weave, drawn in code: twill for overshirts, rib for knitwear, herringbone for trousers.

## Rebuild

`python render.py` reads `tokens.json` and writes the files in `out/` (needs Pillow). A new collection is one entry in the JSON.
