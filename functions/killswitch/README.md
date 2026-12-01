# Kill switch (budget)

Cloud Run function (CloudEvent, topic Pub/Sub `atlas-budget`). Saat `costAmount >= budgetAmount`:

1. Firestore `config/service` diset `{paused: true, paused_at, reason}` (dibaca API lewat `is_paused()`).
2. Subscription worker diubah dari push ke pull (`modify_push_config` dengan `PushConfig()` kosong), sehingga worker tidak dipanggil lagi.

Idempotent: kalau sudah `paused: true`, tidak melakukan apa-apa.

## Env vars
- `GCP_PROJECT`
- `FIRESTORE_DATABASE` — nama database Firestore (default `(default)`; deployment kita: `atlas-db`)
- `WORKER_SUBSCRIPTION` — path penuh `projects/<project>/subscriptions/<name>`

## Tes
```
uv run --with functions-framework --with google-cloud-firestore --with google-cloud-pubsub --with pytest pytest functions/killswitch -q
```

## Resume manual (detail menyusul di runbook)
1. Firestore: set `config/service.paused = false`.
2. Kembalikan push endpoint subscription worker (`gcloud pubsub subscriptions modify-push-config <sub> --push-endpoint=<URL worker> ...`).
