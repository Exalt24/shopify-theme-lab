// Builds each email from one source (src/<name>.html plus src/<name>.json) into a file per email platform, each with
// that platform's own merge tags, fallback name, conditional block, address and unsubscribe links, and a preview with sample values.
//   node email/build.cjs            writes email/dist/<name>.<platform>.html and preview/email-<name>.html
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

const EMAILS = ['monthly', 'welcome'];

function main() {
  fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
  for (const email of EMAILS) {
    const source = fs.readFileSync(path.join(__dirname, 'src', `${email}.html`), 'utf8').replace(/\r\n/g, '\n');
    const content = JSON.parse(fs.readFileSync(path.join(__dirname, 'src', `${email}.json`), 'utf8'));
    const out = build(source, content);
    for (const name of Object.keys(PLATFORMS)) {
      // HubSpot lists templates by their label, so each email needs its own.
      const file = name === 'hubspot' && email !== 'monthly' ? out[name].replace('monthly email', `${email} email`) : out[name];
      fs.writeFileSync(path.join(__dirname, 'dist', `${email}.${name}.html`), file);
    }
    fs.writeFileSync(path.join(__dirname, '..', 'preview', `email-${email}.html`), out.preview);
  }
  console.log(`built ${EMAILS.join(' and ')} for ${Object.keys(PLATFORMS).join(', ')}, with previews`);
}
module.exports = { build, PLATFORMS, EMAILS };
if (require.main === module) main();
