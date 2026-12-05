# Native Android push notifications (Firebase Cloud Messaging)

This change adds the native FCM device-registration endpoint and routes the existing Voltes ride and Keep Alive push events to Android devices. It does not replace the existing browser Web Push flow.

## Android Firebase project

1. Create a Firebase project in the [Firebase Console](https://console.firebase.google.com/).
2. Register an Android app with the exact application ID: `gr.seemsfunny.applications.native`.
3. Download `google-services.json` and place it in the Android repository at `app/google-services.json` (app module root). Do not rename the file.
4. Enable the Firebase Cloud Messaging API for the project.
5. The Android Gradle setup already includes Google Services plugin 4.6.0 and Firebase BoM 35.2.0. It only applies the Google Services plugin when the JSON file exists, so PR builds without project credentials still compile.

Official setup: https://firebase.google.com/docs/android/setup

## Backend service account

Create a dedicated Google Cloud service account for server-side message delivery. Grant it only the **Firebase Cloud Messaging API Admin** role (`roles/firebasecloudmessaging.admin`) on the Firebase project. Generate a JSON key for that service account and store it as the Supabase Edge Function secret named `FIREBASE_SERVICE_ACCOUNT`.

- Never commit the service-account JSON to GitHub.
- Never put its private key in the Android app or send it in chat.
- The backend uses the short-lived OAuth access-token flow and the FCM HTTP v1 API.

Official authorization guide: https://firebase.google.com/docs/cloud-messaging/send/v1-api

## Supabase deployment gates

Before native delivery can work:
1. Apply `supabase/migrations/20261205070000_voltes_fcm_devices.sql`.
2. Deploy `voltes-fcm` and the updated `voltes-push` functions.
3. Set the `FIREBASE_SERVICE_ACCOUNT` Edge Function secret.
4. Confirm the existing push cron invokes the updated `voltes-push` dispatch action.

The migration creates a service-role-only device registry. The app creates a random per-install device credential and stores it encrypted with Android Keystore; only its SHA-256 hash is stored in the database. FCM registration tokens are stored server-side and are never embedded in the APK.

## Verification

Test on a physical Android device with Google Play services:
- first token registration and token refresh;
- notification permission on Android 13+;
- new scheduled ride push;
- Admin Keep Alive alert;
- invalid/rotated FCM token cleanup;
- app update without losing the installation identity.

A successful CI build alone does not prove delivery. Keep this integration marked pending until the end-to-end device test succeeds.
