[Architecture index](README.md)

# Sheltüh architecture

One Next.js app (hosted on Vercel), backed by Supabase (Postgres plus Auth),
with Stripe Connect for payments. There's no separate backend service:
the API is this app's own route handlers under `app/api/`.

```
Browser ── Supabase Auth (sign-up, sign-in, sessions)
   │            └──▶ Google / Apple (full-page redirects only, PKCE)
   │
   │  fetch /api/*  + Authorization: Bearer <Supabase access token>
   ▼
Next.js route handlers (app/api/** → lib/server/handlers/*)
   │  verify token with Supabase Auth · authorise · validate
   ├──▶ Postgres (Supabase), via DATABASE_URL
   ├──▶ Google Places API (New) (the organiser's venue search; key in a header)
   └──▶ Stripe (Connect accounts, embedded Checkout Sessions)
                      │
Stripe ──webhook──▶ /api/stripe/webhook
```

The one place the browser talks to Stripe directly is the payment page,
`/checkout/pay`: Stripe.js mounts Stripe's embedded Checkout form there (an
iframe served by Stripe), with the publishable key
`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (see "Payment flow").

