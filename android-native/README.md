# Voltes Native Android Rewrite

This branch is the native Android implementation of Voltes. The existing GitHub Pages PWA on `main` remains the production web app and must not be disrupted by Android work.

## Product and architecture decisions

- Native UI: Kotlin + Jetpack Compose; no WebView wrapper and no embedded PWA.
- Backend remains the existing Supabase project. Existing tables, RPCs, Edge Functions, member identities, sessions, rides, service records, rewards and historical data are preserved.
- Android app is a first-class client of the existing backend. Never embed a Supabase service-role key, Admin PIN, or other server secret in the APK.
- Health Connect is integrated directly into Voltes as the Activity area. The separate Activity APK is not a runtime dependency.
- Keep the PWA on `main` working for other members. Native Android work happens on this branch until feature parity, migration checks and device testing pass.
- Do not change production schema or Edge Functions merely to make the Android client easier. Reuse existing contracts first; any required backend changes must be additive, reviewed, migrated and tested.

## Native modules

1. **Foundation** — Gradle project, Compose design system, navigation, configuration, secure local storage, networking and error handling.
2. **Identity and profiles** — existing member registration/login/session validation, profile/avatar, member directory and account settings.
3. **Rides** — ride feed, ride details, joining/cancelling, ride creation/admin workflows, history and official ride handling.
4. **GPS and route tracking** — runtime permissions, foreground location service, route recording, distance/time/speed, lifecycle recovery and explicit consent.
5. **Cycling statistics** — member totals, ride history and existing reward calculations.
6. **Bikes and maintenance** — bike details, tyre pressures, service history, planned maintenance and secure member-scoped mutations.
7. **Groups and social features** — group rides, group rewards, photos and existing game/catalog features.
8. **Weather and notifications** — weather warnings, rain alerts, ride notifications, user preferences and Android push delivery.
9. **Activity / Health Connect** — permissions, steps and supported health records, cycling-session import, private local history, background sync and idempotent reward crediting.
10. **Admin and resilience** — admin authentication, ride/member management, backups/restore, keep-alive status and operational warnings.

## Delivery sequence

- Phase 0: inventory every PWA screen, action, backend request, database contract and test. Create a traceability matrix before feature implementation.
- Phase 1: native project foundation and design system.
- Phase 2: identity, profiles and member directory.
- Phase 3: rides, participation, history and admin ride workflows.
- Phase 4: GPS tracking and statistics.
- Phase 5: bike/service features, groups, rewards, weather and notifications.
- Phase 6: Activity / Health Connect integration.
- Phase 7: regression, security, migration and real-device acceptance tests; publish a signed APK for user testing.

## Acceptance rules

- No production PWA regression; no destructive database changes.
- Every existing user-facing feature must be mapped to a native screen/action or explicitly documented as deferred before release.
- Member authentication and authorization must continue to be enforced server-side. A selected display name is not proof of identity.
- Reward writes must be idempotent; retries and repeated syncs must not award duplicate coins.
- GPS tracking must use an Android foreground service with clear persistent notification and proper runtime permission handling.
- Health Connect permissions must be requested in context and checked at runtime. Missing permissions must lead to the relevant permission flow, not a misleading “go to profile” message.
- Background sync is best-effort under Android scheduling constraints; show the last successful sync and actionable error state.
- Run the existing PWA regression tests unchanged where applicable, and add native tests for each implemented module.
- Do not call a phase complete until code review, automated checks and the required device test pass.

## Existing PWA baseline

The source of truth for feature behavior is the current `main` branch, especially `README.md`, `app.js`, `style.css`, `supabase/functions/`, `supabase/migrations/` and `tests/`. Recheck these files before implementing each module; this document is a plan, not a replacement for the source contracts.
