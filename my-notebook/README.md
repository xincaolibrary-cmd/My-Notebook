# My Notebook: setup guide

My Notebook is your own note app for **Windows, Android and iPad**. Notes are saved on each device, so it works offline. They sync through **your own Google Drive**. Pictures are kept in Google Drive and videos on YouTube.

Setting it up takes about 30 minutes, once. It's free. You need:

- a free **GitHub** account (this puts the app on the internet so all your devices can open it)
- your **Google** account

---

## Part 1: Put the app online (GitHub Pages)

1. **Unzip** `my-notebook.zip` on your PC. You'll get a folder called `my-notebook`.
2. Go to **github.com** and sign up or sign in.
3. Click **+** (top right) → **New repository**.
   - Repository name: `my-notebook`
   - Choose **Public**. GitHub Pages is free for public repositories. Only the app's code goes here. **Your notes are never stored on GitHub.**
   - Click **Create repository**.
4. On the new repository page, click the link **uploading an existing file**.
   Open the `my-notebook` folder on your PC, select **everything inside it** (Ctrl+A), and drag it into the browser window.
   Drag the *contents*, not the folder itself, so that `index.html` is at the top level.
   Wait until all files are listed, then click **Commit changes**.
5. In the repository, click **Settings** → **Pages** (left menu).
   Under **Build and deployment**, set **Source** to **Deploy from a branch**, set **Branch** to **main** and **/ (root)**, then click **Save**.
6. Wait 1–2 minutes and refresh the page. It will say **"Your site is live at https://YOUR-NAME.github.io/my-notebook/"**.
   **Write this address down.** You can open it now: the app already works, but it saves notes on that device only.

---

## Part 2: Let the app use Google Drive (Google Cloud, free)

This creates a "Client ID", which is your app's permission to ask for access to your Google Drive.

1. Go to **console.cloud.google.com** and sign in with your **main** Google account (the Drive where your notes should go). Accept the terms if asked.
2. **Create a project:** click the project picker at the top → **New project** → name it `My Notebook` → **Create**. Make sure it is selected at the top.
3. **Turn on Google Drive:** in the search bar, type **Google Drive API**, open it, and click **Enable**.
4. **Set up the sign-in screen:** in the search bar, type **Google Auth Platform** and open it → **Get started**.
   - App name: `My Notebook`. User support email: your email.
   - Audience: **External**.
   - Contact email: your email. Agree to the policy, then click **Create**.
5. **Allow your Google accounts:** Google Auth Platform → **Audience** → **Test users** → **Add users**. Enter **every Google account you'll use with the notebook** (also any extra account you add later), then click **Save**.
6. **Create the Client ID:** Google Auth Platform → **Clients** → **Create client**.
   - Application type: **Web application**. Name: `My Notebook web`.
   - **Authorized JavaScript origins** → **Add URI**: `https://YOUR-NAME.github.io`
     (no slash at the end, and no `/my-notebook`)
   - **Authorized redirect URIs** → **Add URI**: `https://YOUR-NAME.github.io/my-notebook/`
     (with the slash at the end; the iPad home-screen app uses this)
   - Click **Create**. **Copy the Client ID**. It ends with `.apps.googleusercontent.com`. You don't need the "client secret".
   - Google says changes here can take from 5 minutes to a few hours to start working.
7. **Put the Client ID into the app:** on GitHub, open your repository → click **config.js** → click the **pencil** (Edit). Paste the Client ID between the quotes, like this:
   ```
   googleClientId: '1234567890-abcdefg.apps.googleusercontent.com'
   ```
   Click **Commit changes**. Wait a minute for GitHub Pages to update.
8. **Optional: weekly approval.** While the app is in "Testing", Google asks you to approve it again every 7 days. Google lists the one permission this app uses (only the Drive files the app itself creates) as *non-sensitive*. You can try **Audience → Publish app**. If Google asks you to go through verification, just stay in Testing. Everything still works, and you'll approve it again about once a week.

---

## Part 3: Install and connect on each device

Use the address from Part 1 (`https://YOUR-NAME.github.io/my-notebook/`).

**Windows PC (Edge or Chrome)**
1. Open the address. Click **Connect** in the blue box → choose your Google account.
2. If Google shows **"Google hasn't verified this app"**, click **Continue**. It's your own app. Then allow access.
3. To install it as an app: click the **install icon** at the right of the address bar (Edge: "App available"). In Edge you can also use **⋯ → Apps → Install this site as an app**.

**Android (Chrome)**
1. Open the address in Chrome → menu **⋮** → **Add to Home screen** → **Install**.
2. Open **Notebook** from the home screen → **Connect** → the same Google account.

**iPad (Safari)**
1. Open the address in Safari → tap the **Share** button → **Add to Home Screen** → **Add** (keep "Open as Web App" switched on).
2. Open **Notebook** from the home screen → **Connect**. The app goes to Google's sign-in page and comes back.
3. If sign-in doesn't work, open the app's **Settings → How to sign in to Google** and choose the other option.

---

## Using the app

- **Sections:** use **New section** for groups like Work, Health or Recipes. The **⋯** next to a section lets you add sub-sections, rename it, change its colour, move it or delete it.
- **Notes:** tap **+** for a new note. Use **⋯** in a note to pin it, move it, duplicate it, copy its text, print it or save it as a PDF, or move it to the Trash.
- **Paste** text and pictures straight in (Ctrl+V, or long-press → Paste). Pictures upload to Google Drive (`My Notebook/images`) and are not kept on the device.
- **Table:** insert a table. While you're in a table, a bar appears to add or remove rows and columns.
- **Write (handwriting):** works with Apple Pencil, Windows pens and Android styluses, and pen pressure changes the line. After you use a pen, your finger scrolls instead of drawing, so a resting hand doesn't leave marks. The **Finger draws / Finger scrolls** button switches this.
- **Flowchart:** tap a shape to add it. If a shape is selected, the new one is added below it and connected with an arrow. Drag shapes to move them. Drag a **blue dot** onto another shape to draw an arrow. Double-tap a shape or arrow to edit its text, for example "Yes" or "No" on arrows.
- **Video:** tap **Video** → **Open YouTube upload** → upload and choose **Unlisted** → copy the link → paste it into the box. You can also paste any YouTube link straight into a note.
- **AI:** tap **AI** and pick a tool. The note (or the text you selected) is copied first, so you can paste it into the tool. Change the list in **Settings → AI buttons**. You can use any web address, and `{text}` in the address sends the text along.
- **Search** looks through every note.
- **Backup:** **Settings → Save backup file** saves your notes and sections to a file.

## Syncing

- The app syncs on its own after changes and every few minutes. The status is shown at the top left. Tap it to sync now.
- **Google sign-ins last about an hour.** When the status says **"Sign in to sync"**, tap it. Notes keep saving on the device in the meantime.
- **Offline:** everything keeps working, and changes sync when you're back online.
- If the **same note** is changed on two devices before they sync, **both versions are kept**. One is named "(conflict copy)".

## When a Google Drive gets full

You asked for this to work by adding another Google account. Here is how it works:

1. When the Drive in use has less than 250 MB free, the app shows a message. Tap **Add account**, or go to **Settings → Add another Google account**.
2. Add the new account as a **test user** first (Part 2, step 5).
3. New records and pictures then go to the new account. Older ones stay where they are, so **keep every account in the list**. On each device, sign in to each account once (the app tells you when).

**Please note Google's rules:** Google's Drive API terms list *"file cloning tools that enable sharding of user storage and/or circumvention of Drive storage limits"* among the uses that are not allowed without Google's written permission. Using extra accounts to get more free space falls under this. The option that fits Google's rules is to free up space or buy more Google storage. The extra-account feature only switches on if you add a second account, so whether to use it is your decision.

## Where your things are stored

| What | Where |
|---|---|
| Notes on each device | In the browser's storage for the app (works offline) |
| Synced notes and sections | Google Drive → `My Notebook/records` (one small file each, so don't edit or rename them) |
| Pictures | Google Drive → `My Notebook/images` |
| Videos | Your YouTube account |
| The app itself | Your GitHub repository (code only, no notes) |

If you clear the browser's data for the app, that device's copy is deleted. Anything already synced comes back when you sign in again.

## Updating the app

Upload changed files to your GitHub repository again (**Add file → Upload files**). Each device gets the new version the next time it opens the app online.

## Troubleshooting

| Problem | Fix |
|---|---|
| **origin_mismatch** or **redirect_uri_mismatch** | The addresses in Part 2, step 6 don't match exactly. Check `https`, the spelling, and the slash at the end. |
| **Access blocked** / **access_denied** | Add that Google account under **Audience → Test users**. |
| Nothing happens on Connect | Allow pop-ups for the site, or choose **Settings → How to sign in → Go to Google and come back**. |
| "Google sign-in is still loading" | Wait a second and tap again. |
| A picture says "Sign in to … to see this picture" | Tap **Sign in to sync** at the top left. |
| A change isn't on another device yet | Tap the sync status on both devices. |
