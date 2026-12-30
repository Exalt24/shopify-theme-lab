// The welcome email against the Figma frame it follows (email/figma_check.cjs), and the planted faults the check has to
// catch. It reads the frame values saved in email/figma/welcome.frame.json, so it needs no Figma token.
const assert = require('assert');
const fs = require('fs');
const { check, SAVED, PREVIEW } = require('../email/figma_check.cjs');

const html = fs.readFileSync(PREVIEW, 'utf8').replace(/\r\n/g, '\n');
const frame = JSON.parse(fs.readFileSync(SAVED, 'utf8'));

// [what is wrong, text in the email, what it is changed to, what the report has to say]
const FAULTS = [
  ['a button colour one shade off', 'background-color:#c2410c;color:#ffffff;font-family', 'background-color:#c2410d;color:#ffffff;font-family', /button: colour/],
  ['a smaller headline', 'font-size:32px;line-height:37px', 'font-size:30px;line-height:37px', /headline: font size/],
  ['a narrower button', 'width:240px;background-color', 'width:220px;background-color', /button: width/],
  ['more space above the button', 'padding:6px 32px 30px;', 'padding:16px 32px 30px;', /button: top/],
  ['the intro wrapping somewhere else', 'max-width:440px;', 'max-width:300px;', /lines|not found/],
  ['a word the design does not have', 'keeps turns easy.', 'keeps turns very easy.', /copy: only in the email \[very\]/],
  ['another typeface', /font-family:Arial,Helvetica,sans-serif;font-size:32px/, "font-family:Georgia,serif;font-size:32px", /headline: font is/],
];

let failed = 0;
let passed = 0;
function report(name, problem) {
  if (problem) failed += 1;
  else passed += 1;
  console.log(problem ? `FAIL  ${name}\n      ${problem}` : `PASS  ${name}`);
}
const attempt = async (name, fn) => {
  try {
    await fn();
    report(name);
  } catch (e) {
    report(name, String(e.message).split('\n').slice(0, 4).join(' | '));
  }
};

(async () => {
  await attempt('the built welcome email matches the saved Figma frame', async () => {
    const { problems, values } = await check(html, frame);
    assert.deepStrictEqual(problems, []);
    assert.ok(values > 150, `only ${values} values compared`);
  });
  for (const [name, from, to, expected] of FAULTS) {
    await attempt(`fails on ${name}`, async () => {
      const broken = html.replace(from, to);
      assert.notStrictEqual(broken, html, 'the fault was not planted');
      const { problems } = await check(broken, frame);
      assert.ok(problems.some((p) => expected.test(p)), `reported: ${problems.join('; ') || 'nothing'}`);
    });
  }
  await attempt('fails when the design changes and the email does not', async () => {
    const moved = JSON.parse(JSON.stringify(frame));
    moved.layers.find((l) => l.name === 'brand').fill = '#ffcc00';
    const { problems } = await check(html, moved);
    assert.deepStrictEqual(problems, ['brand: colour is #f59e0b in the email, #ffcc00 in Figma']);
  });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
