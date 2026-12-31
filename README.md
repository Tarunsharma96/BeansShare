# BeansShare

Upload an Android APK or iOS IPA, get a link and QR code, and let testers install it from their phone. Run it on your own computer, or online with Vercel and Cloudflare R2.

For everyone:

- Uploading without an account, up to 20 builds or 2 GB a day per visitor
- Reads the app's name, icon, version and minimum OS from the file
- A link and QR code for each build, with an optional password, expiry date and release notes
- Emails the link, a QR code and a message to testers
- Install page that adapts to Android, iPhone and desktop, where testers can leave feedback
- Light and dark themes, following the device unless a visitor switches
- Files up to 200 MB with links that last up to 5 days (`VISITOR_MAX_UPLOAD_MB` and `VISITOR_LINK_DAYS`), or 500 MB and 14 days for the admin (`MAX_UPLOAD_MB` and `KEEP_DAYS`)
- Builds are deleted automatically 14 days after upload

For the admin:

- A list of all builds, with search, sorting, filters by platform and label, and download counts
- Labels for bugs, features, improvements, client builds, and your own
- Links to each build's Basecamp tickets, which testers see as buttons
- Version history for each app, with a permanent link and QR code that always open the newest version
- Downloads of each build by device model, system version and approximate place, with a globe (places only on Vercel)
- A bell that shows builds uploaded without logging in, until an admin opens them
- Teams that new links are emailed to
- Accounts with an email address and password, or company sign-in with Google, with the roles Admin, Manager, Developer, Tester and Member (for everyone else in the company). Admins choose what each role can see and do, and can preview the site as any of them
- A list of the builds shared with them for testers and other people who sign in
- Deleting one or several builds, and a bar showing how much storage is used

## Run it

Needs Node 22.13 or newer.

```bash
npm install
```

```bash
npm start
```

Open http://localhost:3000. The public homepage is at `/`, and anyone who can open it can upload. All builds are listed at `/admin`, which asks for the admin password. People with their own account sign in at `/login`. The first start creates an admin password and saves it as `ADMIN_PASSWORD` in `.env`. Change it there and restart; that also ends every sign-in made with the old one.

To give someone an account, log in as the admin, open **People** and add them. They get a link to choose a password, by email if `SMTP_USER` and `SMTP_PASSWORD` are set, or from you. **Forgot password?** on the sign-in page needs email too. Set `PUBLIC_URL` if people reach the site at anything but its Wi-Fi address, since emailed links start with it.

People can sign in with their company Google accounts as well: **People** lists the steps and the exact address to give Google. Add that address once for http://localhost:3000 and once for the live site. Someone who comes in that way without having been added starts as a Member. What each role can do is chosen under **Roles & Permissions** (the defaults are in `lib/roles.js`).

On your own computer, share links use its Wi-Fi address, so phones on the same network can open them. Settings are described in `.env.example`.

The homepage sections are in `lib/home.js`, the text pages (about, documentation, contact, privacy, terms) in `lib/info.js`, and the colours at the top of `public/style.css`.

## Put it online (Vercel + Cloudflare R2)

Vercel runs the site. R2 keeps the builds, and browsers upload to it directly. Both have free plans. Cloudflare asks for a card or PayPal, and Vercel's free plan is for non-commercial use only.

**1. Create the R2 bucket**

1. Sign up at https://dash.cloudflare.com, open **R2 Object Storage** and turn it on.
2. Create a bucket named `beansshare`. Keep it private.
3. In the bucket, open **Settings > CORS Policy** and paste this:

   ```json
   [
     {
       "AllowedOrigins": ["http://localhost:3000"],
       "AllowedMethods": ["PUT"],
       "AllowedHeaders": ["content-type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

4. Back in the R2 overview, open **Manage API tokens** and create one with **Object Read & Write** for this bucket only. Keep the page open for the next step.

**2. Check the keys on your computer**

Add these to `.env`:

```
R2_ACCOUNT_ID=      (the account ID, or the full S3 endpoint address)
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=beansshare
```

```bash
npm run check-r2
```

**3. Deploy**

1. Sign up at https://vercel.com, then run this in the project folder and follow the questions:

   ```bash
   npx vercel
   ```

2. In the project on vercel.com, open **Settings > Environment Variables** and add, for Production, the four `R2_` settings and:
   - `ADMIN_PASSWORD`: at least 16 characters, not used anywhere else
   - `CRON_SECRET`: any long random text. It protects the daily cleanup.
3. Publish it:

   ```bash
   npx vercel --prod
   ```

4. Add the site's address, such as `https://beansshare.vercel.app`, to `AllowedOrigins` in the CORS policy. No slash at the end.

With your own domain, also set `PUBLIC_URL` to it and add it to `AllowedOrigins`.

Uploads stop at 9 GB in total (`MAX_STORAGE_GB`) to stay inside R2's free 10 GB. Changing `R2_SECRET_ACCESS_KEY` signs everyone out.

## The latest version of an app

Builds with the same platform and bundle ID (or package name) are grouped as one app. In the list at `/admin`, choose **versions** under an app's name to see all of them, and the link that always opens the newest. With only one build, open it and choose **version history**.

- The newest is the one uploaded last, whatever its version number. Expired builds are skipped.
- Only builds the admin uploads count. Anyone can upload a file with the same bundle ID, so visitors' builds are shown in the history but never opened by the link.
- The link stays the same when every build has expired or been deleted, and works again after the next upload.
- A build's password still applies.

## Emailing links

Visitors can also email the link of a build they just uploaded, once an email account is set up. The emails come from that account, so there are limits: 10 people at a time, 30 a day for each visitor and 100 a day for all visitors together. Their message can't include web addresses.

At `/admin/teams`, the admin creates teams of email addresses, typed in or imported from a .csv file, then chooses which teams get each new link. BeansShare sends from an email account you choose. With Gmail or Google Workspace, turn on 2-Step Verification, create an app password at https://myaccount.google.com/apppasswords, and set `SMTP_USER` (the full address) and `SMTP_PASSWORD` in `.env` or in Vercel. Other providers also need `SMTP_HOST`, `SMTP_PORT` (465 or 587) and `MAIL_FROM`.

## Installing on iPhone

Apple allows installs from a link only when:

1. The site uses HTTPS with a trusted certificate.
2. The IPA is signed as Ad Hoc, Development or Enterprise. App Store builds won't install.
3. For Ad Hoc and Development, the iPhone's UDID is in the provisioning profile.

BeansShare reads the profile and warns you when a build won't install.

## Tests

```bash
npm test
```

The tests use local storage. To run them against S3-compatible storage, set the four `R2_` settings to an empty test bucket.
