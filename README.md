# ระบบนำทางแผนที่ 3D โรงพยาบาลสกลนคร (Hospital-Nav)

เว็บแอปพลิเคชันแผนที่นำทาง 3 มิติภายในโรงพยาบาลสกลนคร สำหรับผู้ป่วย/ผู้มาติดต่อ (ค้นหาอาคาร แผนก คลินิก และนำทางเดินเท้าแบบ Turn-by-Turn พร้อมโหมดภาษาไทย/อังกฤษ) ควบคู่กับระบบหลังบ้าน (Admin) สำหรับจัดการอาคาร เส้นทางเดิน เวอร์ชันแผนที่ (`LIVE` / `DRAFT`) และแก้ไขโมเดล 3D

---

## 1. Tech Stack

- **Frontend:** Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS v4, MapLibre GL JS (แผนที่ 3D), Leaflet / React-Leaflet (แผนที่ 2D), Axios, Lucide React
- **Backend:** Go (Gin Web Framework), GORM, JWT (`golang-jwt/v5`), Bcrypt
- **Database:** PostgreSQL + PostGIS (เก็บพิกัดภูมิศาสตร์ `geom`, คำนวณระยะทาง/จุดใกล้สุด และเส้นทางเดินเท้าด้วย Dijkstra)

---

## 2. โครงสร้างโฟลเดอร์หลัก

```text
hospital-nav/
├── backend/                     # Go API Server (พอร์ต 8080)
│   ├── main.go                  # จุดเริ่มต้นเซิร์ฟเวอร์และลงทะเบียน Routes
│   ├── schema.sql               # โครงสร้างตาราง PostgreSQL + PostGIS
│   ├── config/                  # เชื่อมต่อ DB, Auto-Migrate และ Seed แบบรันครั้งเดียว (system_migrations)
│   ├── models/                  # GORM Models (MapVersion, MapNode, MapEdge, Department, ฯลฯ)
│   ├── middleware/              # ตรวจสอบ JWT Cookie สำหรับสิทธิ์ Admin
│   ├── handlers/                # REST API Handlers (auth, nodes, edges, route, map3d, versions, survey, quick_menus, audit, upload)
│   ├── services/                # อัลกอริทึมคำนวณเส้นทางเดินเท้าที่สั้นที่สุด (Dijkstra)
│   ├── keywords/                # จัดการคำค้นหาอาคาร/แผนก
│   └── uploads/                 # เก็บไฟล์รูปภาพอาคารและไฟล์ 3D Overrides แยกตามเวอร์ชัน (JSON)
│
└── frontend/                    # Next.js App (พอร์ต 3000)
    ├── next.config.ts           # ตั้งค่า Reverse Proxy (/api/* และ /uploads/* -> 127.0.0.1:8080)
    ├── public/                  # ไฟล์ Static, โลโก้, Manifest, MapLibre Worker และข้อมูลฐาน 3D GeoJSON
    └── src/
        ├── app/                 # หน้าเว็บทั้งหมด (App Router)
        │   ├── page.tsx         # หน้าแผนที่นำทางหลักสำหรับผู้ใช้ทั่วไป (/)
        │   ├── api/translate/   # Next.js API Route สำหรับแปลภาษาอัตโนมัติ (TH/EN)
        │   └── admin/           # ระบบหลังบ้าน (login, ข้อมูลตึก, map 3D Studio, survey, directory, settings, history)
        ├── components/          # UI Components
        │   ├── maps/            # แผนที่ 3D/2D (Public3DMap, Admin3DMapEditor, AdminMapEditor)
        │   ├── admin/           # คอมโพเนนต์ฝั่งแอดมิน (BuildingPicker3D, StudioLayersTab, QuickMenuManager)
        │   └── providers/       # ConfirmDialog และ UnsavedChanges Guard
        ├── contexts/            # LanguageContext (สลับภาษา TH/EN)
        └── lib/                 # Axios client (api.ts), ฟังก์ชันแผนที่/Snap-to-Path (hospital.ts), ตัวจัดการ 3D GeoJSON (hospital3d.ts), Turn-by-Turn (navigation.ts)
```

---

## 3. สถาปัตยกรรมและ Flow การทำงานหลัก

- **การเชื่อมต่อ API:** Frontend เรียกผ่าน relative path `/api/*` และ `/uploads/*` โดย Next.js (`next.config.ts`) ทำ Reverse Proxy ส่งต่อไปยัง Go Backend ที่ `http://127.0.0.1:8080` ช่วยให้รองรับทั้ง Localhost และ Cloudflare Tunnel โดยไม่ติดปัญหา CORS
- **ระบบยืนยันตัวตน (Auth):** หน้า `/admin/*` ใช้ JWT เก็บใน HTTP-only Cookie (`withCredentials: true`) ตรวจสอบสิทธิ์ผ่าน `middleware/auth.go` และฝั่ง Frontend ดัก `401` เพื่อพาไป `/admin/login` อัตโนมัติ
- **แผนที่ 3D และการนำทาง (`/`):**
  - แสดงผลอาคาร 3D ด้วย MapLibre GL JS ผสานข้อมูลจาก PostgreSQL (`map_nodes`) กับไฟล์ 3D Overrides ของเวอร์ชัน `LIVE`
  - คำนวณเส้นทาง (`GET /api/route`) ด้วย **Point-to-Segment Snap-to-Graph** + **Dijkstra** บน `map_edges` ที่เปิดใช้งาน พร้อมเส้นประเชื่อมจากตำแหน่ง GPS จริงเข้าสู่ทางเดินหลัก, Auto-Fade ตึกที่บังสายตาขณะนำทาง และ Auto-Reroute เมื่อออกนอกเส้นทาง
- **ระบบจัดการเวอร์ชันและ 3D Studio (`/admin/map`):**
  - แยกเวอร์ชันเป็น **`[LIVE]` (Read-Only ล็อกการแก้ไขทั้ง Frontend และ Backend คืน 403)** และ **`[DRAFT]` (แก้ไขได้เต็มรูปแบบ)**
  - การแก้ไขทำผ่านการคัดลอกเป็นฉบับร่าง (Clone), แก้ไขตึก 3D / โซนพื้นที่ (Free Transform & Polygon Vertex Edit) / เส้นทางเดินแบบ Manual Save (`บันทึก` / `Ctrl+S`) พร้อม Undo/Redo 40 ขั้นตอน และเผยแพร่ขึ้นเป็น `LIVE` แบบ Atomic Database Transaction

---

## 4. วิธีติดตั้งและคำสั่งรันโปรเจกต์

### เตรียมฐานข้อมูล (PostgreSQL + PostGIS)
1. สร้างฐานข้อมูล (เช่น `hospital_nav`) และเปิดใช้งาน Extension `postgis`
2. คัดลอก `backend/.env.example` เป็น `backend/.env` แล้วระบุค่าการเชื่อมต่อฐานข้อมูล
3. นำเข้าสคีมาเริ่มต้นจาก `backend/schema.sql` (หรือรัน Backend เพื่อให้ GORM Auto-Migrate สร้างตารางให้อัตโนมัติ)

### รันฝั่ง Backend (Go — พอร์ต 8080)
```powershell
cd backend
go mod download

# รันโหมดพัฒนา
go run main.go

# ทดสอบและ Build
go test ./...
go build ./...
```

### รันฝั่ง Frontend (Next.js — พอร์ต 3000)
```powershell
cd frontend
npm install

# รันโหมดพัฒนา (Dev)
npm run dev

# Build และรันโหมด Production
npm run build
npm start
```

---

## 5. Environment Variables ที่จำเป็น

ไฟล์ `backend/.env` (อ้างอิงจาก `backend/.env.example`):

| ชื่อตัวแปร | หน้าที่ |
| :--- | :--- |
| `PORT` | พอร์ตของ Go Backend Server (ค่าเริ่มต้น `8080`) |
| `DATABASE_URL` | Connection String สำหรับเชื่อมต่อ PostgreSQL + PostGIS |
| `JWT_SECRET` | คีย์ลับสำหรับลงนามและตรวจสอบ JWT Token ของผู้ดูแลระบบ |

*(ฝั่ง Frontend ไม่จำเป็นต้องตั้งค่า `.env` เพิ่มเติมในโหมดมาตรฐาน เนื่องจากใช้ Next.js Rewrites ส่ง `/api/*` ไปที่ `127.0.0.1:8080` โดยตรง)*
