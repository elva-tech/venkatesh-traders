# Venkatesh Traders

Combined source repository for the Venkatesh Traders customer mobile app and admin portal.

## Projects

- `admin-portal/` — Vite/React admin web application and its Supabase migrations.
- `mobile-app/` — Expo/React Native customer app, Supabase Edge Functions, and migrations.

Each project has its own package manifest and setup documentation. Copy the relevant `.env.example` to a local `.env` and enter environment-specific values outside version control before running either app. Never commit real API keys, passwords, service-role keys, or production secrets.

Generated build folders, local dependencies, Supabase CLI state, local environment files, and customer-data exports are excluded.
