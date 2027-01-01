/// <reference types="expo/types" />

declare namespace NodeJS {
  interface ProcessEnv {
    EXPO_PUBLIC_API_ORIGIN?: string;
    EXPO_PUBLIC_SUPABASE_URL?: string;
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
    EXPO_PUBLIC_AUTH_PROVIDERS?: string;
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?: string;
    EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?: string;
    EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID?: string;
    EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY?: string;
    EXPO_PUBLIC_META_APP_ID?: string;
    EXPO_PUBLIC_EVENT_CHAT?: string;
    EXPO_PUBLIC_EVENT_ALBUM?: string;
    EAS_BUILD_PROFILE?: string;
    APP_PROFILE?: string;
  }
}
