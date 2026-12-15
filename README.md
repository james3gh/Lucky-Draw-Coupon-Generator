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
       | Public registration / organiser draw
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

You will need:

- Google account
- Cloudflare account
- Firebase account
- Node.js and npm
- Git (if cloning the repository)

You do not need to purchase a domain. Firebase Hosting and the Cloudflare Workers free plan can be used for a basic deployment, subject to their current usage limits.

---

# Setup Installation

Follow these steps in order. Complete each step before moving to the next.

## 1. Create and Register a Firebase Project

First, create your Firebase project and register your website as a Web App.

### A. Create a Firebase project

1. Visit [Firebase Console](https://console.firebase.google.com/).
2. Sign in using your Google account.
3. Click **Create a project**.
4. Enter a project name, for example `my-lucky-draw`.
5. Complete the project creation process.
6. Open your newly created project.

### B. Register your Web App

1. From the Project Overview page, click **Add app**.
2. Select the **Web (`</>`)** icon.
3. Enter the following app nickname:

   `Lucky Draw Web`

4. Select **Also set up Firebase Hosting for this app**.
5. Click **Register app**.

### C. Skip Firebase SDK installation

Firebase will display instructions to add the Firebase SDK to your application.

You do not need to install or configure the Firebase JavaScript SDK for this project because the application uses static HTML pages and communicates with the Cloudflare Worker API.

Skip the SDK installation instructions and continue to the Firebase Console.

### D. Note your Firebase project details

Open **Project Settings → General** and note your **Project ID**.

Your default Firebase Hosting URL will normally be:

```text
https://YOUR-PROJECT-ID.web.app
```

For example:

```text
https://my-lucky-draw.web.app
```

Keep this URL handy. You will need it when configuring the Cloudflare Worker.

**Important:** You will deploy the actual website later using Firebase CLI from your local repository. You do not need to manually upload website files through the Firebase Console.

## 2. Set Up Your Local Repository

### A. Install Node.js

If Node.js is not already installed:

1. Visit [https://nodejs.org/](https://nodejs.org/).
2. Download and install the recommended LTS version.
3. Open Terminal and verify the installation:

```bash
node -v
npm -v
```

Both commands should display version numbers.

### B. Get the repository

Clone your GitHub repository or download and extract the project ZIP.

Open Terminal and navigate to the main project folder (the folder containing `package.json`).

Install the project dependencies:

```bash
npm install
```

This installs Firebase CLI and Wrangler, which are required for deployment.

## 3. Connect Your Repository to Firebase

Make sure Terminal is currently open in the main project folder.

Run:

```bash
npx firebase login
```

A browser window will open. Sign in using the Google account associated with your Firebase project and grant permission.

Next, connect your local repository to the Firebase project:

```bash
npx firebase use --add
```

1. Select the Firebase project you created in Step 1.
2. When prompted for a project alias, enter `default`.

Your local repository is now connected to your Firebase project.

**Important:** This repository already contains `firebase.json` with the Hosting configuration. Do not run `firebase init hosting`.

## 4. Create a Google Spreadsheet

1. Visit [Google Sheets](https://sheets.google.com/).
2. Create a new spreadsheet.
3. Give it a suitable name, for example `Lucky Draw Registrations`.

Copy the Spreadsheet ID from its URL:

```text
https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit
```

The setup function will create two tabs with the following headings.

### Registrations

| Timestamp | Full Name | Course Name | Coupon Code |
|---|---|---|---|

### Draw Results

| Draw Number | Coupon Code | Status | Drawn At | Updated At | Winner Number |
|---|---|---|---|---|---|

Do not rename the tabs or change the column order. The backend checks the expected headings and stops with an error rather than deleting or rewriting unexpected columns.

## 5. Configure Google Apps Script

### A. Create the Apps Script project

1. Visit [https://script.google.com](https://script.google.com).
2. Click **New project**.
3. Rename the project if desired.
4. Open the default `Code.gs` file.
5. Replace its contents with this repository's `apps-script/Code.gs`.
6. Save the project.

### B. Initialise the lucky draw

Add this temporary helper function at the bottom of `Code.gs`:

```javascript
function runInitialSetup() {
  initializeLuckyDraw(
    "YOUR_GOOGLE_SPREADSHEET_ID",
    "YOUR_PRIVATE_ORGANISER_PIN",
    300,
    5
  );
}
```

Replace the sample values:

- `YOUR_GOOGLE_SPREADSHEET_ID`: Your Google Spreadsheet ID from Step 4.
- `YOUR_PRIVATE_ORGANISER_PIN`: Choose a unique private PIN of at least 8 characters.
- `300`: Maximum number of coupons.
- `5`: Required number of winners.

Next:

1. Save the project.
2. Select `runInitialSetup` from the function dropdown.
3. Click **Run**.
4. Approve the requested Google Sheets permissions.
5. Confirm that the `Registrations` and `Draw Results` tabs were created with the expected headings.
6. Remove the temporary helper function and save the project.

The spreadsheet ID, PIN salt, PIN hash, coupon limit and winner target are saved in Apps Script Script Properties. The PIN itself is not saved; only its salted SHA-256 hash is stored.

### C. Deploy the Apps Script Web App

1. Click **Deploy → New deployment**.
2. Select **Web app**.
3. Set **Execute as** to `Me`.
4. Set access to **Anyone** (or the broadest available access suitable for public registration).
5. Click **Deploy**.
6. Copy the Web App URL ending in `/exec`.

Keep this URL handy. You will need it when configuring Cloudflare.

The registration endpoint must be publicly reachable so participants do not need Google sign-in. Organiser draw actions are PIN-checked in Apps Script.

**Important:** Whenever backend code changes, create a new Apps Script version and update the deployment. Saving the editor is not enough to update the deployed version.

## 6. Set Up and Deploy the Cloudflare Worker

The Cloudflare Worker acts as a secure middle layer between your website and Google Apps Script.

You must deploy your own Worker using your Cloudflare account.

### A. Create a Cloudflare account

1. Visit [https://dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up).
2. Create a free account or sign in to your existing account.
3. Verify your email address if requested.

You do not need to create a Worker manually in the Cloudflare dashboard. Wrangler will create and deploy it from this repository.

### B. Configure the Worker

Open:

```text
worker/wrangler.toml
```

Find the `ALLOWED_ORIGIN` setting and replace the sample URL with your Firebase Hosting origin from Step 1.

For example:

```toml
ALLOWED_ORIGIN = "https://my-lucky-draw.web.app"
```

**Important:**
- Use your actual Firebase Hosting URL.
- Do not include a page path.
- Do not add a trailing slash.

### C. Connect Wrangler to Cloudflare

Open Terminal in your repository's main folder and run:

```bash
npx wrangler login
```

A browser window will open. Sign in to Cloudflare and authorize Wrangler.

Once authorization is complete, return to Terminal.

### D. Add your Apps Script URL as a secret

Navigate to the Worker folder:

```bash
cd worker
```

Run:

```bash
npx wrangler secret put APPS_SCRIPT_URL
```

When prompted, paste the Google Apps Script Web App `/exec` URL you copied in Step 5.

Press Enter to save it.

This URL is stored as an encrypted Cloudflare Worker secret. Do not add it to source code or GitHub.

### E. Deploy the Worker

Run:

```bash
npx wrangler deploy
```

Wrangler will upload your Worker code and deploy it to your Cloudflare account.

After successful deployment, Wrangler will display your Worker URL. It will look similar to:

```text
https://your-worker-name.your-subdomain.workers.dev
```

Copy this URL. You will need it in the next step.

Return to the main project folder:

```bash
cd ..
```

## 7. Configure the Frontend

Open:

```text
public/config.js
```

Configure the API URL using your deployed Cloudflare Worker URL.

For example:

```javascript
window.LUCKY_DRAW_CONFIG = {
  apiUrl: "https://your-worker-name.your-subdomain.workers.dev"
};
```

Replace the sample URL with your actual Worker URL.

Save the file.

**Security reminder:** Do not put your Apps Script URL, organiser PIN, spreadsheet ID or other secrets in this file. It is publicly accessible through Firebase Hosting.

## 8. Deploy Firebase Hosting

Make sure Terminal is in the main project folder.

Run:

```bash
npm run deploy:hosting
```

This deploys the contents of the `public` folder using the Firebase configuration in `firebase.json`.

After successful deployment, Firebase will display your website URL.

Your public pages will be available at:

**Participant registration:**

```text
https://YOUR-PROJECT-ID.web.app/
```

**Organiser draw page:**

```text
https://YOUR-PROJECT-ID.web.app/winners.html
```

---

# Testing Your Lucky Draw

Before sharing the registration link with participants, test the complete system.

- [ ] Open the registration page.
- [ ] Register a test participant.
- [ ] Confirm the participant appears in the Google Spreadsheet.
- [ ] Confirm the coupon is generated correctly.
- [ ] Open the organiser draw page.
- [ ] Enter the organiser PIN.
- [ ] Confirm the draw status loads correctly.
- [ ] Draw a test winner.
- [ ] Mark the winner as Present or Absent.
- [ ] Confirm the result is updated in the spreadsheet.

Once everything works correctly, your lucky draw system is ready to use.

---

# Future Updates and Deployment

You can deploy individual parts of the project whenever you make changes.

### Update the website

From the main project folder:

```bash
npm run deploy:hosting
```

### Update the Cloudflare Worker

From the main project folder:

```bash
npm run deploy:worker
```

### Update Google Apps Script

1. Open your Apps Script project.
2. Make the required changes.
3. Save the project.
4. Create a new deployment version or update the existing Web App deployment.

Remember that changes to Apps Script are not automatically reflected in the deployed Web App.

---

# Important Security Notes

- Never commit `.env.local` or other files containing secrets.
- Never publish your Apps Script `/exec` URL in frontend files or GitHub.
- Keep your organiser PIN private.
- Do not share access to your Google Spreadsheet unnecessarily.
- Keep the Apps Script PIN verification in place for all organiser actions.
- Firebase Hosting and Cloudflare Worker URLs are public; do not treat them as secrets.