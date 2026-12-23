# My Notebook: setup guide

*Version 1.2*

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
7. **Put the Client ID into the app:** on GitHub, open your repository → click **config.js** → click the **pencil** (Edit). Paste the Client ID between the quotes, like this (from version 1.2, the `config.js` in your download already contains your own Client ID, so you only do this step for a new Client ID):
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

**Organising**

- **Sections:** use **New section** for groups like Work, Health or Recipes. The **⋯** next to a section lets you add sub-sections, rename it, change its colour, move it or delete it.
- **Notes:** tap **+** for a new note. The note's **⋯** menu lets you pin, move, duplicate, **share**, **export as Markdown**, print or save as PDF, or move it to the Trash.
- **Full screen:** the **⛶** button next to the note title hides the side panels so the note fills the window. Notes use the full width of the page; if you prefer a narrower column, choose it in **Settings → Appearance → Note width**.
- **Search** looks through every note.

**Writing**

- **Text style:** the **Normal text** box in the toolbar switches between Normal text, Heading 1–4, Quote and Code. Shortcuts: **Ctrl+Alt+1** to **Ctrl+Alt+4** for headings, **Ctrl+Alt+0** for normal text. You can also type `# `, `## `, `### ` or `#### ` at the start of a line.
- **Font and text size:** the **Default font** and **12** boxes next to the text style. Select some text and pick a font or size, or pick one first and then type.
  - Shortcuts: **Ctrl+Shift+>** makes text bigger, **Ctrl+Shift+<** smaller.
  - **Default font** / **Default size** puts text back to normal (inside a heading, back to the heading's size).
  - Sizes are in points, like Word (12 is normal text).
  - Fonts include Arial, Calibri, Times New Roman, Georgia, Garamond, Courier New, Comic Sans, a handwriting style and Chinese fonts (微软雅黑, 宋体, 楷体). A device that doesn't have a font shows the closest one it has, so the same note can look slightly different on Android or iPad.
  - To make all notes bigger or smaller on one device (for example on a tablet), use **Settings → Appearance → Note text size** and **Note font**.
- **Bullet styles:** click the small **▾** next to the bullet list button. Choose dots, circles, squares, diamonds, dashes, arrows, chevrons, ticks, crosses, stars, hearts or sparkles, and one of ten colours. A new bullet list then uses the style you chose last.
- **Numbered lists carry on:** a numbered list started with the toolbar button continues from the numbered list before it (1, 2, 3 … text … 4, 5). Click the small **▾** next to the numbered list button to:
  - **Restart at 1** (from the item with the cursor, so you can restart part-way down a list)
  - **Continue numbering**
  - **Set numbering value…** (start at any number)
  - pick the number format (1, 2, 3 / a, b, c / A, B, C / i, ii, iii / I, II, III) and a colour for the numbers.

  Typing `1. ` at the start of a line always starts a new list at 1, and typing another number, such as `5. `, starts the list there. Lists in notes written before version 1.2 keep their own numbering.
- **Indents:** the **Decrease indent** and **Increase indent** buttons work like Word's.
  - In a list, **Tab** moves an item one level in and **Shift+Tab** moves it back out. Indenting the first item moves the whole list. Pressing Enter on an empty sub-item moves it up a level.
  - In a paragraph, **Tab** at the start of the line (or with lines selected) indents it, and **Shift+Tab** or **Backspace** at the start takes the indent away. **Ctrl+M** and **Ctrl+Shift+M** also indent and un-indent.
- Other typing shortcuts: `- ` starts a bullet list, `1. ` a numbered list, `[] ` a checklist and `> ` a quote.
- **Links to other notes:** type **@** and start typing a note's name, then press Enter (or tap the note). If the note doesn't exist yet, choose **New note "…"**. Tap a note link to open that note.
- **Callout:** highlights a key takeaway, warning, tip or links in a shaded box with an emoji. Tap the emoji in a callout to change its emoji or colour, or remove the box. Press Enter on an empty last line to leave the callout.
- **Emoji and icons (☺):** pick from emoji categories or search, or open the **★ Icons** tab for line icons that take the text colour.
- **Divider:** inserts a line. Tap the line to change its **thickness** (1–6 px), **style** (solid, dashed, dotted, double) and **colour**.
- **Paste** text and pictures straight in (Ctrl+V, or long-press → Paste).

**Inserting**

- **Table:** while you're in a table, a strip of table tools appears under the toolbar.
  - **Formulas like Excel:** type `=` in a cell, for example `=SUM(B2:B5)`, `=A2*B2`, `=AVERAGE(C2:C9)` or `=ROUND(D2/3, 2)`. Columns are A, B, C… and rows are 1, 2, 3… (the header row is row 1). The cell shows the result; click into it to see or change the formula.
  - **Σ Sum** adds up the numbers above (or to the left of) the cell, and **fx Formulas** lists every function: SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, ROUND, ROUNDUP, ROUNDDOWN, INT, ABS, SQRT, POWER, MOD, PRODUCT, MEDIAN, IF, AND, OR, NOT, CONCAT and TODAY.
- **Picture:** pictures upload to Google Drive (`My Notebook/images`) and are not kept on the device.
- **File:** attach documents such as PDF, Word, Excel, PowerPoint or anything else, up to 300 MB each. You can also drag files into a note. They upload to Google Drive (`My Notebook/attachments`).
  - **Open** shows PDFs, pictures, text, audio and video inside the app.
  - **Download** saves a copy.
  - **Drive** opens the file in Google Drive, which can preview Word and Excel files.
- **Write (handwriting):** works with Apple Pencil, Windows pens and Android styluses, and pen pressure changes the line. After you use a pen, your finger scrolls instead of drawing, so a resting hand doesn't leave marks. The **Finger draws / Finger scrolls** button switches this.
- **Format painter (brush button):** put the cursor in text that looks the way you want, tap the brush, then select the text to change. With a mouse or pen it is applied as soon as you let go, and a single click changes that one word. On a touch screen, select the text and tap **Apply** in the bar at the bottom. Tap the brush twice to keep it on for several pastes, then tap **Done**. It copies bold, italic, underline, strikethrough, colour, highlight, font and size, and the heading style when whole lines are selected. Keyboard: **Ctrl+Alt+C** copies the format and **Ctrl+Alt+V** pastes it. One Undo takes a paste back.
- **Flowchart:** tap a shape to add it. If a shape is selected, the new one is added below it and connected with an arrow. **Move a shape:** drag it with your finger, pen or mouse (on a keyboard, select it and use the arrow keys; Shift moves further). Drag a **blue dot** onto another shape to draw an arrow. **Arrow labels:** tap an arrow, then tap **Yes**, **No** or **Other text…** in the bar at the bottom (or double-tap the arrow). Arrows drawn from a Decision shape are selected straight away so you can label them. Double-tap a shape to edit its text.
- **Video:** tap **Video** → **Open YouTube upload** → upload and choose **Unlisted** → copy the link → paste it into the box. You can also paste any YouTube link straight into a note.
- **Map:** type a place name or address, paste a Google Maps link, or tap **Use my location**. The note shows the map with an **Open in Google Maps** link. Pasting a Google Maps link into a note also adds a map. The map preview uses Google's free map embed, which needs no key and costs nothing.

**Reminders and the Calendar**

- **Reminder** adds a reminder to the note, with a date, a time (or all day) and an optional repeat (daily, weekly, monthly or yearly). It shows in the note as an orange chip.
- **Calendar** (in the left panel) shows every reminder from every note: a month view, the selected day, anything **overdue** and what's **coming up**. Tick a reminder there to mark it done, or tap it to open its note. **+ Reminder** in the Calendar creates a new note with a reminder. The red number shows how many are due today or overdue.
- **Alerts:** while the app is open, a due reminder pops up in the app and as a device notification (allow alerts when asked, or in **Settings → Appearance**).
  - A free web app with no server of its own can't alert you when it's closed. To be alerted on your phone even then, tap the reminder chip and choose **Add to Google Calendar**, or **Add to phone or computer calendar (.ics)**.

**Sharing and exporting**

- **Share…** (note menu) sends the note to another app (mail, messages, WhatsApp and so on), as a Markdown file, by email, or copies it.
- **Export as Markdown…** shows the note in Markdown. You can copy it, download it as a `.md` file or share it. Pictures and attachments become links to Google Drive, and flowcharts become Mermaid diagrams.
- **AI:** tap **AI** and pick a tool. The note (or the text you selected) is copied first, so you can paste it into the tool. Change the list in **Settings → AI buttons**. You can use any web address, and `{text}` in the address sends the text along.
- **Backup:** **Settings → Save backup file** saves your notes and sections to a file.

## Section passwords

- **Lock a section:** ⋯ next to the section → **Lock with password…**. The section, its sub-sections and their notes are hidden everywhere (lists, search, calendar, Trash, note links) until the password is entered. It applies on all your devices once it syncs.
- **Recovery code:** when you lock a section, the app shows a recovery code once, like `ABCD-EFGH-JKLM-NPQR`. Copy it or save it as a file, and keep it somewhere safe away from the device (on paper or in a password manager).
- **Forgot the password?** Tap the section, then **Forgot password?** in the password box. Enter the recovery code and choose a new password. The section opens, and you get a **new** recovery code (the old one stops working).
- **Other options** (⋯ on an unlocked section): **Lock now**, **Change password…** (the recovery code keeps working), **New recovery code…**, **Remove password…**.
- An unlocked section stays open until you tap **Lock sections again**, or until the app has not been used (no taps, typing or scrolling) for **one hour**. Closing and reopening the app within that hour does not lock it.
- Only scrambled check values of the password and recovery code are stored, never the password itself. The lock hides notes inside the app; it does **not** encrypt the note files in your Google Drive. Use a device passcode and 2-Step Verification on your Google account as well.

### Forgotten section password without a recovery code

Sections locked before version 1.3.1 have no recovery code until you choose **New recovery code…**. If you have lost both the password and the code, you can remove the lock by hand on a computer:

1. Open the app in Chrome or Edge and press **F12** → **Console**.
2. Paste the lines below, with your section's name in place of `Private`, and press Enter (if Chrome asks, type `allow pasting` first):

```js
const st = await import('./js/store.js');
const s = [...st.state.sections.values()].find(x => x.name === 'Private' && !x.deleted);
await st.updateSection(s.id, { lock: null });
location.reload();
```

3. The section is unlocked on all devices after the next sync. Lock it again with a new password.

## Syncing

- The app syncs on its own after changes and every few minutes. The status is shown at the top left. Tap it to sync now.
- **Staying signed in:** Google gives the app access for an hour at a time, and the app renews it by itself. On a computer or Android, a Google window may flash open and closed when you tap in the app; on the iPad home-screen app, the app may reload once when you open it. You only need to tap **"Sign in to sync"** when Google itself asks again – about once a week while the Google project is in "Testing" (see step 8 of Part 2), or if you signed out of Google. Notes keep saving on the device in the meantime.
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
| Attached documents | Google Drive → `My Notebook/attachments` |
| Videos | Your YouTube account |
| The app itself | Your GitHub repository (code only, no notes) |

If you clear the browser's data for the app, that device's copy is deleted. Anything already synced comes back when you sign in again.

## Updating the app

1. Unzip the new version on your PC.
2. **Check `config.js`.** From version 1.2 it already contains your Client ID, so you can upload it as it is. If yours is empty (an older download) or holds a different ID, delete it from the unzipped folder first so the copy on GitHub is kept.
3. In your GitHub repository, choose **Add file → Upload files**, drag in the files from the unzipped folder, and click **Commit changes**. If your app lives in a sub-folder of the repository (for example `my-notebook/`), drag the whole `my-notebook` folder into the repository's top level so the files land in that sub-folder.
4. Each device gets the new version the next time it opens the app online. If a device still shows the old version, close the app completely and open it again.

Your notes and your Google setup stay as they are.

## Troubleshooting

| Problem | Fix |
|---|---|
| **origin_mismatch** or **redirect_uri_mismatch** | The addresses in Part 2, step 6 don't match exactly. Check `https`, the spelling, and the slash at the end. |
| **Access blocked** / **access_denied** | Add that Google account under **Audience → Test users**. |
| Nothing happens on Connect | Allow pop-ups for the site, or choose **Settings → How to sign in → Go to Google and come back**. |
| "Google sign-in is still loading" | Wait a second and tap again. |
| A picture says "Sign in to … to see this picture" | Tap **Sign in to sync** at the top left. |
| A change isn't on another device yet | Tap the sync status on both devices. |
