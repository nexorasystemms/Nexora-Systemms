# Running TMU CashLoan on Namecheap

A step-by-step guide for putting the whole system live on your Namecheap hosting and keeping it running.
Last updated: 16 October 2026.

---

## 1. What runs where

The system has three parts. Only the first two live on Namecheap.

| Part | What it does | Where it runs | Status |
| --- | --- | --- | --- |
| **The website** (borrower portal, admin dashboard, home pages) | What people see in the browser | Namecheap, as plain files in the folder for `nexorasystems.solutions` | Uploaded by FTP (section 2) |
| **The Nexora service** (a small Node.js program) | Automatic assessment, reading uploaded documents, the chat assistant, the loan emails | Namecheap, as a "Node.js App" at `api.nexorasystems.solutions` | You set this up with sections 4 to 8 |
| **Supabase** | Database, sign-in, file storage | Supabase's own servers | Already running. One security update to run (section 3) |

The website works without the Nexora service for applying, approving, agreements, signing and history. Without the service you lose: automatic assessments, document reading on the apply form, the chat assistant, and all emails.

---

## 2. What has already been uploaded

- The website build was uploaded over FTP to the folder for `nexorasystems.solutions`.
- Before uploading, the old live files `index.html`, `.htaccess`, `_redirects` and `_headers` were saved on your computer in `deploy/remote-backup-2026-10-16/` as a backup. If the site ever breaks after an upload, put the old `index.html` and `.htaccess` back with FileZilla.
- The `.htaccess` now also blocks web access to any `.git` folder. There is one at `/nexora-systems/.git` inside your public folder, which could expose your source code. Delete the `nexora-systems` folder in cPanel File Manager when you are sure you do not need it.
- **No `.env` file and no secret was uploaded, on purpose.** FTP sends only the built website files. Passwords and private keys must never sit in the public web folder, where anyone could download them. I checked the uploaded files: they contain no private keys.
  - The website only holds the two **public** Supabase values (the project address and the public "anon" key). These are built into the site by design, and they are safe to expose because Supabase's security rules protect the data.
  - Everything private is typed into cPanel by you, in section 7: the Supabase service role key, the Anthropic key and the email password. The Node zip contains only `.env.example`, which has empty placeholders.
  - Your FTP password stays in `.env.local` on your computer only.
- The site was built expecting the Nexora service at **`https://api.nexorasystems.solutions`**. If you choose a different address, put it in `.env.local` as `VITE_NEXORA_API_URL=...` and run `npm run deploy:ftp` again.

---

## 3. Do this first: the Supabase security update

This is required. The new signing code depends on it, and it closes serious access holes (see the project notes).

1. Open your project at supabase.com, then **SQL Editor**.
2. Open the file `supabase/migrations/0025_security_hardening.sql` from the project, copy everything, paste it into the editor and click **Run**.
3. It runs as one transaction: either it all applies or nothing changes. If it shows an error, copy the message and ask for help.
4. Check that no one has been promoted without you knowing:
   ```sql
   select email, role from users where role <> 'borrower';
   ```
   You should see only people you recognise.

---

## 4. Create the address for the Nexora service

1. Log in to cPanel for your Namecheap hosting.
2. Open **Domains** (or **Subdomains**) and create the subdomain `api` under `nexorasystems.solutions`. Leave the folder it suggests as it is.
3. Open **SSL/TLS Status** and click **Run AutoSSL**, so that both `nexorasystems.solutions` and `api.nexorasystems.solutions` have a padlock. The site will not be able to talk to the service without HTTPS.

---

## 5. Create the Node.js app

1. In cPanel, under **Software**, open **Setup Node.js App**. If you cannot find it, your plan does not include Node.js: ask Namecheap support, or use another host for this one part (see section 12).
2. Click **Create Application** and fill in:

   | Field | What to enter |
   | --- | --- |
   | Node.js version | The highest 22.x offered. It must be **20.12 or newer**. |
   | Application mode | **Production** |
   | Application root | `nexora-api` |
   | Application URL | `api.nexorasystems.solutions`, leaving the path after it empty |
   | Application startup file | `passenger-start.cjs` |

3. Click **Create**. Do not start it yet.

Why `passenger-start.cjs`? The hosting software starts apps in an older style than the one Nexora is written in. This small file bridges the two. It is already included.

---

## 6. Upload the Nexora files

The file to upload is on your computer: `deploy/nexora-api.zip` inside the project folder. It contains the program, its package list and an example settings file. It contains no passwords.

Use cPanel's **File Manager**. The FTP login you use for the website cannot reach this location, because that login starts inside the website folder.

1. In File Manager, open your home folder (the top level, with names like `public_html` or `nexora-api`).
2. Click **Upload** and choose `nexora-api.zip`.
3. Select the zip, click **Extract**, and extract it **into the home folder**. The zip already contains a `nexora-api` folder, so it merges with the folder created in section 5.
4. Open `nexora-api`. You should see `package.json`, `passenger-start.cjs` and a `dist` folder directly inside it. If they are one level deeper, move them up.
5. Delete `nexora-api.zip` from the server when done.

---

## 7. Install and configure

1. Back in **Setup Node.js App**, open your app and click **Run NPM Install**. This takes a minute or two. A warning about "pnpm" is harmless.
2. In the same page, under **Environment variables**, add these one at a time. Never paste secret values into chat, email or a file that is committed to Git.

   | Name | Value | Where to find it |
   | --- | --- | --- |
   | `NODE_ENV` | `production` | |
   | `SUPABASE_URL` | your project address | Supabase, Project Settings, API |
   | `SUPABASE_ANON_KEY` | the public (anon) key | Same page |
   | `SUPABASE_SERVICE_ROLE_KEY` | the **service role** key. It is secret and bypasses all security rules | Same page |
   | `AI_PROVIDER` | `anthropic` | |
   | `ANTHROPIC_API_KEY` | your Anthropic key | console.anthropic.com |
   | `NEXORA_REQUIRE_AUTH` | `true` | |
   | `CORS_ORIGINS` | `https://nexorasystems.solutions,https://www.nexorasystems.solutions` | Your site addresses |
   | `APP_URL` | `https://nexorasystems.solutions` | Used for links inside emails |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | See section 9 | |

   Do not add `PORT`. The hosting software chooses it.
3. Click **Save**, then **Restart** (scroll to the top of the page). Restart again after every change to these settings.

---

## 8. Check that it works

1. Open `https://api.nexorasystems.solutions/health` in a browser. You should see something like `{"status":"ok","service":"nexora-loan-intelligence", ...}`.
2. In Supabase, open **Authentication**, then **URL Configuration**. Set **Site URL** to `https://nexorasystems.solutions` and add `https://nexorasystems.solutions/**` to the redirect list. Without this, sign-up links can point at the wrong place.
3. Do a full test on the live site, using your own test borrower account:
   - Register and apply for a loan. The assessment should appear on the admin page within a minute (the admin page has a **Run assessment** button if it does not).
   - Upload a payslip on the apply form: the form should fill in from it.
   - Approve, generate the agreement, sign as the lender, send it, sign as the borrower, then send funds.
   - Check the **Loan history** page and the **Print / Download PDF** button.

---

## 9. Email

The service sends emails for: application received, approved or declined, agreement ready, agreement signed, and funds sent. Until SMTP is set up, emails are only written to the service's log, not sent.

Choose one:

- **A mailbox on your own domain (recommended).** In cPanel open **Email Accounts**, create something like `loans@nexorasystems.solutions`, then click **Connect Devices** to see the exact server name and ports. Usually: `SMTP_HOST` is `mail.nexorasystems.solutions`, `SMTP_PORT` is `465`, `SMTP_USER` is the full address and `SMTP_PASS` its password. Set `MAIL_FROM` to `TMU CashLoan CC <loans@nexorasystems.solutions>`.
- **Gmail.** Turn on 2-Step Verification, create an App Password, then `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER` is your Gmail address and `SMTP_PASS` is the App Password.

**If emails do not arrive:** I could not confirm Namecheap's rules for outgoing mail connections from a shared-hosting app, and some hosts block those ports. Ask Namecheap support whether the app may connect outward on port 465 or 587. If they say no, use an email delivery service with a free tier (Brevo, Mailgun or Amazon SES) and ask for the small code change to use its API.

Sign-up verification codes are separate. They are sent by Supabase, and are set under Supabase, **Authentication**, **SMTP Settings**.

---

## 10. Updating later

**The website** (after any change to the app). From the project folder on your computer:
```
npm run deploy:ftp
```
This type-checks, builds, and uploads. It does not delete anything on the server and it overwrites files with the same names. Old build files left in `assets/` are harmless.

**The Nexora service** (after any change inside the `Nexora` folder):
```
cd Nexora
pnpm build
```
Then rebuild the zip, upload and extract it over the old files as in section 6, click **Run NPM Install** only if `package.json` changed, and click **Restart**.

---

## 11. If something goes wrong

| What you see | Likely cause and fix |
| --- | --- |
| Blank white page on the site | The wrong files were uploaded (source instead of the built `dist` content). Run `npm run deploy:ftp`. |
| A page works, but refreshing it gives "404 Not Found" | `.htaccess` is missing from the website folder. Re-run `npm run deploy:ftp`. |
| `https://api.nexorasystems.solutions/health` says "Application error" or 503 | Open the app in **Setup Node.js App** and check: startup file is exactly `passenger-start.cjs`; Node version is 20.12 or newer; **Run NPM Install** finished; the environment variables are saved; then **Restart**. Look for a log file called `stderr.log` in the `nexora-api` folder, or in the `logs` folder in your home folder, for the exact error. |
| "Nexora is not connected to Supabase yet" | `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` is missing or wrong. |
| Browser shows a "CORS" error when the site calls the service | `CORS_ORIGINS` does not contain the exact address of your site (including `https://`, no trailing slash). Fix, save, restart. |
| The site cannot reach the service at all | The site was built with a different `VITE_NEXORA_API_URL`. Fix `.env.local` and run `npm run deploy:ftp`. |
| Assessments or emails stopped after a while | Shared hosting limits memory and CPU, and idle apps sleep. Restart the app; if it keeps happening, contact Namecheap or move the service to a small separate Node host. |
| Signing fails with "function accept_agreement does not exist" | The Supabase security update (section 3) has not been run. |
| Emails are not arriving | See section 9. Check spam folders and the service log. |
| After an upload, the whole site shows a 500 error | The `.htaccess` may be at fault. Restore the old one from your backup and tell me. |

---

## 12. Limits you should know about

- **Shared hosting is for small loads.** Namecheap limits CPU, memory and processes for each account. For a pilot with a few dozen people this should be fine. For real volume, run the Nexora service on a small dedicated Node host (Render, Railway or Fly.io all work) and keep the website on Namecheap. Only `VITE_NEXORA_API_URL` and `CORS_ORIGINS` change.
- **The first request after a quiet spell may be slow**, because the app wakes up.
- **Duplicate-email protection resets when the app restarts.**
- **Namecheap's Node.js version list and exact limits** are on their site and change; check them when you create the app.
- **The site must stay on HTTPS.** Browsers refuse to let an HTTPS page talk to an HTTP service.

---

## 13. Security checklist before real customers

- [ ] Supabase security update run (section 3), and the admin-list query checked.
- [ ] The `nexora-systems` folder (with its `.git`) deleted from the public folder.
- [ ] The `send-email` function in Supabase turned off or locked down. As written it sends any message to any address for anyone who finds its address.
- [ ] No passwords in Git. `.env.local` and `Nexora/.env` stay on your computer only. If a key was ever pasted somewhere public, create a new one in Supabase or Anthropic.
- [ ] The Supabase service role key is stored only in the Node app's environment variables, never in the website.
- [ ] AutoSSL shows a padlock on both addresses.
- [ ] Test borrower and admin accounts removed or locked before launch.

---

## Sources

- Namecheap, [How to work with Node.js App](https://www.namecheap.com/support/knowledgebase/article.aspx/10047/2182/how-to-work-with-nodejs-app/?view=cat)
- Namecheap, [A Handy Guide to Resource Limits (LVE)](https://www.namecheap.com/support/knowledgebase/article.aspx/1127/103/a-handy-guide-to-resource-limits-or-what-is-lve)
- DEV Community, [How to deploy and run a NestJS app on Namecheap shared hosting](https://dev.to/adesoji/how-to-deploy-and-run-a-nestjs-app-on-namecheap-shared-hosting-5c45) (third-party; same cPanel and Passenger method)
- DEV Community, [How to host Node.js apps on Namecheap](https://dev.to/masteringbackend/how-to-host-nodejs-apps-on-namecheap-3410) (third-party)
