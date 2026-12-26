# Lift Log

แอปบันทึกการออกกำลังกายสำหรับมือถือ/iPad: HTML ไฟล์เดียว (`index.html`) ไม่มี build step และไม่มี dependency นอกจาก Google Fonts

## ที่มาและที่อยู่
- รุ่นที่ผู้ใช้ใช้จริง: https://github.com/WistonTurkey/GymTracking (remote `origin`) ขึ้นเว็บผ่าน GitHub Pages ที่ https://wistonturkey.github.io/GymTracking/
- push ขึ้น `origin/main` = ขึ้นเว็บทันที ต้องให้ผู้ใช้อนุมัติก่อน และห้ามเปลี่ยน URL เพราะข้อมูลในไอคอนบนหน้าจอโฮมผูกกับ URL
- branch `main` ในเครื่องเป็นรุ่นเก่าที่ย้ายมาจาก Claude AI artifact ไม่ใช่รุ่นล่าสุด
- รุ่นสำหรับเพื่อนอยู่คนละ repo (`liftlog-friends`, `FRIEND=true`) พักไว้ ไม่ต้องแตะ

## รันและตรวจ
- รัน: `python -m http.server 8765 --bind 127.0.0.1` แล้วเปิด http://localhost:8765 (หรือพรีวิวชื่อ `liftlog`)
- **หลังแก้ `index.html` ทุกครั้ง**: `node tools/csp.mjs` (อัปเดต hash ใน CSP ไม่อย่างนั้นสคริปต์จะไม่ทำงาน) แล้ว `node --test tests/`
- ตัวส่งแจ้งเตือน: ใน `push/` รัน `npm install` แล้ว `npm test`
- เปิดแอปเช็กทั้ง 6 แท็บ: Today, Programs, Food, Body, History, Settings และดูว่า console ไม่มี error
- แก้ไฟล์ที่ service worker เก็บไว้: เพิ่มเลข `C='liftlog6'` ใน `sw.js`

## โครงสร้างใน index.html
- `RAW`: ตารางคำแปล รูปแบบ `อังกฤษ|ไทย|จีนตัวย่อ|จีนตัวเต็ม` ข้อความอังกฤษคือ key ดังนั้นเพิ่มหรือแก้ข้อความ UI ต้องแก้ตารางนี้ด้วย `{0}` คือ pattern
- `EX`: คลังท่า, `MUS`/`REC`: กล้ามเนื้อและชั่วโมงฟื้นตัว, `seed()`: ข้อมูลเริ่มต้น
- `S`: ข้อมูลแอป, `UI`: สถานะหน้าจอ, `v*()`: วาดแต่ละหน้า, `ACT`: คำสั่งของปุ่ม `data-act`, `render()`: วาดใหม่ทั้งหน้า
- หน้าตา "แผ่นน้ำหนัก + การ์ตูน": สีเรียบ ห้ามมีแสงเรือง (มีเทสต์คุม) `.p0`–`.p4` สีแผ่นของโปรแกรม (`plateOf()`), `bell()` ตัวการ์ตูน (smile/sleep/cheer), `weekBar()` สัปดาห์บนบาร์, `platesFor()`/`barbell()` คำนวณแผ่นจาก `S.set.bar`
- หน้าฝึกแสดงทีละท่า: `UI.ex` คือท่าที่เปิดอยู่ (null = ท่าแรกที่ยังไม่ครบ)
- `sync()`/`mergeRemote()`: ซิงก์ผ่าน Firebase Auth + Firestore REST
- `callAI()`: เรียก Gemini ลองใหม่เมื่อ 5xx แล้วสลับไปโมเดลใน `AI_SPARE`
- ส่วน `notifications`: แบนเนอร์และการตั้งเวลาเตือนพักครบผ่าน `PUSH_URL` (ค่าว่าง = ปิดการเตือนพักครบ)

## ตัวส่งแจ้งเตือน (`push/`)
- Cloudflare Worker + Durable Object เก็บข้อความที่รอส่งได้ครั้งละหนึ่งข้อความต่อเครื่อง
- ติดตั้งแล้วที่ https://liftlog-push.liftlog-official17.workers.dev แก้โค้ดแล้วรัน `npx wrangler deploy` (ต้องให้ผู้ใช้อนุมัติ)
- ถ้าต้องตั้งใหม่ทั้งหมด: `npx wrangler login`, `npx wrangler deploy`, `node keygen.mjs | npx wrangler secret put VAPID_JWK` แล้วใส่ URL ที่ได้ใน `PUSH_URL` และรัน `node tools/csp.mjs`
- เปลี่ยน `VAPID_JWK` แล้วเครื่องที่เปิดแจ้งเตือนไว้ต้องปิดแล้วเปิดใหม่

## ข้อมูลใน localStorage
- `liftlog.v1` ข้อมูลหลัก (`v:1`), `liftlog.prefs` ภาษา/ธีม/เปิดแจ้งเตือน, `liftlog.gemini` API key, `liftlog.sync` การล็อกอิน Firebase
- ผู้ใช้มีข้อมูลจริงอยู่ในเบราว์เซอร์: ห้ามเปลี่ยนชื่อ key หรือรูปแบบข้อมูลโดยไม่มี migration
- `S.daily[วันที่].steps` เป็นข้อมูลเก่าจากระบบนับก้าวที่เอาออกแล้ว เก็บไว้แต่ไม่แสดง
- API key, `VAPID_JWK` และข้อมูลล็อกอินต้องไม่หลุดไปอยู่ในไฟล์สำรอง โค้ด หรือ git

## ส่วนที่อยู่นอก repo นี้
- ซอร์สของ proxy สำหรับรุ่นเพื่อน และกฎ Firestore
