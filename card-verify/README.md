# Card verification: Tinubu Again Movement Humanitarian (Kano)

Each of the 1,300 invitation cards has its own QR code (K0001–K1300). Scanning it opens this site; an admin
signs in, takes the bearer's name, phone and photo, and saves. Each LGA has a limit the super admin sets.

| Cards | Printed for |
|---|---|
| K0001–K0100 | State Chapter (limit 100) |
| K0101–K1200 | 25 per LGA, alphabetically: Ajingi K0101–K0125 … Wudil K1176–K1200 (limit 25 each) |
| K1201–K1300 | Reserve (limit 0: move a card to an LGA, or raise the Reserve limit, to use it) |

## Run
Needs **Node.js 22.13 or newer** (uses the built-in SQLite).

```bash
npm install --omit=dev
DATA_DIR=/path/to/data BASE_URL=https://tinubuagainmovement.com.ng SUPER_ADMIN_PASSWORD='choose-one' node server.js
```

Settings (environment variables):
- `BASE_URL`: the address printed in every QR code. **Fix it before printing**; it can't change afterwards.
- `DATA_DIR`: where the database, photos and card secret are kept (default `./data`).
- `SUPER_ADMIN_USERNAME` / `SUPER_ADMIN_PASSWORD`: used only on first start. Without a password, one is
  generated into `DATA_DIR/first-login.txt`.
- `CARD_SECRET`: optional; otherwise generated once into `DATA_DIR/card-secret.txt`.

**Back up `DATA_DIR`**, above all `card-secret.txt`: the printed QR codes are signed with it.

## Printing
Super admin → *Print cards* → choose cards, layout and width → *Save as PDF*. To print from higher-resolution
artwork, put it in `DATA_DIR/card-qr-side.jpg` (same layout as `public/img/card-qr-side.jpg`, white QR box empty).
