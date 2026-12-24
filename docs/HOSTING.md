# EYNK Store — Hosting & Operations Notes

## 1. Stack & runtime requirements
- The public interface is the set of plain HTML documents in `frontend/`, with Bootstrap 5, one `app.js` and one `style.css`. Ship the entire `frontend/` folder with the Next.js 16 API and its `backend/lib/` services. No frontend compilation or separate production static server is required.
- If you later deploy on a traditional VPS for this codebase: Node 22+, MySQL 8+, persistent disk storage mounted at `backend/media`.
- The default storefront and API share one origin. Keep `APP_URL` on that public HTTPS origin. If serving static files from a reverse proxy, map `/` to `frontend/index.html`, pass `/api/` and `/media/` to Next, and preserve the clean URL aliases. Never expose `.env`, `backend/lib/`, `src/`, uploads outside the media handler or repository files as web roots. The port 5500 CORS exception is for loopback development only.

## 2. Environment variables (from `.env.example`)
Copy `.env.example` to `.env` on your host. Never commit `.env` (`.gitignore` already excludes it).

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | MySQL connection URL such as `mysql://user:password@host:3306/app_db` |
| `APP_URL` | Public `https://…` base URL of the shop — used to build password-reset links |
| `SHOW_DEMO_ACCOUNTS` | Set **`false`** on live hosting so sign-in never shows demo buttons |
| `SESSION_DAYS` | Login session lifetime (default 30) |
| `MAX_IMAGE_BYTES` | Max raw upload size before resize (default `10485760` = 10 MB) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Email server for password resets |
| `MPESA_ENV` | `sandbox` or `production` (overrides DB setting when set) |
| `MPESA_SHORT_CODE`, `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_PASSKEY` | Daraja credentials |
| `MPESA_CALLBACK_URL` | Public `https://` address of the website. The app adds a private path for each payment |
| `MPESA_TRANSACTION_TYPE`, `MPESA_TILL_NUMBER` | `CustomerPayBillOnline` for a Paybill, `CustomerBuyGoodsOnline` plus the Till number for a Till |

## 3. Photo storage (`backend/media`)
- Photos are files on disk in `backend/media/` (never BLOBs in the DB). The DB stores paths like `/media/uploads/1712345678-abc.jpg` and Next serves them through `src/app/media/[subdir]/[file]/route.ts`.
- On serverless hosts with read-only/ephemeral filesystems (some free tiers), files written at runtime disappear after redeploy! Use one of:
  - A VPS or container with a **persistent volume** mounted at `backend/media` (recommended, matches this design); or
  - Symlink `backend/media/uploads` to persistent storage / NFS mount.
- Back up both MySQL and `backend/media/` together so database paths and image files stay in sync.

## 4. Going live safely (no sample data!)
1. Create a fresh MySQL database and set `DATABASE_URL`.
2. Apply schema: `npx drizzle-kit push` (or `npm run makemigrations` then `npm run migrate`).
3. Build and start: `npm ci && npm run build && npm run start` (behind Nginx/Caddy with automatic Let's Encrypt HTTPS, or a managed host).
4. **Do NOT run `npm run seed:demo` on the live database.** `seed:demo` is for local presentations only.
5. Create a real first owner using a private server-side Drizzle script using `hashPassword` from `backend/lib/auth.ts`, with `role = 'owner'` and `mustChangePassword = true`. From `/staff.html`, the owner creates staff and riders with temporary passwords shown on screen.
6. Add your real delivery zones, fees, minimum order and Till number on `/settings.html`.
7. Set `SHOW_DEMO_ACCOUNTS=false`, `APP_URL=https://your-domain.co.ke`.
8. Configure `SMTP_*` and verify with `npm run check_email -- owner@yourdomain.co.ke`.

## 5. Setting up email (SMTP) with real providers
- **Gmail / Google Workspace:** enable 2-Step Verification → Security → App passwords → generate a 16-character app password.
  ```
  SMTP_HOST=smtp.gmail.com
  SMTP_PORT=587
  SMTP_SECURE=false
  SMTP_USER=you@gmail.com
  SMTP_PASS=your-app-password
  SMTP_FROM="EYNK Store <you@gmail.com>"
  ```
- **SendGrid:** `SMTP_HOST=smtp.sendgrid.net`, `SMTP_PORT=587`, `SMTP_USER=apikey`, `SMTP_PASS=SG.your-key` and verify your sender identity in SendGrid.
- Restart the app after changing `.env`. Run `npm run check_email` for the 3-step diagnostic or use `settings.html → Email setup` inside the app.
- Until SMTP works, forgot-password says the email could not be sent and asks the person to contact the store. The owner resets them from `customers.html` or `staff.html` and reads out the temporary password. If the owner is locked out, run `npm run reset_password -- owner@example.com` on the server.

## 6. M-Pesa deposits (Safaricom Daraja)

**How it works**
1. The customer places an order. The server works out the deposit (50% of items plus delivery, rounded up to a whole shilling) and sends a prompt to their phone.
2. Safaricom reports the result to `/api/pay-notice/<secret>`. Each payment has its own secret address, so nobody else can report an order as paid.
3. If that message is lost, the order page asks Safaricom directly while it is open, and the server checks every waiting payment once a minute.
4. The store can confirm the order only after the deposit is paid. The balance is paid on delivery, in cash or by a second prompt.

**Setting it up**
1. In the app open Settings, then Deposit & M-Pesa. Use Paybill `174379` in test mode with your sandbox keys and passkey.
2. Enter the public `https://` address of the site. Safaricom cannot reach `localhost`, so on a laptop use a tunnel such as `ngrok http 3000`. The address must not contain "mpesa" or "safaricom".
3. Send the KES 1 test.
4. After Safaricom approves Go Live, switch to Live and enter the live keys. For a **Till**, the store number is the head office number, not the Till itself. Mixing them up is the usual cause of "Agent number and Store number do not match".

**Good to know**
- The app must run as a normal long-running server (`npm run start`) for the once-a-minute check to work.
- Refunds are not automatic. Send the money yourself, then record it on the order.
- Unpaid orders keep their stock reserved until someone cancels them.
- After updating from an older version run `npm run migrate`. It adds the new columns and brings older orders up to date.

## 7. Security checklist
- Use HTTPS everywhere in production (Safaricom callbacks and session cookies travel over HTTPS; set `secure` cookie flag at your reverse proxy or HTTPS terminator).
- Use opaque tokens for non-browser clients: API clients can pass `Authorization: Token <token>` obtained from `POST /api/auth/login` (which returns `{ token, user }`), while browsers use the HttpOnly cookie automatically.
- Rotate `.env` secrets immediately if ever committed to Git.
- Run regular `pg_dump` backups of PostgreSQL and snapshots of `backend/media/`.
