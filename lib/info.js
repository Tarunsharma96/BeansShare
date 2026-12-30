import { html, size } from './html.js';
import { page } from './layout.js';
import { MAX_PASSWORD } from './link-fields.js';

/** The text pages linked from the footer. Each returns [title, intro, sections]. */
const PAGES = {
  about: () => ['About Us', 'BeansShare gets Android and iOS test builds onto phones with one link.', [
    ['What it does', html`<p>Developers upload an APK or IPA. BeansShare reads the app’s details, creates a link and QR code, and gives testers a page they can install from.</p>`],
    ['Who it’s for', html`<p>Developers, QA teams and anyone who needs to try an app before it reaches a store.</p>`],
  ]],

  docs: ({ maxBytes, keepDays, linkDays }) => ['Documentation', 'How to upload a build, share it and install it.', [
    ['Upload a build', html`<ol><li>Choose an .apk or .ipa file of up to ${size(maxBytes)}.</li><li>Add release notes or a password if you like, and choose when the link expires. It’s 3 days unless you change it.</li><li>Tap <strong>Get Link</strong> and wait for the upload to finish.</li><li>Copy the link, or show the QR code.</li></ol>`],
    ['Install on Android', html`<ol><li>Open the link on the phone and tap <strong>Download APK</strong>.</li><li>Open the file when it finishes.</li><li>If Android asks, allow your browser to install apps, then open the file again.</li></ol>`],
    ['Install on iPhone and iPad', html`<ol><li>Open the link in Safari and tap <strong>Install</strong>.</li><li>Confirm, then look for the app on the Home Screen.</li></ol><p>Export the IPA as Ad Hoc, Development or Enterprise. For Ad Hoc and Development, register each device in the provisioning profile before you export. iOS only installs over HTTPS.</p><p>Development builds on iOS 16 and later also need Developer Mode, in <strong>Settings &gt; Privacy &amp; Security</strong>.</p>`],
    ['Protect a link', html`<p>Before you tap <strong>Get Link</strong>, you can set a password of up to ${MAX_PASSWORD} characters and choose whether the link expires after 1 to ${linkDays} days. New links expire after 3 days unless you change it. They can’t be changed afterwards, so upload the build again if you need different ones.</p>`],
    ['How long builds are kept', html`<p>Builds are deleted ${keepDays} days after upload, even if their link expired earlier.</p>`],
  ]],

  contact: ({ contactEmail }) => ['Contact', 'Questions about a build or about BeansShare.', [
    ['A build won’t install', html`<p>Ask the person who sent you the link. They can check how the build was signed and send a new one. The <a href="/docs">documentation</a> covers the usual causes.</p>`],
    contactEmail && ['Email us', html`<p><a href="mailto:${contactEmail}">${contactEmail}</a></p>`],
  ]],

  privacy: ({ keepDays, r2 }) => ['Privacy Policy', 'What BeansShare stores and for how long.', [
    ['Builds', html`<p>We store each uploaded file, the details read from it (such as app name, icon and version), its release notes and settings, and how many times its page was opened and the file downloaded. ${r2 ? 'Files are stored with Cloudflare R2.' : 'Files are stored on the server that runs this site.'} Everything is deleted ${keepDays} days after upload, or as soon as the build is deleted.</p><p>Build passwords are stored only in hashed form.</p>`],
    ['Downloads', html`<p>When you download a build, we store the time, your device’s model and system version, and the approximate place your internet connection is in (city, state and country). We don’t store your IP address with it, and we don’t ask for your exact location. If you’re signed in, we also store your email address with it. Only the people who manage this site can see this. It’s deleted together with the build.</p>`],
    ['Feedback', html`<p>If you rate a build, we store your rating, your comments and your email address if you give one. Only the people who manage this site can see them. They’re deleted together with the build.</p>`],
    ['Emails', html`<p>The people who manage this site can save the email addresses of teams that new links are sent to. They’re kept until they’re removed, and used only for that and to show each person the builds shared with them.</p><p>If you email a link to testers, their addresses and your message are used only to send that email. We don’t store them. For addresses of our own company, we keep a code made from the address with the build, so that person can find it when they sign in. We do the same for people who have an account here.</p>`],
    ['Signing in', html`<p>If you have an account, we store your name, your email address, your role, and when you first and last signed in. Your password is stored only in hashed form, so nobody can read it.</p><p>If you sign in with your company Google account, we store your name, your email address, and when you first and last signed in, so an admin can choose what you can do. We don’t get your Google password or access to anything else in your account.</p>`],
    ['Cookies', html`<p>One cookie keeps this site’s admin signed in for up to 30 days, and one keeps you signed in to your own account for up to 7. Another remembers for 24 hours that you entered a build’s password. If you switch between light and dark, your browser remembers it on your device and doesn’t send it to us. There are no advertising or analytics cookies.</p>`],
    ['Visitors', html`<p>To limit password guessing, the IP address behind a wrong password, or a request for a new one, is held in memory for a short time. To limit how much one person can upload, each build is stored with a code made from the uploader’s IP address, not the address itself. The admin is also told which kind of device a build was uploaded from and roughly where, and this is deleted together with the build. Our hosting providers may also keep their own access logs.</p>`],
  ]],

  terms: ({ keepDays }) => ['Terms & Conditions', 'The rules for using BeansShare.', [
    ['What you can upload', html`<p>Upload only builds that you have the right to share. Don’t upload malware, or anything illegal or that infringes someone else’s rights. We may remove builds that break these rules.</p>`],
    ['Links', html`<p>Anyone who has a link can open it unless you set a password. You’re responsible for who you share it with.</p>`],
    ['Availability', html`<p>Builds are deleted ${keepDays} days after upload, so keep your own copy. The service is provided as it is, without a guarantee that it will always be available.</p>`],
  ]],
};

export const INFO_PAGES = Object.keys(PAGES);

export function infoPage(name, { who, ...options }) {
  const [title, intro, sections] = PAGES[name](options);
  return page(`${title} – BeansShare`, html`
<article class="wrap prose">
  <h1>${title}</h1>
  <p class="lead">${intro}</p>
  ${sections.filter(Boolean).map(([heading, body]) => html`<h2>${heading}</h2>${body}`)}
</article>`, { kind: 'site', who, description: intro });
}
