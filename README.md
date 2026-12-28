# EYNK Store

All customer, team and rider screens are **real, independent HTML documents** in `frontend/`. Open `EYNK.code-workspace` in VS Code and expand `frontend`. For example, to change the checkout form open `frontend/checkout.html`. To change the owner dashboard open `frontend/dashboard.html`.

The frontend uses HTML5, Bootstrap 5.3, CSS and plain browser JavaScript. There is no frontend build, JSX, React mount point or client-side page router. The primary API runs on Next.js App Router and MySQL via Drizzle. The separate Django API in `backend/` starts automatically when you open `EYNK.code-workspace`; it uses `backend/.venv`, applies migrations and listens on `127.0.0.1:4000`.

## File map

```text
EYNK Store/
├── backend/
│   ├── lib/                  # Authentication, products, orders, pricing, payments, notifications
│   └── media/                # Product photos on disk: products/ and uploads/
├── frontend/
│   ├── index.html            # Homepage and delivery information
│   ├── shop.html             # Search, filtering and sorting
│   ├── product.html          # Product gallery, quantity, cart actions
│   ├── cart.html
│   ├── checkout.html
│   ├── order-success.html
│   ├── myorders.html
│   ├── order.html            # Customer timeline, payment and cancellation
│   ├── sign-in.html
│   ├── register.html
│   ├── forgot-password.html
│   ├── password-reset.html
│   ├── change-password.html
│   ├── account.html
│   ├── notifications.html
│   ├── dashboard.html        # Owner and staff landing page
│   ├── products.html
│   ├── product-edit.html
│   ├── quick-add.html
│   ├── categories.html
│   ├── pricing.html
│   ├── promotions.html      # Owner-managed promotion and bundle codes
│   ├── orders.html
│   ├── order-detail.html     # Store controls and printable delivery note
│   ├── deliveries.html
│   ├── customers.html
│   ├── reports.html
│   ├── staff.html
│   ├── settings.html         # Store details, zones, deposits, M-Pesa, email
│   ├── my-deliveries.html    # Assigned deliveries for the signed-in rider
│   ├── 404.html
│   ├── app.js                # One shared browser script
│   ├── style.css             # One editable store stylesheet
│   ├── images/               # Site artwork, logo, icons and category covers
│   └── assets/               # Locally hosted Bootstrap, fonts and licence files
├── src/
│   ├── db/                   # Drizzle schema and MySQL connection
│   ├── app/api/              # /api/* REST handlers and role checks
│   ├── app/media/            # /media/* product photo handler
│   ├── app/[[...site]]/      # Serves the files in frontend/ and clean URL aliases
│   └── instrumentation.ts    # Rechecks outstanding M-Pesa prompts
├── scripts/                  # Demo seed, password rescue, SMTP check, payment backfill
├── tests/
├── docs/HOSTING.md
├── .env.example
└── EYNK.code-workspace
```

## Reviews, product options, and promotions

- Product editors can add JSON specifications and purchasable options with separate SKUs, prices, and stock. Option stock is reserved during checkout, deducted when staff confirms an order, and restored if an order is cancelled.
- Customers can review a product after a delivered order that contains it. Product pages show the rating summary and reviews; each customer can submit one review per product.
- Owners can create percentage, fixed-KES, and multi-product bundle codes from `promotions.html`. Customers apply a code at checkout. The API validates the code, dates, minimum subtotal, and bundle contents, then records the discount on the order.
- Customer order tracking and owner order lists refresh automatically while open.

These additions change the Drizzle schema. Review and apply the schema migration to the intended database before using the new features. No database migration was run as part of this code change.

## Windows and VS Code

### 1. First run on your own computer

Install Node 22 LTS, MySQL, VS Code and Python 3. Python is used by the Django API and the separate static file server. Create a MySQL database for EYNK. From the **project root**, open PowerShell:

```powershell
code EYNK.code-workspace
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
code .env
```

Set `DATABASE_URL` to a MySQL URL such as `mysql://root:password@127.0.0.1:3306/app_db`. For the two-server setup, set `APP_URL=http://localhost:5501` so password-reset links go to the browser site. Keep `.env` private. On a fresh **demo database only**:

```powershell
npm ci
npx drizzle-kit push
npm run seed_demo
```

Skip the seed if your database already contains store data. This HTML conversion itself does not change the models or require a database reset.

### 2. Run the site

In VS Code choose **Terminal → Run Task → EYNK: Start both servers**. Alternatively open two PowerShell terminals at the project root:

#### Terminal 1 — API and media

```powershell
npm run dev -- --port 8000
```

#### Terminal 2 — frontend only

```powershell
cd frontend
python -m http.server 5501
```

Visit [http://localhost:5501/index.html](http://localhost:5501/index.html). Save an HTML, CSS or JavaScript file and refresh the browser; there is nothing to compile. Never start the Python file server at the repository root: that would expose private configuration. Do not open the pages with `file://`.

- The Python server serves the documents, not the API. Both servers must run for sign-in, the shop, payments and photos to work. You can use `127.0.0.1` instead of `localhost`; the API host is selected to match.
- For **one server** instead, run `npm run dev` at the root, visit `http://localhost:3000/` and set `APP_URL=http://localhost:3000`. The hosted preview already does the equivalent. `/shop`, `/shop.html` and `/frontend/shop.html` serve the same document. The browser cart is stored separately per origin, so keep using the same port while shopping.
- The backend still needs a production build to deploy: `npm run build`, then `npm run start`. See [hosting notes](docs/HOSTING.md) for storage and HTTPS.

## Editing pages

The [frontend editing guide](docs/FRONTEND.md) maps screens to filenames. In the seeded preview, sign in as **Owner → Settings → Download frontend ZIP** for a copy of only the public files, the guide and the VS Code workspace. The Next server serves the archive at `/eynk-frontend.zip`. Regenerate it after editing with `python scripts/export-frontend.py` if you want to share an updated copy. Editing and running pages never requires this export step.

- Layout, labels, forms, headings, buttons and page-specific templates are in that page’s `.html` file. Internal links use relative `.html` paths. Follow a product or order link to supply the required `?id=…`.
- `app.js` has a `pages` map near the end. Search for the corresponding initializer, e.g. `initCheckout` or `initDashboard`. The same file builds the shared navigation, calls the API, renders records, handles cart storage and displays errors. Changing a shared element once updates all pages.
- `style.css` has named sections for navigation, storefront, orders, admin, responsive layouts and printing. Do not edit the third-party Bootstrap file to change EYNK styles.
- The `data-roles` attribute controls the access screen, not authorization. All private data and operations still require server-side authentication. Keep keys, passwords, uploads and database configuration out of `frontend/`.
- Keep IDs and input names when rearranging controls; they connect the HTML to the script. To add a page, save a copy with a new lowercase filename, use that name without `.html` for `data-page`, update the content, and register a handler in `pages` if it needs interactivity.

## Demo access and verification

On the seeded database, `sign-in.html` offers demo buttons when permitted. **Do not deploy the demo database or passwords.** Set `SHOW_DEMO_ACCOUNTS=false` and use real store details and Till numbers for production.

| Demo role | Email | Demo password | Landing page |
| --- | --- | --- | --- |
| Owner | `owner@eynk.co.ke` | `Owner@123` | `dashboard.html` |
| Staff | `staff@eynk.co.ke` | `Staff@123` | `dashboard.html` |
| Rider | `rider@eynk.co.ke` | `Rider@123` | `my-deliveries.html` |
| Customer | `amina@example.com` | `Customer@123` | `index.html` |

1. Open `shop.html`, search and sort, choose a product, add to cart and refresh. Sign in from checkout and check that the cart remains.
2. Select a delivery zone. The server quotes the item total, fee, deposit and balance. The default deposit is 50% of the full total, rounded up to whole KES. At KES 3,400, that is KES 1,700 now and KES 1,700 on delivery.
3. In a separate browser session use the owner button. Open **Quick add**, take a photo or choose a file, select a category and enter a price. Verify the saved product appears in the public catalogue. Edit stock, preview a price change and check the price history.
4. In **Orders**, check a submitted Till reference before confirming the payment. When the deposit has been verified, confirm and pack the order and assign a rider. Print the delivery note. A customer can cancel only before packing.
5. In a rider session, start the assigned delivery and record only the remaining balance. Check the customer’s tracking page and notifications.

Run `npm test` against an **isolated, seeded test database**. The integration tests create and remove test records. `npm run check_email` checks SMTP configuration, and `npm run reset_password -- owner@example.com` is the server-side account recovery command. If you later change the models in `src/db/schema.ts`, review and run `npm run makemigrations` and `npm run migrate` on the intended database.

## Artwork and dependencies

The kitchen hero and baking tool photography are local EYNK artwork. The department photos also use crops from Pexels: [ready made — kettle](https://www.pexels.com/photo/3847544/), [Đậu Photograph — cookware](https://www.pexels.com/photo/31110049/), [Roman Odintsov — dining](https://www.pexels.com/photo/8063849/) and [ready made — jars](https://www.pexels.com/photo/3847449/). Bootstrap, Lucide, DM Sans and Fraunces licences are included in `frontend/assets`.
