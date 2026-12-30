// Builds the monthly email from one source (src/monthly.html plus src/monthly.json) into a file per email platform, each with
// that platform's own merge tags, fallback name, conditional block, address and unsubscribe links, and a preview with sample values.
//   node email/build.cjs            writes email/dist/monthly.<platform>.html and preview/email-monthly.html
// A new month is a new src/monthly.json; the layout does not change.
const fs = require('fs');
const path = require('path');

const PLATFORMS = {
  klaviyo: {
    greeting: "Hi {{ first_name|default:'there' }},",
    if_owner: "{% if person|lookup:'owns_board' == 'yes' %}",
    else_owner: '{% else %}',
    end_owner: '{% endif %}',
    address: '{{ organization.full_address }}',
    preferences_url: '{% manage_preferences_link %}',
    unsubscribe_url: '{% unsubscribe_link %}',
  },
  mailchimp: {
    greeting: '*|IF:FNAME|*Hi *|FNAME|*,*|ELSE:|*Hi there,*|END:IF|*',
    if_owner: '*|IF:OWNSBOARD = yes|*',
    else_owner: '*|ELSE:|*',
    end_owner: '*|END:IF|*',
    address: '*|LIST:ADDRESS|*',
    preferences_url: '*|UPDATE_PROFILE|*',
    unsubscribe_url: '*|UNSUB|*',
  },
  hubspot: {
    greeting: 'Hi {{ contact.firstname|default("there") }},',
    if_owner: '{% if contact.owns_board == "yes" %}',
    else_owner: '{% else %}',
    end_owner: '{% endif %}',
    address: '{{ site_settings.company_name }}, {{ site_settings.company_street_address_1 }}, {{ site_settings.company_city }}',
    preferences_url: '{{ subscription_preference_url }}',
    unsubscribe_url: '{{ unsubscribe_link }}',
    // The annotation is what makes HubSpot's Design Manager list the uploaded file as an email template.
    header: '<!--\n  templateType: email\n  isAvailableForNewContent: true\n  label: Ridge and Rail monthly email\n-->\n',
  },
};

// What a reader on the list with a first name and no board sees; used only for the preview and screenshots.
const SAMPLE = {
  greeting: 'Hi Sam,',
  if_owner: '<!--',
  else_owner: '-->',
  end_owner: '',
  address: '1 Example Road, Sample Town',
  preferences_url: 'https://dac-dev-store.myshopify.com/account',
  unsubscribe_url: 'https://dac-dev-store.myshopify.com/account',
};

function render(source, values) {
  return source.replace(/\[\[(\w+)\]\]/g, (all, name) => {
    if (!(name in values)) throw new Error(`no value for [[${name}]]`);
    return values[name];
  });
}

const escapeText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function build(source, content) {
  const text = {};
  for (const [k, v] of Object.entries(content)) text[k] = ['base', 'images', 'campaign'].includes(k) ? v : escapeText(v);
  const out = {};
  for (const [name, tags] of Object.entries(PLATFORMS)) out[name] = (tags.header || '') + render(source, { ...text, ...tags });
  out.preview = render(source, { ...text, ...SAMPLE });
  return out;
}

function main() {
  const source = fs.readFileSync(path.join(__dirname, 'src', 'monthly.html'), 'utf8').replace(/\r\n/g, '\n');
  const content = JSON.parse(fs.readFileSync(path.join(__dirname, 'src', 'monthly.json'), 'utf8'));
  const out = build(source, content);
  fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
  for (const name of Object.keys(PLATFORMS)) fs.writeFileSync(path.join(__dirname, 'dist', `monthly.${name}.html`), out[name]);
  fs.writeFileSync(path.join(__dirname, '..', 'preview', 'email-monthly.html'), out.preview);
  console.log(`built ${Object.keys(PLATFORMS).join(', ')} and preview/email-monthly.html`);
}

module.exports = { build, PLATFORMS };
if (require.main === module) main();
