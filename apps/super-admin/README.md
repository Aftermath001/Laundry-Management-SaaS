# LaundryFlow Platform Admin

Dedicated control-plane interface for authorized LaundryFlow platform administrators.

## Setup

1. Copy `.env.example` to `.env`.
2. Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_API_BASE_URL`.
3. Install dependencies with `bun install`.
4. Start the app with `bun run dev` (default port: 8082).

The signed-in user must exist in `public.platform_admins`. The UI checks the server-resolved role through `/api/v1/auth/me`; all platform data is loaded from protected platform-admin API endpoints.

Configure the API's `SUPER_ADMIN_URL` to the deployed admin app origin so the API CORS policy permits the browser request.
