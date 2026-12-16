# State Security Admin — Windows desktop app

The Command Center (and, for the platform owner, the Super Admin **Platform** tab) in its own window, installed like any Windows program. It opens the live server, so it always shows the current system; nothing is stored in the app.

**Download:** GitHub → Actions → *desktop* → latest run → *StateSecurityAdmin-Setup* artifact (the `.exe` installer). Tagged releases (`desktop-v*`) attach it to the release.

**Server address:** File → Server address… (default `https://command.statesecurity.com.ng`).

Build it yourself on Windows: `cd desktop && npm install && npm run dist` → `desktop/dist/StateSecurityAdmin-Setup-1.0.0.exe`.

The installer is unsigned unless a code-signing certificate is added (`CSC_LINK` / `CSC_KEY_PASSWORD` secrets in the workflow); Windows SmartScreen then shows "More info → Run anyway" on first install.
