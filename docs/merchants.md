# Merchants (Phase 1)

Bank = card offer sponsor. Merchant = shop/brand where the customer redeems.

## Schema

- `merchants` — id, slug, display_name, status (`DRAFT|ACTIVE|HIDDEN|MERGED`), logo_url, logo_storage_key
- `merchant_aliases` — unique alias → merchant_id, source (`CATALOG|SCRAPE|MANUAL|USER_CLAIM`)
- `banks` — code PK, name, logo_url (card badge fallback)
- `offers.merchant_id` — nullable FK (keeps `merchant_name` / `raw_offer` as evidence)

Migration: `010_merchants.sql`. Public grants: `backend-api/database/security/006_grant_merchants_banks_select.sql`.

## Admin API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/merchants` | List entities |
| POST | `/api/merchants` | Create |
| GET/PATCH | `/api/merchants/:id` | Detail / update |
| POST | `/api/merchants/:id/logo` | Multipart logo upload |
| POST/DELETE | `/api/merchants/:id/aliases` | Alias CRUD |
| GET | `/api/merchants/unlinked` | Published names with null `merchant_id` |
| POST | `/api/merchants/seed` | Catalog + published-name seed |
| POST | `/api/merchants/link-offers` | Conservative link rules |
| GET | `/api/bank-logos` | Bank logo metadata |
| POST | `/api/bank-logos/:code/logo` | Upload bank logo |

## Linking rules

1. Exact alias / display_name (case-insensitive) → link when unique  
2. Normalized key (case, punctuation, `&`) → link only if exactly one merchant matches  
3. Else leave null (Unlinked queue)

## Consumer badge priority (web)

```ts
BADGE_PRIORITY = ['product_brand', 'merchant', 'bank']
```

Stage 1 cards show one mark: merchant logo → bank logo/monogram → generic.

## Seed

```bash
npx ts-node -r tsconfig-paths/register scripts/seed-merchants-and-bank-logos.ts
# or --skip-logos
```
