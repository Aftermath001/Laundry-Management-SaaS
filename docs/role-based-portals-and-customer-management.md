# LaundryFlow role-based portals

## Applications

| Application | Path | Intended users | Local port |
|---|---|---|---:|
| API | `apps/api` | All authenticated application clients | 3000 |
| Business portal | `apps/business-portal` | Owners, admins, branch managers and staff | 8080 |
| Platform admin | `apps/super-admin` | Platform administrators only | 8082 |

Customers remain notification recipients in the current product scope. Their order-ready/collection updates are sent through WhatsApp; a customer login portal is not introduced without a verified customer-account linking and phone-authentication flow.

## Business roles

- **Owner:** business-wide access, including branches, team, services, customers, orders and finances.
- **Admin:** business-wide operational administration, except ownership/platform controls.
- **Manager:** dashboard, orders, payments and customer directory, restricted by database row-level security to assigned branches.
- **Staff:** order operations and read-only customer lookup, restricted to assigned branches.

The business portal filters navigation by the role returned by `GET /api/v1/auth/me`. This is a usability layer only. API membership checks and Supabase RLS remain authoritative.

## Platform administrators

Platform administrators are identified by `public.platform_admins`. They use the dedicated `apps/super-admin` app. Its overview and business list are served by:

- `GET /api/v1/platform-admin/overview`
- `GET /api/v1/platform-admin/businesses`

Both endpoints independently verify platform-admin membership. Platform administrators have read-only cross-tenant access for support and oversight.

## Customer management

Migration `013_customer_access_and_profile_integrity.sql` updates customer visibility policies and preserves manually edited customer profiles when a new order is created for an existing phone number.

Business endpoints:

- `GET /api/v1/businesses/:businessId/customers`
- `GET /api/v1/businesses/:businessId/customers/:customerId`
- `POST /api/v1/businesses/:businessId/customers` (owner/admin)
- `PATCH /api/v1/businesses/:businessId/customers/:customerId` (owner/admin)

Customer account metrics are calculated from visible orders and completed payment records. `lifetime_spending` is completed payments, not order value. Outstanding balance excludes cancelled orders and subtracts completed payments per order.

## Local platform-admin setup

1. From `apps/super-admin`, copy `.env.example` to `.env`.
2. Set the Supabase project URL, publishable/anon key and API base URL.
3. Set API environment variable `SUPER_ADMIN_URL=http://localhost:8082`.
4. Set business portal environment variable `VITE_SUPER_ADMIN_URL=http://localhost:8082`.
5. Install dependencies and start the app from `apps/super-admin`.

The signed-in account must already be provisioned in `public.platform_admins`; this application does not grant itself administrator privileges.
