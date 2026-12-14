# VillageConnect — Lairusa Hatho

A starter full-stack community portal for the village of Lairusa Hatho.
Stack: HTML, CSS, JavaScript, Node.js, Express, SQLite, Socket.IO.

## Included in this MVP

- Account registration, login and logout with bcrypt password hashing and server-side sessions.
- Public community feed with photo/video posts, likes, comments and content flags.
- Authenticated issue reports with optional photo evidence and status tracking.
- Moderator/admin report status updates and notifications.
- Events publishing for moderators/admins.
- Community knowledge articles with revision snapshots.
- Authenticated real-time village chat with persisted chat history.
- English / Hindi / Assamese language selector (core navigation labels translated; add translations for all page copy as a next step).
- Responsive layout for phones and desktop.

## Requirements

- Windows 10/11 64-bit
- Node.js 20 LTS or newer
- VS Code (recommended)
- Internet connection for package installation and public domain access

## 1. Extract and open

Extract `VillageConnect.zip` to a folder such as `C:\\VillageConnect`.
Open that folder in VS Code. In VS Code choose Terminal > New Terminal.

## 2. Configure environment

In PowerShell:

```powershell
Copy-Item .env.example .env
notepad .env
```

Set a unique random `SESSION_SECRET` of at least 32 characters.
Set a strong `ADMIN_PASSWORD` and your preferred `ADMIN_EMAIL`.
Do not share `.env` or upload it to GitHub.

## 3. Install and run

```powershell
npm install
npm start
```

Open `http://localhost:3000`.

If PowerShell blocks `npm.ps1`, use `npm.cmd install` and `npm.cmd start` instead. This avoids changing the machine-wide PowerShell execution policy.

## 4. First admin login

Use the `ADMIN_EMAIL` and `ADMIN_PASSWORD` configured before the first run.
The first startup creates the admin account if that email does not exist.
Change the initial admin password after first login. Do not leave the sample password.

## 5. Important production checklist

This project is an MVP foundation, not a fully audited production service. Before inviting the whole village:

- Replace the initial admin password; keep `.env` private.
- Configure HTTPS and `TRUST_PROXY=true` only behind the trusted Cloudflare Tunnel/proxy.
- For production, add CSRF protection to cookie-authenticated write routes and test all upload paths.
- Add moderation screens for flags, user suspension, article review and post hiding.
- Add private direct messaging with explicit recipient authorization; current chat is the public village room.
- Add full UI translations, accessibility checks and user consent/privacy notice.
- Restrict uploads further with file signature inspection, malware scanning, quotas and retention policy. Never permit executable uploads.
- Back up `data/villageconnect.db`, `data/sessions.sqlite` and `uploads/` regularly.
- Keep large videos in object storage when the community grows; do not rely on a home PC disk.
- Configure a UPS and automatic restart if hosting from a home PC.
- Do not publish private phone numbers, home addresses, sensitive personal data or unverified allegations.
- Provide a separate emergency-services notice; this website is not an emergency response service.

## 6. Connect straightstringgroup.online

A domain name does not automatically point to the PC. You need to manage DNS for `straightstringgroup.online`.

Recommended route:
1. Create/sign in to a Cloudflare account and add `straightstringgroup.online`.
2. Update the domain registrar's nameservers to the exact nameservers Cloudflare provides (only if you choose Cloudflare DNS).
3. Install `cloudflared` for Windows from Cloudflare's official documentation.
4. In Cloudflare Zero Trust, create a Tunnel and install/run its Windows connector.
5. Add a public hostname such as `straightstringgroup.online` or `www.straightstringgroup.online`, service `http://localhost:3000`.
6. Set `TRUST_PROXY=true` in `.env` only after the trusted tunnel is in place, and set `NODE_ENV=production`.
7. Restart the app and tunnel. Test from a phone using mobile data, not your home Wi-Fi.

The PC must stay on, Node.js must be running, and the internet connection must be available. A home PC is suitable for a pilot, not guaranteed 24/7 production hosting.

Official docs:
- Cloudflare Tunnel: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/
- Windows connector: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
- Node.js: https://nodejs.org/en/download/
- Socket.IO: https://socket.io/docs/v4/

## 7. Database and uploads

SQLite database is created automatically at `data/villageconnect.db`.
Uploaded media is stored in `uploads/`. The default upload limit is 25 MB; change `MAX_UPLOAD_MB` in `.env` if needed. Only image and MP4/WEBM MIME types are accepted by the upload filter. For production, add file signature validation and scanning.

## 8. Known MVP limitations

- The chat currently provides one public village room; private DMs and named group creation are not implemented yet.
- Article edits are supported by the API but the UI currently creates new articles; a full edit/review UI is a planned enhancement.
- Moderation flags are stored, but the full moderation queue UI is not yet implemented.
- The interface language selector translates primary navigation only, not every form label.
- The session is shared between Express and Socket.IO; test sign-in and reconnect behaviour before launch.
