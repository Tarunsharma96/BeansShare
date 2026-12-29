import { html, size } from './html.js';
import { icon, platformMark } from './icons.js';
import { page } from './layout.js';
import { uploader } from './uploader.js';

const DESCRIPTION = 'Upload your Android APK or iOS IPA, generate a shareable link, and let your testers install builds directly on their devices.';

/** An illustration of a finished upload and the page a tester sees. */
const preview = (host) => html`
<div class="preview" aria-hidden="true">
  <div class="window">
    <div class="sample"><span class="app-icon">${icon('mountain')}</span><div><strong>Trail Log</strong><span>Version 2.4.1 (241)</span></div><span class="tag">${platformMark.android} Android</span></div>
    <p class="success">${icon('success')} Your build is ready to share</p>
    <div class="link"><span>${host}/b/x7Kd2mQp</span><b>Copy</b></div>
    <div class="scan"><img src="/qr.svg" alt=""><div><strong>Scan to install</strong><span>Point a phone’s camera at the code to open the install page.</span></div></div>
  </div>
  <div class="handset">
    <span class="app-icon">${icon('mountain')}</span>
    <strong>Trail Log</strong><span>Version 2.4.1</span>
    <b>Install</b>
    <dl><div><dt>Requires</dt><dd>Android 8.0</dd></div></dl>
  </div>
</div>`;

const hero = (host) => html`
<section class="hero">
  <div class="wrap">
    <div>
      <h1><span>Your Builds.</span> <span>One Link.</span> <span>Ready to Install.</span></h1>
      <p class="lead">Upload your Android APK or iOS IPA, generate a shareable link, and let your testers install builds directly on their devices. No complicated setup. Just fast, seamless app distribution.</p>
      <div class="actions"><a class="button primary" href="#upload">${icon('upload')} Upload Your Build</a><a class="button secondary" href="#how-it-works">See How It Works</a></div>
      <ul class="supports">
        ${['Android APK Support', 'iOS IPA Support', 'QR Code Sharing', 'No App Store Review for testing distribution'].map((text) => html`<li>${icon('check')} ${text}</li>`)}
      </ul>
    </div>
    ${preview(host)}
  </div>
</section>`;

/** Someone who is signed in uploads only if their role allows it. Anyone else can. */
const uploadSection = ({ who, ...options }) => html`
<section id="upload" class="upload-section">
  <div class="wrap narrow">
    <h2>Upload your build</h2>
    <p class="intro">Choose a file, add notes, an expiry date or a password, then get your link.</p>
    ${who?.role && !who.can('upload')
      ? html`<div class="empty card">${icon('lock')}<h3>Your role can’t upload builds</h3><p>Ask your admin if you need to. <a href="/admin">See your builds</a></p></div>`
      : uploader({ ...options, tickets: !who?.role || who.can('tickets') })}
  </div>
</section>`;

const STEPS = [
  ['upload', 'Upload Your Build', 'Upload your Android APK or iOS IPA. The app’s name, icon and version are read from the file.'],
  ['link', 'Generate Your Link', 'Add release notes, an expiry date or a password if you like, then tap Get Link for a unique link and QR code.'],
];
// Emailing is mentioned only where the site has an account to send from.
const lastStep = (canEmail) => ['phone', 'Install & Test', `${canEmail ? 'Email the link to testers or share it yourself' : 'Share the link with testers'}, so they can open it and install your build.`];

const howItWorks = (canEmail) => html`
<section id="how-it-works" class="grey">
  <div class="wrap">
    <h2>How it works</h2>
    <ol class="cards three">
      ${[...STEPS, lastStep(canEmail)].map(([name, title, text], i) => html`<li class="card"><div class="between">${icon(name)}<span class="number">${i + 1}</span></div><h3>${title}</h3><p>${text}</p></li>`)}
    </ol>
  </div>
</section>`;

const features = ({ keepDays, canEmail }) => [
  [platformMark.android, 'Android APK Distribution', 'Testers download the APK from the link and open it to install.'],
  [platformMark.ios, 'iOS IPA Distribution', 'Ad Hoc, Development and Enterprise builds install straight from Safari.'],
  [icon('link'), 'Instant Shareable Links', 'Every build gets its own link the moment it’s uploaded.'],
  [icon('qr'), 'QR Code Generation', 'Scan from a screen, a printout or an email to open the install page.'],
  [icon('layers'), 'Build Version Management', 'Each upload keeps its own version, build number and release notes.'],
  [icon('shield'), 'Secure File Sharing', `Add a password or an expiry date. Files are deleted after ${keepDays} days.`],
  canEmail
    ? [icon('mail'), 'Email Testers Directly', 'Send the link, a QR code and your message to up to 10 testers at once.']
    : [icon('userCheck'), 'Easy Tester Access', 'Testers don’t need an account. They only need the link.'],
  [icon('phone'), 'Mobile-Friendly Installation', 'The install page adapts to Android, iPhone and desktop.'],
];

const featureSection = (options) => html`
<section id="features">
  <div class="wrap">
    <h2>Everything you need to get a build tested</h2>
    <ul class="cards four">
      ${features(options).map(([mark, title, text]) => html`<li class="card">${mark}<h3>${title}</h3><p>${text}</p></li>`)}
    </ul>
  </div>
</section>`;

const REASONS = [
  ['settings', 'No complicated setup', 'There’s no SDK to add and nothing to configure in your app.'],
  ['zap', 'Fast build distribution', 'Large files are sent in parallel parts, and interrupted parts are retried.'],
  ['link', 'Simple link-based sharing', 'Paste one link into chat, email or a ticket.'],
  ['users', 'Easy access for QA teams and developers', 'Everyone installs the same build from the same page.'],
  ['phone', 'Works across Android and iOS', 'One workflow for both platforms.'],
  ['folder', 'No sign-up', 'Upload a build and share it without creating an account.'],
];

const whySection = html`
<section class="grey">
  <div class="wrap split">
    <div><h2>Why choose BeansShare</h2><p class="intro">Getting a test build onto a phone should take one message, not an afternoon.</p></div>
    <ul class="reasons">
      ${REASONS.map(([name, title, text]) => html`<li>${icon(name)}<div><h3>${title}</h3><p>${text}</p></div></li>`)}
    </ul>
  </div>
</section>`;

const pricing = ({ maxBytes, linkDays, canEmail }) => html`
<section id="pricing">
  <div class="wrap">
    <div class="plan card">
      <div><h2>Free</h2><p class="intro">One plan with every feature included.</p><a class="button primary" href="#upload">Get Started Free</a></div>
      <ul class="ticks">
        ${[`Files up to ${size(maxBytes)}`, `Links that last up to ${linkDays} days`, 'Android and iOS', 'Links and QR codes', canEmail && 'Emails to testers', 'Passwords and expiry dates', 'Release notes for testers'].filter(Boolean).map((text) => html`<li>${icon('check')} ${text}</li>`)}
      </ul>
    </div>
  </div>
</section>`;

const questions = ({ maxBytes, keepDays, linkDays, canEmail }) => [
  ['Which files can I upload?', `Android .apk files and iOS .ipa files, up to ${size(maxBytes)} each. Android App Bundles (.aab) can’t be installed directly, so export an APK instead.`],
  ['Do I need an account?', 'No. Anyone can upload a build and get a link. Save the link when you get it, because it isn’t listed anywhere.'],
  canEmail && ['Can I email the link to testers?', 'Yes. After uploading, open Email testers, add up to 10 addresses and tap Send Link. Testers get the link, a QR code and your message, and can’t see each other’s addresses.'],
  ['Do testers need an account?', 'No. They open the link or scan the QR code. If you set a password for a build, they enter that first.'],
  ['Which iOS builds can be installed?', 'Builds signed as Ad Hoc, Development or Enterprise. For Ad Hoc and Development, each device has to be registered in the provisioning profile. Builds signed for the App Store can’t be installed from a link.'],
  ['Why does Android show a warning?', 'Android asks for permission the first time a browser installs an app from outside Google Play. Allow it for your browser, then open the file again.'],
  ['How long are builds kept?', `Each build is deleted ${keepDays} days after it’s uploaded. Its link expires after 3 days unless you choose another time, up to ${linkDays} days.`],
];

const faq = (options) => html`
<section id="faq" class="grey">
  <div class="wrap split">
    <div><h2>Frequently asked questions</h2><p class="intro">More detail is in the <a href="/docs">documentation</a>.</p></div>
    <div class="faq">
      ${questions(options).filter(Boolean).map(([question, answer]) => html`<details><summary>${question}${icon('chevron')}</summary><p>${answer}</p></details>`)}
    </div>
  </div>
</section>`;

const callToAction = html`
<section class="cta">
  <div class="wrap">
    <h2>Ready to Share Your Next Build?</h2>
    <p>Make app distribution simple. Upload your first build and share it with your testers.</p>
    <a class="button" href="#upload">Get Started Free ${icon('arrow')}</a>
  </div>
</section>`;

export const homePage = ({ who, admin, base, maxBytes, keepDays, linkDays, teams, canEmail, hosted }) =>
  page('BeansShare – Your Builds. One Link. Ready to Install.', html`
${hero(new URL(base).host)}
${uploadSection({ who, admin, maxBytes, keepDays, linkDays, teams, canEmail, hosted })}
${howItWorks(canEmail)}
${featureSection({ keepDays, canEmail })}
${whySection}
${pricing({ maxBytes, linkDays, canEmail })}
${faq({ maxBytes, keepDays, linkDays, canEmail })}
${callToAction}`, { kind: 'site', who, description: DESCRIPTION });
