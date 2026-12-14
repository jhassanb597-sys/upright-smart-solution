# Upright Smart Solution — Karachi Real Estate Marketplace

A clean, responsive, multi-page real estate marketplace built exclusively for **Karachi, Pakistan**, inspired by the modern UI/UX and crimson-and-white visual identity of **Graana.com**.

## Project Structure

```text
karachi-real-estate-marketplace/
├── index.html              # Home page: Hero tabbed search, categories, featured Karachi listings & area guides
├── listings.html           # Interactive Karachi search results with live society, type, budget & size filtering
├── property-details.html   # Detailed listing view: gallery, specs, amenities, PKR mortgage calculator & agent form
├── user-dashboard.html     # Signed-in users: saved listings and submission status
├── admin-dashboard.html    # Admin-only property submission review
├── css/
│   └── style.css           # Custom Graana-inspired palette variables, hover transitions & PKR slider styles
├── js/
│   ├── upright.js          # Karachi property dataset, filters, favorites & mortgage math
│   ├── account.js          # Supabase authentication and user/admin dashboards
│   └── supabase-config.js  # Public Supabase URL and anon key
├── supabase/
│   └── schema.sql          # Tables, admin-role function, grants and row-level security policies
└── README.md               # Quick setup instructions
```

## Enable Accounts and Dashboards

The site is deployed as static content. User accounts, cross-device favorites, property submissions, and admin review require the Supabase backend:

1. In `js/supabase-config.js`, replace `YOUR_SUPABASE_ANON_KEY_HERE` with the project's **publishable/anon key**. The project URL is already set. Never put a Supabase `service_role` key in this file or any browser code.
2. In the Supabase SQL Editor, run `supabase/schema.sql`. It creates `public.property_submissions`, applies row-level security, and copies any existing rows from the earlier `user_property_submissions` table. Re-running it is supported.
3. Configure Supabase Authentication's site URL and redirect allow-list to include the deployed website URL. Email/password sign-up may require users to confirm their email before signing in.
4. Create an account on the site. In the Supabase SQL Editor, grant that account admin access by replacing the email below:

   ```sql
   insert into public.admin_users (user_id)
   select id from auth.users where email = 'admin@example.com'
   on conflict (user_id) do nothing;
   ```

5. Deploy the changed files to GitHub Pages. Users can visit `user-dashboard.html`; authorized administrators can visit `admin-dashboard.html` or use the admin link on their user dashboard.

The **Add Property** form can be submitted without an account; signed-in submissions are linked to that user's dashboard. All submissions appear in `public.property_submissions`. The admin role is stored in the protected `admin_users` table and enforced by Supabase row-level security, not by a client-side role flag. Without the correct Supabase URL/key and schema setup, account and submission features remain unavailable; guest favorites continue to use browser storage.

## How to Run in VS Code

1. Extract the ZIP archive and open the `karachi-real-estate-marketplace` folder in **VS Code**.
2. Install or enable the **Live Server** extension (`ritwickdey.LiveServer`).
3. Right-click `index.html` and select **Open with Live Server** (or simply double-click `index.html` in your browser—no Node.js or build step required).

## Key Features Included

- **Karachi-Exclusive Inventory**: 12 realistic properties across **DHA Karachi (Phases 6 & 8)**, **Clifton (Blocks 2 & 4)**, **Bahria Town Karachi (Precinct 10A)**, **PECHS**, **Gulshan-e-Iqbal**, **Scheme 33**, **North Nazimabad**, and **Malir Cantt**.
- **Tabbed Hero Search & Live Filtering**: Switch between **Buy**, **Rent**, and **Projects**, and filter dynamically by Karachi society, property type, PKR budget (Lakh/Crore), and area size (Sq. Yards / Marla / Kanal).
- **Persistent Favorites Shortlist**: Guest favorites persist in `localStorage`; signed-in users sync favorites to Supabase across devices and can view them on their dashboard.
- **User and Admin Dashboards**: Users see their saved listings and signed-in property submission statuses; admins can approve or reject all submitted properties, including anonymous submissions.
- **Interactive PKR Home Loan / Mortgage Calculator**: Adjust property price, down payment percentage, loan tenure (years), and annual KIBOR markup rate to compute monthly installments in PKR.
