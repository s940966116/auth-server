# auth-server

Star 的身分驗證服務（IdP）後端。負責驗證帳密、維持登入 session，並依 OpenID Connect（OIDC）授權碼流程核發 token，所有 client 一律強制 PKCE（S256）。登入畫面是另一個專案 `../login`。

服務本身不存狀態：session、token、互動紀錄都存在資料庫裡。

## 技術

- Node.js、TypeScript、Express 5
- [`oidc-provider`](https://github.com/panva/node-oidc-provider)：處理 OIDC 協定
- PostgreSQL 17（在 Docker 裡執行）與 Prisma 7
- Argon2id（`@node-rs/argon2`）：密碼雜湊
- `helmet`、`express-rate-limit`、`zod`
- Vitest、supertest、`openid-client`：測試

## 需要先裝好

- Node.js 22.9 以上（`npm run dev` 用到 `--env-file-if-exists`）
- Docker（Docker Desktop 或 Rancher Desktop 都可以，只要能執行 `docker` 指令）

## 第一次設定

```bash
npm install                 # 會一併執行 prisma generate
cp .env.example .env
npm run keys:generate       # 產生 .keys/jwks.json，並印出一行 COOKIE_KEYS=...
```

打開 `.env`，修改兩個值：

- `COOKIE_KEYS`：換成 `keys:generate` 印出來的那一行
- `DEV_CLIENT_SECRET`：換成一串夠長的隨機字串（例如 `node -e "console.log(crypto.randomBytes(32).toString('base64url'))"` 的輸出）

接著建立資料庫和示範帳號：

```bash
npm run db:up                    # 用 docker run 啟動 Postgres，等它可以連線
npm run db:migrate               # 套用 migration 到開發用資料庫
npm run user:create -- --demo    # 建立 demo@star.dev / Password123!
```

建立其他帳號：

```bash
npm run user:create -- <email> <password> <displayName>
```

## 日常啟動

```bash
npm run db:up    # 容器已存在時會直接啟動它
npm run dev      # 監看檔案變更，跑在 http://localhost:3000
```

auth-server 不直接面對瀏覽器。瀏覽器開的是 `login` 的 Vite 開發伺服器（`http://localhost:5173`），由它把 `/api` 和 `/oidc` 代理到 3000 埠。這樣瀏覽器只會看到一個網域，session cookie 才能正常運作。

停掉資料庫：

```bash
npm run db:down  # 移除容器，資料保留在 volume auth-server_postgres-data 裡
```

要清掉所有資料，重新開始：

```bash
npm run db:down
docker volume rm auth-server_postgres-data
```

## 測試用 client

`dev-client/` 是只在開發時使用的 OIDC client，跑在 `http://localhost:4000`，用來從 client 的角度走一遍登入流程、示範 SSO。它的 client id 是 `dev-client`，密鑰就是 `.env` 裡的 `DEV_CLIENT_SECRET`。

```bash
npm run dev:client
```

需要 auth-server 和 `login` 的 Vite 開發伺服器都在執行，因為它是透過 `ISSUER`（`http://localhost:5173/oidc`）連到 auth-server 的。auth-server 連不上時，按「登入」會顯示「無法連線到 auth-server」。

| 路徑 | 說明 |
|---|---|
| `GET /` | 未登入時顯示「登入」連結；登入後顯示 ID token 的欄位和 userinfo 的內容 |
| `GET /login` | 產生 `state`、`nonce` 和 PKCE verifier，導到授權端點 |
| `GET /callback` | 檢查 `state`，用 code 加 verifier 換 token，再呼叫 userinfo |
| `POST /logout-local` | 「只登出這個 app」：只清掉 client 自己的 session，IdP 的 session 還在 |
| `POST /logout` | 「完全登出」：導到 `/oidc/session/end`，IdP 的 session 也一起結束 |

示範 SSO：登入後按「只登出這個 app」，再按「登入」，會直接回到已登入的畫面，不用再輸入帳密。改按「完全登出」之後再登入，就要重新輸入帳密。

session 存在記憶體裡，重啟就會清掉。它允許非 HTTPS 的 issuer，只能用在本機開發。

## 測試

測試用另一個資料庫 `star_auth_test`，資料庫第一次建立時會一併建好它（`docker/init.sql`）。

```bash
npm run db:up
npm run db:migrate:test   # 第一次，以及每次新增 migration 之後
npm test
```

型別檢查：

```bash
npm run build
```

## 端點

| 路徑 | 說明 |
|---|---|
| `/oidc/.well-known/openid-configuration` | OIDC discovery |
| `/oidc/auth` | 授權端點，client 把瀏覽器導來這裡 |
| `/oidc/token` | 用授權碼加 `code_verifier` 換 token |
| `/oidc/me` | userinfo，用 access token 取得 `email`、`name` |
| `/oidc/jwks` | 簽章公鑰 |
| `/oidc/session/end` | 登出（RP-initiated logout） |
| `GET /api/health` | 健康檢查，會確認資料庫連得上 |
| `GET /api/start` | 導到預設 app 的「開始登入」網址 |
| `GET /api/interaction/:id` | 取得這次登入的 client 顯示名稱 `{ clientName }` |
| `POST /api/interaction/:id/login` | 送出 `{ email, password, rememberMe }`，成功回 `{ redirectTo }` |

`POST /api/interaction/:id/login` 的失敗回應：

| 狀態碼 | 內容 | 情況 |
|---|---|---|
| `401` | `{ error: "INVALID_CREDENTIALS" }` | 帳號不存在、密碼錯誤、帳號被鎖都回這個 |
| `404` | `{ error: "INTERACTION_NOT_FOUND" }` | 互動不存在、已過期，或瀏覽器沒帶互動 cookie |
| `429` | `{ error: "RATE_LIMITED" }` | 嘗試太頻繁（依 IP 計算） |
| `400` | `{ error: "INVALID_REQUEST" }` | 格式不對 |

Client 清單寫在 `src/oidc/clients.ts`，目前只有測試用 client `dev-client`（`http://localhost:4000`）。

## 環境變數

| 名稱 | 必填 | 預設值 | 說明 |
|---|---|---|---|
| `NODE_ENV` | | `development` | `development`、`test` 或 `production`；`production` 時 cookie 會加上 `Secure` |
| `PORT` | | `3000` | 監聽的埠號 |
| `ISSUER` | ✔ | | IdP 對外的網址，開發時是 `http://localhost:5173/oidc` |
| `DATABASE_URL` | ✔ | | PostgreSQL 連線字串 |
| `COOKIE_KEYS` | ✔ | | 簽 cookie 的金鑰，每把至少 32 字元，用逗號分隔，第一把用來簽新 cookie |
| `JWKS_FILE` | | `.keys/jwks.json` | 簽章金鑰檔的路徑 |
| `DEV_CLIENT_SECRET` | ✔ | | 測試用 client 的密鑰 |
| `LOGIN_RATE_LIMIT_PER_MINUTE` | | `10` | 登入端點每個 IP 每分鐘最多可以試幾次 |

`.env` 和 `.keys/` 都不進版控。

## 登入流程

1. Client 把瀏覽器導到 `/oidc/auth`，帶著 `code_challenge`（PKCE）。
2. `oidc-provider` 發現沒有 session，建立一筆互動紀錄，把瀏覽器導到 `/login?interaction=<id>`。
3. `login` 畫面呼叫 `GET /api/interaction/<id>`，取得 client 的顯示名稱。
4. 使用者送出帳密，`login` 呼叫 `POST /api/interaction/<id>/login`。
5. 驗證成功後，auth-server 通知 `oidc-provider` 互動完成，回傳下一步的網址，`login` 把瀏覽器導過去。
6. `oidc-provider` 建立 session cookie，把瀏覽器帶著一次性的 code 導回 client。
7. Client 的後端用 code 加上 `code_verifier` 向 `/oidc/token` 換 token。

已經登入過的瀏覽器再走一次時，第 2 步會發現 session 還在，直接跳到第 6 步（SSO）。

所有 client 都是 Star 自己的 app，所以不顯示「是否同意授權」的畫面，一律自動同意。

## 帳號安全

- 連續登入失敗 5 次，鎖定 5 分鐘。登入成功時失敗次數歸零。
- 鎖定期間的嘗試不計數，也不延長鎖定時間。
- 帳號不存在時也會做一次等量的雜湊運算，讓回應時間一致。
- 勾選「記住我」時 session 保留 14 天；沒勾時關閉瀏覽器就失效。
