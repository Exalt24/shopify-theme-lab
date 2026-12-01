// LIFESPAN: permanent
// Renders the LEGACY (pre Online Store 2.0) theme in legacy-theme/ through LiquidJS, the way a vintage theme is rendered:
// there are no JSON templates, a .liquid template places a section by name with {% section 'name' %}, and the settings
// of that section come from config/settings_data.json (current.sections[name].settings), not from the template.
//
// This is not Shopify's renderer. It executes the real Liquid files with Shopify's objects stubbed, so what it proves is
// that the template really includes the section, that the settings file really feeds it and that the markup the script
// reads is the markup the section prints. How Shopify's own engine and the theme editor treat the same files is checked
// separately, on the development store (docs/legacy-theme.md).
const fs = require('fs');
const path = require('path');
const { makeEngine } = require('./shopify_liquid.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_DIR = path.join(ROOT, 'legacy-theme');

// Shopify's generated JSON files start with a block comment.
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\s*\/\*[\s\S]*?\*\/\s*/, ''));

function makeLegacy(themeDir = DEFAULT_DIR, { products = {} } = {}) {
  const locale = readJson(path.join(themeDir, 'locales', 'en.default.json'));
  const data = readJson(path.join(themeDir, 'config', 'settings_data.json'));
  // The object form of "current" is the one that can hold static section settings; the old string form
  // ("current": "Default") points at a preset and holds none, so a settings file in that form is an error here.
  if (!data.current || typeof data.current !== 'object') throw new Error('settings_data.json "current" is not the object form');
  const { sections: sectionSettings = {}, ...themeSettings } = data.current;
  const engine = makeEngine({ root: themeDir, locale });

  const schemaOf = (name) => {
    const src = fs.readFileSync(path.join(themeDir, 'sections', `${name}.liquid`), 'utf8');
    const m = /\{% schema %\}([\s\S]*?)\{% endschema %\}/.exec(src);
    return m ? JSON.parse(m[1]) : { settings: [] };
  };

  // The settings a static section sees: the schema's defaults, overridden by settings_data.json, with a product setting
  // turned into the product object (settings_data.json stores its handle).
  function settingsFor(name) {
    const schema = schemaOf(name);
    const stored = (sectionSettings[name] && sectionSettings[name].settings) || {};
    const out = {};
    for (const s of schema.settings || []) {
      if (!s.id) continue;
      let value = Object.prototype.hasOwnProperty.call(stored, s.id) ? stored[s.id] : s.default;
      if (value === undefined) value = s.type === 'checkbox' ? false : '';
      if (s.type === 'product') value = value ? products[value] || null : null;
      out[s.id] = value;
    }
    return out;
  }

  function renderSection(name, globals) {
    const html = engine.renderFileSync(`sections/${name}.liquid`, { ...globals, section: { id: name, settings: settingsFor(name) } });
    return `<div id="shopify-section-${name}" class="shopify-section">${html}</div>`;
  }

  // {% section 'name' %}: what a vintage theme's templates and layout use.
  engine.registerTag('section', {
    parse(token) {
      this.name = token.args.trim().replace(/^['"]|['"]$/g, '');
    },
    * render(ctx, emitter) {
      emitter.write(renderSection(this.name, ctx.getAll()));
    },
  });

  return {
    dir: themeDir,
    engine,
    settings: themeSettings,
    sectionSettings,
    settingsFor,
    renderSection,
    renderTemplate: (name, globals) => engine.renderFileSync(`templates/${name}.liquid`, globals),
    renderString: (liquid, globals) => engine.parseAndRenderSync(liquid, globals),
  };
}

module.exports = { makeLegacy, DEFAULT_DIR, readJson };
