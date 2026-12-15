# Self-Hosted Lucky Draw

A reusable, self-hosted lucky draw template. Each event organiser deploys an independent copy connected to their own Google Spreadsheet, Apps Script, Cloudflare Worker and Firebase Hosting project.

## What is included

- Public registration page (`public/index.html`)
- Organiser draw page (`public/winners.html`)
- Google Apps Script backend (`apps-script/Code.gs`)
- Cloudflare Worker API proxy (`worker/src/index.js`)
- Firebase Hosting configuration
- Environment-variable template (`.env.example`)
- Setup checklist

## Architecture

```text
Participant browser
      |
      | public registration / organiser draw
      v
Firebase Hosting (static HTML + public config.js)
      |
      | POST action + payload
      v
Cloudflare Worker
      |
      | APPS_SCRIPT_URL (encrypted Worker secret)
      v
Google Apps Script Web App
      |
      | Spreadsheet ID + PIN hash in Script Properties
      v
Your Google Spreadsheet
  - Registrations
  - Draw Results
```

## Requirements

- Google account
- Google Spreadsheet
- Google Apps Script
- Cloudflare account with Workers
- Firebase project with Hosting enabled
- Node.js, npm, Git

---

# Setup installation

## 1. Create a Google Spreadsheet

Create a new spreadsheet. Copy its ID from the URL:

`https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit`

The setup function creates these tabs and headings:

**Registrations**

| Timestamp | Full Name | Course Name | Coupon Code |
|---|---|---|---|

**Draw Results**

| Draw Number | Coupon Code | Status | Drawn At | Updated At | Winner Number |
|---|---|---|---|---|---|

Do not rename the tabs or change the column order. The backend checks the expected headings and stops with an error rather than deleting or rewriting unexpected columns.

## 2. Configure Google Apps Script

1. Visit https://script.google.com and create a project.
2. Replace `Code.gs` with this repository's `apps-script/Code.gs`.
3. Save.
4. Add this temporary helper at the bottom of `Code.gs`:

```javascript
function runInitialSetup() {
  initializeLuckyDraw(
    "YOUR_GOOGLE_SPREADSHEET_ID",
    "YOUR_PRIVATE_ORGANISER_PIN",
    300,
    20
  );
}
```

5. Replace the sample values. Choose a unique PIN at least 8 characters long.
6. Select `runInitialSetup` and click **Run**.
7. Approve the requested Google Sheets permissions.
8. Confirm the two tabs and headings were created.
9. Remove the temporary helper and save.

The spreadsheet ID, PIN salt, PIN hash, coupon limit and winner target are saved in Apps Script Properties. The PIN itself is not saved; only its salted SHA-256 hash is stored.

### Deploy the Apps Script Web App

1. Click **Deploy → New deployment**.
2. Select **Web app**.
3. Execute as **Me**.
4. Set access to **Anyone** (or the broadest available access suitable for public registration).
5. Deploy and copy the `/exec` URL.

The registration endpoint must be publicly reachable so participants do not need Google sign-in. Draw actions are PIN-checked in Apps Script.

Whenever backend code changes, create a new Apps Script version and update the deployment. Saving the editor is not enough to update the deployed version.

## 3. Configure the Cloudflare Worker

1. Open `worker/wrangler.toml`.
2. Set `ALLOWED_ORIGIN` to your final Firebase origin, e.g. `https://your-project.web.app`.
3. In a terminal:

```bash
cd worker
npx wrangler login
npx wrangler secret put APPS_SCRIPT_URL
```

Paste your Apps Script `/exec` URL when prompted. This is an encrypted Worker secret; do not add it to source code or GitHub.

4. Deploy:

```bash
npx wrangler deploy
```

5. Copy the Worker URL displayed by Wrangler.

## 4. Configure the frontend

Open `public/config.js` and configure the API URL using your deployed Cloudflare Worker URL.

Make sure the URL points to your own Worker deployment.

Do not put your Apps Script URL, organiser PIN, spreadsheet ID, or other secrets in this file. It is publicly accessible through Firebase Hosting.

## 5. Deploy Firebase Hosting

1. Create a Firebase project at [Firebase Console](https://console.firebase.google.com/).
2. Enable Firebase Hosting.
3. From the repository root, run:

```bash
npm install
npx firebase login
npx firebase use --add
```

4. Select your Firebase project when prompted.
5. Deploy Firebase Hosting:

```bash
npm run deploy:hosting
```

This deploys the contents of the `public` folder using the Firebase configuration in `firebase.json`.

### Deploy the Cloudflare Worker

If you make changes to the Worker, deploy it from the repository root using:

```bash
npm run deploy:worker
```

The public URLs will be:

- Registration: `https://YOUR-PROJECT.web.app/`
- Organiser draw: `https://YOUR-PROJECT.web.app/winners.html`

Ensure the Worker `ALLOWED_ORIGIN` exactly matches your Firebase Hosting origin. If you change it, redeploy the Worker.