# EYNK Store — frontend files

This is a source copy of the public frontend, not a second backend or a database backup. Extract it alongside the existing EYNK project’s `backend/`, `src/` and `package.json`. Keep the directory name `frontend` and preserve its `images/` and `assets/` subfolders. If you already have a more recent copy of a file, compare it before replacing it.

## In VS Code

1. Open `EYNK.code-workspace` at the project root, then expand `frontend/` in Explorer. One screen is one complete HTML file.
2. With your existing backend configured, choose **Terminal → Run Task → EYNK: Start both servers**. Or run `npm run dev -- --port 8000` from the project root and, in a second terminal inside `frontend/`, run `python -m http.server 5500`.
3. Visit `http://localhost:5500/index.html` and refresh after saving changes. The API at `http://localhost:8000/api/` provides accounts, prices, orders and payments. Product photos are served from `/media/` on that same server. No frontend build, packages or React code are needed in `frontend/`.

## Where to edit

| Change | File |
|---|---|
| Homepage | `frontend/index.html` |
| Catalogue and detail | `frontend/shop.html`, `frontend/product.html` |
| Cart and deposit checkout | `frontend/cart.html`, `frontend/checkout.html` |
| Customer tracking | `frontend/myorders.html`, `frontend/order.html`, `frontend/order-success.html` |
| Sign-in and account | `frontend/sign-in.html`, `frontend/register.html`, `frontend/account.html` |
| Admin entry | `frontend/dashboard.html` |
| Stock and product forms | `frontend/products.html`, `frontend/quick-add.html`, `frontend/product-edit.html` |
| Order processing and printing | `frontend/orders.html`, `frontend/order-detail.html` |
| Dispatch and rider routes | `frontend/deliveries.html`, `frontend/my-deliveries.html` |
| Other management tools | `frontend/categories.html`, `frontend/pricing.html`, `frontend/customers.html`, `frontend/staff.html`, `frontend/reports.html`, `frontend/settings.html` |
| Passwords and alerts | `frontend/forgot-password.html`, `frontend/password-reset.html`, `frontend/change-password.html`, `frontend/notifications.html` |
| Shared navigation, API and page handlers | `frontend/app.js` |
| Colours, fonts, layout and printing | `frontend/style.css` |

Keep element IDs and form field names when moving controls. The page map near the end of `app.js` connects each document to its code. Sign in before opening admin pages; use product and order links from the lists to supply the selected record ID. Never put private configuration or credentials in the frontend.
