# Frontend pages

Every runnable page is a separate HTML file in this folder. Pages load the shared JavaScript entry `app.js`; it dispatches into the shop and role-aware page handlers in `portal.js`, or the account and admin handlers in `auth.js` and `admin.js`. Styling is in `css/style.css`, with Bootstrap 5 loaded by each HTML page. Product photos uploaded by staff are kept by Django under `backend/media/`.

## Customer pages

`index.html`, `shop.html`, `product.html`, `cart.html`, `checkout.html`, `order-success.html`, `myorders.html`, `order.html`, `sign-in.html`, `register.html`, `forgot-password.html`, `password-reset.html`, `account.html`, and `notifications.html`.

## Store pages

`dashboard.html`, `products.html`, `product-edit.html`, `quick-add.html`, `categories.html`, `pricing.html`, `orders.html`, `order-detail.html`, `deliveries.html`, `customers.html`, `reports.html`, `staff.html`, and `settings.html`.

## Rider page

`my-deliveries.html`.

## Run locally

From the project root run `npm run dev`. Django runs separately with `npm run server`. `npm run admin` starts the staff-origin Vite server and opens `/frontend/sign-in.html?role=store`. API configuration is in `backend/.env`.
