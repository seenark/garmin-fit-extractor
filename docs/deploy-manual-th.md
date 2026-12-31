# คู่มือ deploy Runner’s Garage

Deploy ทำจากเครื่องผู้ดูแล (Mac) ด้วย `scripts/deploy.sh` เพราะ GitHub เข้าถึง server ไม่ได้. Image ถูก build และ push โดย CI; server ทำแค่ pull แล้วรัน

## ภาพรวม

- pull request → CI (`.github/workflows/ci.yml`) รันเทสต์; merge เข้า `main` → workflow Main (`.github/workflows/main.yml`) build และ push `hadesgod/garmin-fit-extractor:main-<full sha>` (และ `main-<short sha>`) ขึ้น Docker Hub
- Server: `ssh local-ubuntu-server`, repo ที่ `/home/codesook/garmin-fit-extractor-repo`, Compose project `garmin-fit-extractor`, `.env` อยู่ใน repo นั้น (ไม่ commit)
- Cloudflare Tunnel (systemd, จัดการจากระยะไกล) ส่ง `https://runner-garage.codesook.dev` ไปที่ `http://localhost:8100`
- Google callback ต้องเป็น `https://runner-garage.codesook.dev/api/v1/auth/callback` ตรงทุกตัวอักษร และตรงกับ `GARMIN_FIT_GOOGLE_REDIRECT_URI` ใน `.env`

## สิ่งที่ต้องมีบนเครื่องผู้ดูแล

`git`, `gh` (login แล้ว), `docker` (มี buildx), `curl`, และ ssh เข้า `local-ubuntu-server` ได้

## Deploy

```sh
scripts/deploy.sh          # origin/main ล่าสุด
scripts/deploy.sh <sha>    # commit ที่ระบุ (ต้องเคยผ่าน workflow Main บน main)
```

สคริปต์ทำตามลำดับ และหยุดทันทีเมื่อขั้นใดล้มเหลว:

1. หา full SHA, รอ workflow Main (`gh run watch --exit-status`), ตรวจว่า job `image` สำเร็จ และ tag `main-<sha>` มีบน Docker Hub
2. บน server: ปฏิเสธถ้า working tree ไม่สะอาด แล้ว `git fetch` + `git checkout --detach <sha>`
3. บันทึก image ที่รันอยู่ (ใช้ rollback)
4. mirror ไฟล์ของ Race Entry และภาพปกจาก RustFS ไปที่ `backups/race-files/` พร้อมลบไฟล์ที่ถูกลบในแอปออกจากสำเนา, แล้ว `pg_dump -Fc` ไปที่ `backups/pg-<UTC>-<short sha>.dump` (chmod 600; หยุดถ้าไฟล์ว่าง), แล้ว mirror อีกรอบโดยไม่ลบ (ข้าม mirror ถ้ายังไม่ได้ตั้งค่า หรือ service `rustfs` ยังไม่รัน)
5. `GARMIN_FIT_TAG=main-<sha>` (ตั้งใน environment ของคำสั่ง ไม่แก้ `.env`) แล้ว `docker compose pull garmin-fit-extractor && docker compose up -d`
6. poll `/healthz` ทั้งผ่าน public URL และ `localhost:8100` ไม่เกิน ~90 วินาที แล้วตรวจ `GET /` ได้ 200 และเป็น HTML
7. ตรวจ production ด้วยบัญชีทดสอบ (`scripts/check-production.sh`)
8. ลบ dump จากการ deploy ให้เหลือ 3 ชุดล่าสุด พร้อม `.env` ที่คู่กัน (ลบไม่สำเร็จจะเตือน แต่ deploy ยังนับว่าสำเร็จ) ถ้าขั้นก่อนหน้าล้มเหลวจะไม่ลบอะไร
9. สรุป sha, image และไฟล์ dump

รันซ้ำด้วย sha เดิมได้: ผลลัพธ์ลงที่สถานะเดียวกัน (เพิ่มไฟล์ dump ใหม่ และชุดที่เก่าเกิน 3 ชุดล่าสุดถูกลบ)

หมายเหตุ: `.env` ยังมี `GARMIN_FIT_TAG` ของตัวเอง; ค่าที่สคริปต์ export มีผลเหนือกว่าเฉพาะตอน deploy. การรัน `docker compose up` ด้วยมือหลังจากนั้นจะใช้ tag ใน `.env` ดังนั้นแก้ `.env` ให้ตรงกับ tag ที่ต้องการถ้าจะรันเอง

## Rollback

ถ้า health check ไม่ผ่าน สคริปต์ `docker compose up -d` ด้วย image เดิมที่บันทึกไว้ แล้ว exit non-zero พร้อมพิมพ์ path ของ dump.

Schema migration ของเวอร์ชันใหม่อาจรันไปแล้วก่อน health ล้ม และ image เก่าอาจทำงานกับ schema ใหม่ไม่ได้. กรณีนั้นให้กู้ข้อมูลจาก dump:

```sh
ssh local-ubuntu-server
cd /home/codesook/garmin-fit-extractor-repo
docker compose stop garmin-fit-extractor
docker compose exec -T postgres sh -c 'pg_restore --clean --if-exists -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < backups/pg-<...>.dump
docker compose up -d garmin-fit-extractor
```

## PostgreSQL

- ข้อมูลอยู่ที่ bind mount `./db-data` ห้ามใช้ `docker compose down -v` หรือลบ `db-data` กับ stack ที่มีข้อมูล
- พอร์ต 5432 bind ที่ `127.0.0.1` เท่านั้น (เข้าจากภายนอกเครื่องไม่ได้)
- `backups/` ถูก gitignore; `scripts/deploy.sh` เก็บ `pg-<UTC>-<short sha>.dump` แค่ 3 ชุดล่าสุด ถ้า deploy หลายครั้งในวันเดียว ทั้ง 3 ชุดอาจมาจากวันนั้น dump ที่ต้องเก็บนานกว่านั้นให้ตั้งชื่อแบบอื่น เช่น `pg-<UTC>-pre-<เรื่อง>.dump` ซึ่งสคริปต์ไม่ลบ และเก็บสำเนานอกเครื่องสำหรับข้อมูลสำคัญ

## ไฟล์ของ Race Entry และภาพปก (RustFS)

Compose มี service `rustfs` (`rustfs/rustfs:1.0.7`) ของแอปนี้โดยเฉพาะ ไม่เปิดพอร์ตออกนอกเครือข่าย `intranet` ข้อมูลอยู่ที่ bind mount `./race-files` ข้าง `./db-data` (service `rustfs-init` ตั้งเจ้าของโฟลเดอร์เป็น uid 10001 ให้เองทุกครั้งที่ `up`) ฐานข้อมูลเก็บแค่เจ้าของ ขนาด และสิทธิ์ ตัวไฟล์อยู่ที่นี่

### ตั้งค่าและเริ่มครั้งแรก

ใส่ใน `.env` บน server **ก่อน** deploy ครั้งแรกที่มีฟีเจอร์นี้:

```dotenv
GARMIN_FIT_S3_ENDPOINT=http://rustfs:9000
GARMIN_FIT_S3_ACCESS_KEY=REPLACE_WITH_openssl_rand_-hex_12
GARMIN_FIT_S3_SECRET_KEY=REPLACE_WITH_openssl_rand_-hex_24
# ไม่บังคับ
GARMIN_FIT_S3_BUCKET=race-files
GARMIN_FIT_RACE_FILES_MAX_GB=20
```

- สามตัวแรกต้องตั้งครบหรือเว้นว่างทั้งหมด ตั้งบางตัวแอปจะไม่เริ่ม
- ถ้าเว้นว่าง: `rustfs` อยู่เฉย ๆ คำขอเกี่ยวกับไฟล์ตอบ 503 ส่วนอื่นของแอปใช้งานได้ครบ
- แอปสร้าง bucket เองตอนเริ่ม และลองใหม่จนกว่า `rustfs` จะตอบ แอปเริ่มได้แม้ `rustfs` ล่ม
- `GARMIN_FIT_RACE_FILES_MAX_GB` คือเพดานรวมของทั้งแอป (ค่าเริ่มต้น 20) เพราะใช้ดิสก์ลูกเดียวกับ PostgreSQL และสำเนาใน `backups/race-files` ใช้พื้นที่เท่ากันอีกหนึ่งชุด

ตรวจ: `docker compose ps rustfs` ต้องเป็น `healthy` และ `docker compose logs garmin-fit-extractor` ต้องไม่มี `could not create the race file bucket` ค้างอยู่

### สำรอง

`scripts/deploy.sh` mirror ไฟล์ไปที่ `backups/race-files/` สองรอบ คร่อมการ dump ฐานข้อมูล รอบแรก (ก่อน dump) ลบไฟล์ที่ถูกลบในแอปออกจากสำเนาด้วย รอบหลัง dump เพิ่มอย่างเดียว ไฟล์ทุกไฟล์ที่ dump อ้างถึงจึงอยู่ในสำเนา แม้ถูกเพิ่มหรือลบระหว่าง deploy มีสำเนาชุดเดียว อัปเดตทับ จึงคู่กับ dump **ล่าสุด** เท่านั้น สำเนาอยู่บนดิสก์ลูกเดียวกัน ไม่ป้องกันดิสก์เสีย

### กู้พร้อมกับ dump

หยุดแอปก่อน (ไม่อย่างนั้นแอปจะกวาดไฟล์ที่ฐานข้อมูลยังไม่รู้จัก) กู้ฐานข้อมูลตามหัวข้อ Rollback แล้วคัดลอกไฟล์กลับ ก่อนเริ่มแอป:

```sh
docker compose stop garmin-fit-extractor
# pg_restore จาก dump (ดูหัวข้อ Rollback)
docker compose up -d rustfs
docker compose run --rm -T --no-deps --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD/backups/race-files:/backup:ro" \
  --entrypoint sh rustfs -c 'rc alias set app http://rustfs:9000 "$RUSTFS_ACCESS_KEY" "$RUSTFS_SECRET_KEY" >/dev/null \
    && { rc bucket create "app/$RACE_FILES_BUCKET" || true; } \
    && rc mirror --overwrite /backup/ "app/$RACE_FILES_BUCKET/"'
docker compose up -d garmin-fit-extractor
```

ถ้ากู้จาก dump ที่เก่ากว่าสำเนาไฟล์ บางแถวอาจชี้ไปยังไฟล์ที่ถูกลบจากสำเนาแล้ว ไฟล์เหล่านั้นจะเปิดไม่ได้ (404) และลบรายการออกจากแอปได้ตามปกติ ห้ามลบ `race-files` กับ stack ที่มีข้อมูล

## ตั้งค่า `.env` บน server (ครั้งแรก)

```dotenv
POSTGRES_DB=garmin_fit_extractor
POSTGRES_USER=garmin_fit_extractor
POSTGRES_PASSWORD=REPLACE_WITH_URL_SAFE_PASSWORD
DATABASE_URL=postgresql://garmin_fit_extractor:REPLACE_WITH_URL_SAFE_PASSWORD@postgres:5432/garmin_fit_extractor
GARMIN_FIT_APP_ORIGIN=https://runner-garage.codesook.dev
GARMIN_FIT_IMAGE=hadesgod/garmin-fit-extractor
GARMIN_FIT_TAG=latest
GARMIN_FIT_PORT=8100
GARMIN_FIT_GOOGLE_CLIENT_ID=REPLACE_WITH_GOOGLE_CLIENT_ID
GARMIN_FIT_GOOGLE_CLIENT_SECRET=REPLACE_WITH_GOOGLE_CLIENT_SECRET
GARMIN_FIT_GOOGLE_REDIRECT_URI=https://runner-garage.codesook.dev/api/v1/auth/callback
GARMIN_FIT_KEY_ENCRYPTION_KEY=REPLACE_WITH_OPENSSL_RAND_BASE64_32
RUST_LOG=info
```

`GARMIN_FIT_KEY_ENCRYPTION_KEY` ใช้เข้ารหัส Garmin Personal API key ของผู้ใช้ในฐานข้อมูล สร้างบน server ด้วย `openssl rand -base64 32` (ต้องได้ 32 ไบต์หลังถอด base64) แล้วใส่ใน `.env` โดยไม่แสดงค่าออกมา ถ้าไม่ตั้งค่า endpoint ของ Garmin จะตอบ 503 และส่วนอื่นของแอปยังใช้งานได้ ห้ามเปลี่ยนหรือทำค่านี้หาย: key ที่บันทึกไว้จะถอดรหัสไม่ได้และผู้ใช้ต้องใส่ใหม่ `GARMIN_FIT_GARMIN_BASE_URL` เป็นค่าเสริมสำหรับทดสอบ (ค่าเริ่มต้นคือ host จริงของ Garmin)

`chmod 600 .env` และอย่า commit หรือแปะค่าจริงใน issue/chat

## Cloudflare Tunnel

Tunnel ถูกจัดการจากระยะไกล (Cloudflare dashboard): hostname `runner-garage.codesook.dev` → `http://localhost:8100`. ตรวจสถานะด้วย `systemctl status cloudflared` บน server

## พอร์ตและ IP ของ client (admin)

- compose เปิดแอปที่ `127.0.0.1:${GARMIN_FIT_PORT:-8100}` เท่านั้น เข้าจากภายนอกผ่าน cloudflared บน host ตรง `http://localhost:8100` ไม่ต้องแก้เครือข่าย `docker compose up -d` จะสร้าง container ใหม่ให้เอง
- ล็อกอิน admin ผิดนับตาม IP ใน `CF-Connecting-IP` เมื่อ peer อยู่ใน `GARMIN_FIT_TRUSTED_PROXIES` ค่าเริ่มต้น (เว้นว่าง) คือ loopback + ช่วง private ซึ่งครอบคลุม gateway ของ `intranet` (`192.168.16.1`) ถ้าต้องการเข้มกว่านี้ ตั้งเช่น `GARMIN_FIT_TRUSTED_PROXIES=192.168.16.1/32,127.0.0.1/32`
- ตั้ง `GARMIN_FIT_APP_ORIGIN=https://runner-garage.codesook.dev` เพื่อให้ cookie admin เป็น `__Host-` และ POST ของ admin ผ่านการตรวจ origin
- หลัง deploy ตรวจ log/ตาราง `admin_login_attempts` ว่า IP ที่ถูกนับเป็น IP จริงของ client ไม่ใช่ `192.168.16.1`

## แผนที่ (Map Context)

Map Context วาดถนนและอาคารจางๆ ไว้หลัง Route Shape บน Share Card โดยใช้ไฟล์ PMTiles ของประเทศไทยที่ host เอง (ข้อมูล OpenStreetMap ผ่าน Protomaps) ไม่เรียกบริการแผนที่ภายนอกตอนผู้ใช้เปิดหน้า

### สร้างไฟล์บนเครื่องผู้ดูแล (Mac)

```bash
scripts/build-map-tiles.sh            # ได้ map-data/thailand.pmtiles
```

สคริปต์ติดตั้ง `pmtiles` (go-pmtiles) เองถ้ายังไม่มี หา build รายวันล่าสุดของ Protomaps (`https://build.protomaps.com/YYYYMMDD.pmtiles`) แล้วตัดเฉพาะประเทศไทย (bbox `97.3,5.6,105.7,20.5`, zoom สูงสุด 15) เขียนลงไฟล์ชั่วคราวก่อนย้ายเข้าที่ จึงรันซ้ำได้และไม่ทิ้งไฟล์เสียครึ่งๆ กลางๆ
ขนาดที่วัดจริง: 846 MiB (887,472,646 ไบต์ จาก build 20261206) ใช้เวลาตั้งแต่ราว 1 นาทีถึง 32 นาทีตามความเร็วเน็ต

### ส่งขึ้น server

```bash
ssh local-ubuntu-server 'mkdir -p /home/codesook/garmin-fit-extractor-repo/map-data'
rsync -avP map-data/thailand.pmtiles \
  local-ubuntu-server:/home/codesook/garmin-fit-extractor-repo/map-data/thailand.pmtiles
```

rsync เขียนไฟล์ชั่วคราวแล้วค่อย rename ทับ (อย่าใส่ `--inplace`) ระหว่างส่งผู้ใช้จึงยังได้ไฟล์เดิมที่สมบูรณ์ API เปิดไฟล์ใหม่ทุก request จึงเห็นไฟล์ใหม่ทันทีโดยไม่ต้อง restart

compose mount `./map-data` เป็น `/app/map` แบบอ่านอย่างเดียว (เปลี่ยนที่ได้ด้วย `GARMIN_FIT_MAP_DIR`) และตั้ง `GARMIN_FIT_MAP_TILES=/app/map/thailand.pmtiles` ให้อัตโนมัติ ครั้งแรกต้องรัน `docker compose up -d` หนึ่งครั้งเพื่อให้ volume ถูก mount (`scripts/deploy.sh` ทำให้อยู่แล้ว)

### อัปเดตรายเดือน

รัน `scripts/build-map-tiles.sh` ใหม่ แล้ว rsync ขึ้น server ตามเดิม (ไฟล์เดิมถูกแทนที่) ข้อมูลถนนและอาคารเปลี่ยนช้า เดือนละครั้งพอ

### ถ้าไม่มีไฟล์

แอปเริ่มทำงานได้ตามปกติ Map Context ในหน้า Share Card แสดง "แผนที่ยังไม่พร้อม" ส่วนอื่นของแอปใช้งานได้ครบ ไม่ต้องแก้อะไรนอกจากวางไฟล์

### เครดิต

ข้อมูลแผนที่ © ผู้ร่วมจัดทำ OpenStreetMap ใช้ภายใต้ ODbL และต้องแสดงเครดิต "© OpenStreetMap" บน Share Card ที่เปิด Map Context
