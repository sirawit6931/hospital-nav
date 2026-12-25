package config

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"hospital-nav-backend/models"
)

// DB holds the shared GORM database connection instance.
var DB *gorm.DB

// ConnectDatabase establishes a connection to PostgreSQL using DATABASE_URL.
// Existing tables (including PostGIS columns) are preserved without running Drop or AutoMigrate.
func ConnectDatabase() error {
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		return errors.New("DATABASE_URL environment variable is not set")
	}

	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		return fmt.Errorf("failed to connect to PostgreSQL: %w", err)
	}

	sqlDB, err := db.DB()
	if err != nil {
		return fmt.Errorf("failed to retrieve underlying sql.DB: %w", err)
	}

	sqlDB.SetMaxIdleConns(10)
	sqlDB.SetMaxOpenConns(50)
	sqlDB.SetConnMaxLifetime(time.Hour)

	if err := sqlDB.Ping(); err != nil {
		return fmt.Errorf("failed to ping PostgreSQL: %w", err)
	}

	DB = db
	log.Println("Connected to PostgreSQL database successfully")
	return nil
}

// SeedDefaultAdmin inserts the initial admin account ONLY when the admins table is empty.
// Existing admin accounts and passwords are never overwritten on restart.
func SeedDefaultAdmin() error {
	if DB == nil {
		return errors.New("database connection is not initialized")
	}

	var existingCount int64
	if err := DB.Model(&models.Admin{}).Count(&existingCount).Error; err != nil {
		return fmt.Errorf("failed to check existing admin accounts: %w", err)
	}

	if existingCount > 0 {
		log.Printf("Admin table already contains %d account(s), skipping initial admin seed", existingCount)
		return nil
	}

	username := strings.TrimSpace(os.Getenv("ADMIN_DEFAULT_USERNAME"))
	if username == "" {
		username = "admin"
	}

	password := strings.TrimSpace(os.Getenv("ADMIN_DEFAULT_PASSWORD"))
	isProduction := strings.EqualFold(strings.TrimSpace(os.Getenv("APP_ENV")), "production") ||
		strings.EqualFold(strings.TrimSpace(os.Getenv("GIN_MODE")), "release")

	generatedOneTime := false
	if password == "" {
		if isProduction {
			buf := make([]byte, 16)
			if _, err := rand.Read(buf); err != nil {
				return fmt.Errorf("failed to generate initial production admin password: %w", err)
			}
			password = hex.EncodeToString(buf)
			generatedOneTime = true
		} else {
			password = "admin1234"
			log.Println("[SECURITY WARNING] ADMIN_DEFAULT_PASSWORD is not set; using local dev fallback password. Set ADMIN_DEFAULT_PASSWORD before production deployment.")
		}
	}

	hashedPassword, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return fmt.Errorf("failed to hash default admin password: %w", err)
	}

	admin := models.Admin{
		Username:     username,
		PasswordHash: string(hashedPassword),
	}

	if err := DB.Select("Username", "PasswordHash").Create(&admin).Error; err != nil {
		return fmt.Errorf("failed to seed default admin account: %w", err)
	}

	if generatedOneTime {
		log.Printf("========================================================================")
		log.Printf("[ADMIN INIT] Generated one-time production admin account:")
		log.Printf("[ADMIN INIT]   Username: %s", username)
		log.Printf("[ADMIN INIT]   Password: %s", password)
		log.Printf("[ADMIN INIT] Please log in and change this password immediately via POST /api/admin/change-password")
		log.Printf("========================================================================")
	} else {
		log.Printf("Seeded initial admin account %q successfully", username)
	}
	return nil
}

type seedNodeSpec struct {
	Key         string
	Name        string
	IsBuilding  bool
	Keywords    string
	IndoorGuide string
	Lat         float64
	Lng         float64
}

type seedEdgeSpec struct {
	FromKey     string
	ToKey       string
	Instruction string
	Wheelchair  bool
}

// InitialHospitalSeedData returns the official Sakon Nakhon Hospital buildings, walkway junctions,
// and walkable edges aligned 100% with the official hospital wall maps and public/data/sakon-hospital-3d.json.
func initialHospitalSeedData() ([]seedNodeSpec, []seedEdgeSpec) {
	initialNodes := []seedNodeSpec{
		// === Official Sakon Nakhon Hospital Buildings ===
		{
			Key:        "bldg_er_9f",
			Name:       "อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก (ตึก 9 ชั้น)",
			IsBuilding: true,
			Keywords:   "ER, อุบัติเหตุฉุกเฉิน, ผู้ป่วยนอก, OPD, คลินิกผิวหนัง, สูติ-นรีเวช, ตา, หู คอ จมูก, ENT, คัดกรอง, ประกันสังคม, ตึก 9 ชั้น",
			IndoorGuide: "ชั้น 1: ห้องอุบัติเหตุฉุกเฉิน (ER), จุดคัดกรอง, ประชาสัมพันธ์ และตรวจผู้ป่วยนอกทั่วไป\n" +
				"ชั้น 2: คลินิกโรคผิวหนัง\n" +
				"ชั้น 3: คลินิกสูติ-นรีเวชกรรม\n" +
				"ชั้น 4: คลินิกตา และคลินิกหู คอ จมูก (ENT)\n" +
				"ชั้น 5–9: หอผู้ป่วยอุบัติเหตุ หอผู้ป่วยวิกฤต และห้องประชุมภูริทัตโต (ชั้น 9)",
			Lat: 17.163853,
			Lng: 104.158522,
		},
		{
			Key:        "bldg_romyen_10f",
			Name:       "ตึก 10 ชั้น (ตึกร่มเย็น)",
			IsBuilding: true,
			Keywords:   "ตึกร่มเย็น, ร่มเย็น, ตึก 10 ชั้น, NICU, PICU, Sick Newborn, ทารกแรกเกิด, กุมารเวชกรรม 2, กุมารเวชกรรม 3, เด็ก, ตา, Eye Ward, หู คอ จมูก, ENT, นรีเวชกรรม, Gyno, สูติกรรมหลังคลอด, PP, หอผู้ป่วยพิเศษ, Special Ward",
			IndoorGuide: "ตั้งอยู่ฝั่งทิศใต้ของอาคารรังสีรักษา ติดทางเดินมีหลังคาแกนกลาง (ตรงข้ามตึกร่มธรรม):\n" +
				"ชั้น 1: หอผู้ป่วยวิกฤตทารกแรกเกิด 1, 2 (NICU)\n" +
				"ชั้น 2: หอผู้ป่วยวิกฤตเด็ก (PICU)\n" +
				"ชั้น 3: หอผู้ป่วยทารกแรกเกิดป่วย (Sick Newborn)\n" +
				"ชั้น 4: หอผู้ป่วยกุมารเวชกรรม 2\n" +
				"ชั้น 5: หอผู้ป่วยกุมารเวชกรรม 3\n" +
				"ชั้น 6: หอผู้ป่วยตา (Eye Ward)\n" +
				"ชั้น 7: หอผู้ป่วยหู คอ จมูก (ENT)\n" +
				"ชั้น 8: หอผู้ป่วยนรีเวชกรรม (Gyno)\n" +
				"ชั้น 9: หอผู้ป่วยสูติกรรมหลังคลอด (PP)\n" +
				"ชั้น 10: หอผู้ป่วยพิเศษ (Special Ward)",
			Lat: 17.163700,
			Lng: 104.157440,
		},
		{
			Key:        "bldg_romtham_8f",
			Name:       "ตึกร่มธรรม (ตึก 8 ชั้น)",
			IsBuilding: true,
			Keywords:   "ตึกร่มธรรม, ร่มธรรม, ตึก 8 ชั้น, หอผู้ป่วยใน, IPD, MICU, Stroke, Trauma, ห้องยาผู้ป่วยใน, อายุรกรรม, ศัลยกรรม",
			IndoorGuide: "ตั้งอยู่ติดด้านทิศใต้ของอาคารอุบัติเหตุฉุกเฉินฯ และเหนือลานจอดรถกลาง:\n" +
				"ชั้น G: ห้องยาผู้ป่วยใน และจุดบริการ\n" +
				"ชั้น 1–2: อายุรกรรม, MICU และ Stroke Unit\n" +
				"ชั้น 3–4: หอผู้ป่วยในอายุรกรรม และห้องพิเศษ\n" +
				"ชั้น 5–7: หอผู้ป่วยศัลยกรรม และ Trauma",
			Lat: 17.163440,
			Lng: 104.158260,
		},
		{
			Key:        "bldg_heart",
			Name:       "อาคารหัวใจเพื่อแผ่นดิน",
			IsBuilding: true,
			Keywords:   "อาคารหัวใจเพื่อแผ่นดิน, ตึกหัวใจเพื่อแผ่นดิน, จุดชำระเงิน, การเงิน, รับยา ชั้น 1, ห้องยา, ศูนย์หัวใจ, CICU, OR, ผ่าตัดหัวใจ, ฟอกไต, คลินิกนอกเวลา, SMC",
			IndoorGuide: "ตั้งอยู่ฝั่งทิศตะวันออกติดกับอาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก:\n" +
				"ชั้น 1: จุดชำระเงิน (การเงิน), จุดรับยาผู้ป่วยนอก และลงทะเบียนศูนย์หัวใจ\n" +
				"ชั้น 2–3: หน่วยตรวจพิเศษโรคหัวใจ, คลินิกพิเศษนอกเวลาราชการ (SMC) และศูนย์ฟอกไต\n" +
				"ชั้น 4: ห้องผ่าตัดหัวใจ (OR) และหอผู้ป่วยวิกฤตโรคหัวใจ (CICU)",
			Lat: 17.163910,
			Lng: 104.159230,
		},
		{
			Key:        "bldg_radiology_mri",
			Name:       "อาคารรังสีรักษา / ศูนย์ MRI",
			IsBuilding: true,
			Keywords:   "อาคารรังสีรักษา, รังสีรักษา, ศูนย์ MRI, MRI, CT Scan, เอกซเรย์, รังสีวิทยา, เวชศาสตร์นิวเคลียร์",
			IndoorGuide: "ตั้งอยู่ฝั่งทิศตะวันตกของอาคารอุบัติเหตุฉุกเฉินฯ และเหนือตึกร่มเย็น:\n" +
				"ชั้น 1: ศูนย์ตรวจ MRI และเครื่องเอกซเรย์คอมพิวเตอร์ (CT Scan)\n" +
				"ชั้น 2–4: หน่วยรังสีรักษาและเวชศาสตร์นิวเคลียร์",
			Lat: 17.164340,
			Lng: 104.157840,
		},
		{
			Key:         "bldg_surgery_delivery",
			Name:        "อาคารศัลยกรรม คลอดผ่าตัด",
			IsBuilding:  true,
			Keywords:    "อาคารศัลยกรรม, คลอดผ่าตัด, ห้องคลอด, ผ่าตัด, ศัลยกรรม, OR, สูติกรรม",
			IndoorGuide: "ตั้งอยู่ทางทิศใต้ของตึกร่มเย็นและอาคารพัสดุ เชื่อมต่อตรงกับทางเดินมีหลังคาแกนกลาง",
			Lat:         17.163050,
			Lng:         104.157260,
		},
		{
			Key:         "bldg_analysis_therapy",
			Name:        "อาคารวิเคราะห์ วิจัย บำบัด",
			IsBuilding:  true,
			Keywords:    "อาคารวิเคราะห์ วิจัย บำบัด, ห้องปฏิบัติการ, แล็บ, Lab, ตรวจเลือด, เจาะเลือด, วิเคราะห์, บำบัด",
			IndoorGuide: "ตั้งอยู่บริเวณทางเข้าฝั่งถนนเจริญเมือง ติดกับโบสถ์หลวงพ่อองค์ดำและอาคารไตเทียมเอกชน",
			Lat:         17.161500,
			Lng:         104.157680,
		},
		{
			Key:         "bldg_capd_xray",
			Name:        "อาคารล้างไตทางช่องท้อง / เอ็กซ์เรย์",
			IsBuilding:  true,
			Keywords:    "ล้างไตทางช่องท้อง, ล้างไต, CAPD, เอ็กซ์เรย์, เอกซเรย์, X-Ray",
			IndoorGuide: "ตั้งอยู่หัวมุมทิศตะวันตกเฉียงใต้ฝั่งถนนเจริญเมือง ให้บริการล้างไตทางช่องท้องและเอ็กซ์เรย์ทั่วไป",
			Lat:         17.161760,
			Lng:         104.156962,
		},
		{
			Key:         "bldg_private_dialysis",
			Name:        "อาคารไตเทียมเอกชน",
			IsBuilding:  true,
			Keywords:    "ไตเทียมเอกชน, ฟอกไต, ล้างไต, Hemodialysis",
			IndoorGuide: "ตั้งอยู่ติดถนนเจริญเมือง ใกล้โบสถ์หลวงพ่อองค์ดำและอาคารวิเคราะห์ วิจัย บำบัด",
			Lat:         17.161327,
			Lng:         104.157417,
		},
		{
			Key:         "bldg_pharmacy",
			Name:        "อาคารเภสัชกรรม",
			IsBuilding:  true,
			Keywords:    "อาคารเภสัชกรรม, เภสัชกรรม, ห้องยา, จ่ายยา, คลังยา",
			IndoorGuide: "ตั้งอยู่โซนกลางใต้ถัดจากลานจอดรถกลาง ใกล้กับอาคารผู้ป่วยกุมารเวชกรรม 1, 2 และศูนย์เครื่องมือแพทย์",
			Lat:         17.162620,
			Lng:         104.158010,
		},
		{
			Key:         "bldg_physio_thai",
			Name:        "อาคารกายภาพบำบัด / แพทย์แผนไทย",
			IsBuilding:  true,
			Keywords:    "กายภาพบำบัด, เวชศาสตร์ฟื้นฟู, แพทย์แผนไทย, นวดแผนไทย, ฝึกเดิน",
			IndoorGuide: "ตั้งอยู่โซนฝั่งตะวันออก ใกล้กับอาคารร่มฟ้าและงานจ่ายกลาง รองรับทางลาดรถเข็นตลอดแนว",
			Lat:         17.162440,
			Lng:         104.158420,
		},
		{
			Key:         "bldg_phra_ajan_fan",
			Name:        "อาคารพระอาจารย์ฝั้น อาจาโร",
			IsBuilding:  true,
			Keywords:    "อาคารพระอาจารย์ฝั้น อาจาโร, พระอาจารย์ฝั้น, หอผู้ป่วย",
			IndoorGuide: "ตั้งอยู่โซนกลางใต้ ใกล้กับอาคารผู้ป่วยหนักเด็ก (PICU/NICU 2) และอาคารกุมารเวชกรรม 3",
			Lat:         17.162146,
			Lng:         104.157374,
		},
		{
			Key:         "bldg_rompho",
			Name:        "อาคารร่มโพธิ์",
			IsBuilding:  true,
			Keywords:    "อาคารร่มโพธิ์, ร่มโพธิ์, กายอุปกรณ์, ศัลยกรรมกระดูก, ใจสว่าง, ประชุม, ฝึกอบรม",
			IndoorGuide: "ตั้งอยู่โซนตะวันออกเฉียงใต้ติดลานจอดรถฝั่งใต้ ใกล้กับอาคารกายอุปกรณ์และอาคารศัลยกรรมกระดูก",
			Lat:         17.161477,
			Lng:         104.158504,
		},
		{
			Key:         "bldg_ent_sicu",
			Name:        "อาคารผู้ป่วย ตา หู คอ จมูก / ผู้ป่วยหนักศัลยกรรม",
			IsBuilding:  true,
			Keywords:    "ตา, หู คอ จมูก, ผู้ป่วยหนักศัลยกรรม, SICU, งานทันตกรรม, งานกิจการภาพ",
			IndoorGuide: "ตั้งอยู่โซนฝั่งตะวันตกติดด้านทิศใต้ของอาคารศัลยกรรม คลอดผ่าตัด",
			Lat:         17.162550,
			Lng:         104.157180,
		},
		{
			Key:         "bldg_doklamduan",
			Name:        "อาคารดอกลำดวน / อาชีวอนามัย / ห้องสมุด คลังเภสัชกรรม",
			IsBuilding:  true,
			Keywords:    "อาคารดอกลำดวน, งานทันตกรรม, งานกิจการภาพ, อาชีวอนามัย, ห้องสมุด, คลังเภสัชกรรม",
			IndoorGuide: "ตั้งอยู่โซนตะวันตกเฉียงใต้ ถัดจากอาคารผู้ป่วย ตา หู คอ จมูก",
			Lat:         17.162276,
			Lng:         104.156996,
		},
		{
			Key:         "bldg_micu1_obgyn",
			Name:        "อาคารผู้ป่วยหนัก (MICU 1) / สูตินรีเวช",
			IsBuilding:  true,
			Keywords:    "MICU 1, อาคารผู้ป่วยหนัก, อาคารผู้ป่วยสูตินรีเวช, สูตินรีเวช",
			IndoorGuide: "ตั้งอยู่ติดด้านทิศใต้ของลานจอดรถกลาง เหนืออาคารผู้ป่วยหนักเด็ก (PICU/NICU 2)",
			Lat:         17.162760,
			Lng:         104.157550,
		},
		{
			Key:         "bldg_picu_nicu2",
			Name:        "อาคารผู้ป่วยหนักเด็ก (PICU / NICU 2)",
			IsBuilding:  true,
			Keywords:    "PICU, NICU 2, อาคารผู้ป่วยหนักเด็ก, เด็ก",
			IndoorGuide: "ตั้งอยู่โซนกลางใต้ ติดกับอาคารผู้ป่วยสูตินรีเวชและอาคารพระอาจารย์ฝั้น อาจาโร",
			Lat:         17.162490,
			Lng:         104.157570,
		},
		{
			Key:         "bldg_pediatrics_12",
			Name:        "อาคารผู้ป่วยกุมารเวชกรรม 1, 2",
			IsBuilding:  true,
			Keywords:    "กุมารเวชกรรม 1, กุมารเวชกรรม 2, อาคารผู้ป่วยกุมารเวชกรรม, เด็ก",
			IndoorGuide: "ตั้งอยู่ติดด้านทิศใต้ของอาคารเภสัชกรรม",
			Lat:         17.162280,
			Lng:         104.157980,
		},
		{
			Key:         "bldg_med_equip_cssd",
			Name:        "ศูนย์เครื่องมือแพทย์ / งานจ่ายกลาง",
			IsBuilding:  true,
			Keywords:    "ศูนย์เครื่องมือแพทย์, งานจ่ายกลาง, ศูนย์จ่ายกลาง, CSSD",
			IndoorGuide: "ตั้งอยู่ฝั่งตะวันออกของอาคารเภสัชกรรม ใกล้งานซักฟอก",
			Lat:         17.162540,
			Lng:         104.158300,
		},
		{
			Key:         "bldg_romfah",
			Name:        "อาคารร่มฟ้า",
			IsBuilding:  true,
			Keywords:    "อาคารร่มฟ้า, ตึกร่มฟ้า, ร่มฟ้า",
			IndoorGuide: "ตั้งอยู่โซนตะวันออก ใต้อาคารกายภาพบำบัด / แพทย์แผนไทย",
			Lat:         17.162020,
			Lng:         104.158480,
		},
		{
			Key:         "bldg_romchat",
			Name:        "อาคารร่มฉัตร",
			IsBuilding:  true,
			Keywords:    "อาคารร่มฉัตร, ตึกร่มฉัตร, ร่มฉัตร, เรือนพักญาติ",
			IndoorGuide: "ตั้งอยู่ติดฝั่งตะวันออกของอาคารร่มฟ้า ใกล้เรือนพักญาติ",
			Lat:         17.161920,
			Lng:         104.158680,
		},
		{
			Key:         "bldg_ortho_jaisawang",
			Name:        "อาคารผู้ป่วยศัลยกรรมกระดูก / ใจสว่าง",
			IsBuilding:  true,
			Keywords:    "ศัลยกรรมกระดูก, ใจสว่าง, ผู้ป่วยศัลยกรรมกระดูก, กระดูก, ออร์โธปิดิกส์",
			IndoorGuide: "ตั้งอยู่ติดฝั่งตะวันออกของอาคารร่มโพธิ์ ใกล้อาคารกายอุปกรณ์",
			Lat:         17.161640,
			Lng:         104.158720,
		},
		{
			Key:         "bldg_prosthetics",
			Name:        "อาคารกายอุปกรณ์",
			IsBuilding:  true,
			Keywords:    "อาคารกายอุปกรณ์, กายอุปกรณ์, แขนขาเทียม",
			IndoorGuide: "ตั้งอยู่โซนตะวันออกเฉียงใต้ ใกล้อาคารศัลยกรรมกระดูกและอาคารร่มโพธิ์",
			Lat:         17.161300,
			Lng:         104.158720,
		},
		{
			Key:         "bldg_boht_ongdam",
			Name:        "โบสถ์หลวงพ่อองค์ดำ",
			IsBuilding:  true,
			Keywords:    "โบสถ์หลวงพ่อองค์ดำ, หลวงพ่อองค์ดำ, หอพระ",
			IndoorGuide: "ตั้งอยู่โซนทิศใต้ใกล้ถนนเจริญเมือง ระหว่างอาคารไตเทียมเอกชนและอาคารวิเคราะห์ วิจัย บำบัด",
			Lat:         17.161923,
			Lng:         104.157323,
		},

		// === Key Walkway Junctions & Hospital Entrances (is_building = false) ===
		{Key: "j_gate_north", Name: "ประตูทางเข้าหลัก (ฝั่งหนองหาร)", IsBuilding: false, Lat: 17.165050, Lng: 104.158180},
		{Key: "j_gate_er", Name: "ทางเข้าฉุกเฉิน / ลานจอดรถเหนือ", IsBuilding: false, Lat: 17.165020, Lng: 104.159020},
		{Key: "j_north_plaza", Name: "แยกหน้าอาคารอุบัติเหตุฉุกเฉินฯ", IsBuilding: false, Lat: 17.164340, Lng: 104.158450},
		{Key: "j_walkway_north", Name: "ทางเชื่อมมีหลังคาเหนือ (รังสีรักษา / ตึก 9 ชั้น)", IsBuilding: false, Lat: 17.164180, Lng: 104.158080},
		{Key: "j_er_heart_link", Name: "ทางเชื่อมตึกอุบัติเหตุฯ – อาคารหัวใจเพื่อแผ่นดิน", IsBuilding: false, Lat: 17.163880, Lng: 104.158880},
		{Key: "j_er_romtham_link", Name: "ทางเชื่อมตึกอุบัติเหตุฯ – ตึกร่มธรรม (8 ชั้น)", IsBuilding: false, Lat: 17.163660, Lng: 104.158380},
		{Key: "j_walkway_mid", Name: "ทางเดินมีหลังคาแกนกลาง (ร่มเย็น / ร่มธรรม)", IsBuilding: false, Lat: 17.163660, Lng: 104.157860},
		{Key: "j_walkway_south", Name: "ทางเดินมีหลังคาใต้ (ลานจอดรถกลาง / ศัลยกรรม คลอดผ่าตัด)", IsBuilding: false, Lat: 17.162920, Lng: 104.157580},
		{Key: "j_central_south", Name: "แยกโซนกลางใต้ (เภสัชกรรม / กายภาพฯ / พระอาจารย์ฝั้น)", IsBuilding: false, Lat: 17.162450, Lng: 104.157480},
		{Key: "j_south_plaza", Name: "แยกหน้าโบสถ์หลวงพ่อองค์ดำ / ถนนเจริญเมือง", IsBuilding: false, Lat: 17.161620, Lng: 104.157400},
		{Key: "j_south_parking", Name: "แยกหน้าลานจอดรถฝั่งใต้ / อาคารร่มโพธิ์", IsBuilding: false, Lat: 17.161760, Lng: 104.158170},
	}

	initialEdges := []seedEdgeSpec{
		// North entrances -> ตึก 9 ชั้น (ER/OPD), รังสีรักษา / ศูนย์ MRI
		{FromKey: "j_gate_north", ToKey: "j_north_plaza", Instruction: "เดินตรงจากประตูหลักมุ่งหน้าอาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก", Wheelchair: true},
		{FromKey: "j_gate_er", ToKey: "j_north_plaza", Instruction: "เข้าทางประตูฉุกเฉินผ่านหน้าลานจอดรถเหนือสู่ตึก 9 ชั้น", Wheelchair: true},
		{FromKey: "j_north_plaza", ToKey: "bldg_er_9f", Instruction: "เข้าสู่อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก (ตึก 9 ชั้น)", Wheelchair: true},
		{FromKey: "j_north_plaza", ToKey: "j_walkway_north", Instruction: "เดินตามทางเดินมีหลังคาไปฝั่งตะวันตก (อาคารรังสีรักษา)", Wheelchair: true},
		{FromKey: "j_walkway_north", ToKey: "bldg_radiology_mri", Instruction: "เข้าสู่อาคารรังสีรักษา / ศูนย์ MRI", Wheelchair: true},
		{FromKey: "j_walkway_north", ToKey: "bldg_er_9f", Instruction: "เดินเชื่อมเข้าสู่อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก", Wheelchair: true},

		// Core Covered Walkway Hub: ตึก 9 ชั้น <-> อาคารหัวใจเพื่อแผ่นดิน <-> ตึกร่มธรรม (8 ชั้น) <-> ตึกร่มเย็น (10 ชั้น)
		{FromKey: "bldg_er_9f", ToKey: "j_er_heart_link", Instruction: "เดินผ่านทางเชื่อมมีหลังคาจากตึก 9 ชั้น ไปอาคารหัวใจเพื่อแผ่นดิน", Wheelchair: true},
		{FromKey: "j_er_heart_link", ToKey: "bldg_heart", Instruction: "เข้าสู่ชั้น 1 อาคารหัวใจเพื่อแผ่นดิน (จุดชำระเงิน / รับยา / ศูนย์หัวใจ)", Wheelchair: true},
		{FromKey: "bldg_er_9f", ToKey: "j_er_romtham_link", Instruction: "เดินตามทางเชื่อมมีหลังคาจากตึก 9 ชั้น มายังตึกร่มธรรม (8 ชั้น)", Wheelchair: true},
		{FromKey: "j_er_romtham_link", ToKey: "bldg_romtham_8f", Instruction: "เข้าสู่โถงชั้นล่าง ตึกร่มธรรม (ตึก 8 ชั้น)", Wheelchair: true},

		// Central Covered Walkway Spine: รังสีรักษา -> ตึกร่มเย็น (10 ชั้น) / ตึกร่มธรรม (8 ชั้น) -> ศัลยกรรม คลอดผ่าตัด
		{FromKey: "j_walkway_north", ToKey: "j_walkway_mid", Instruction: "เดินตรงตามทางเดินมีหลังคาแกนกลางโรงพยาบาล", Wheelchair: true},
		{FromKey: "j_walkway_mid", ToKey: "bldg_romyen_10f", Instruction: "เข้าสู่โถงชั้น 1 ตึก 10 ชั้น (ตึกร่มเย็น)", Wheelchair: true},
		{FromKey: "j_walkway_mid", ToKey: "bldg_romtham_8f", Instruction: "ข้ามทางเดินมีหลังคาเข้าสู่ตึกร่มธรรม (ตึก 8 ชั้น)", Wheelchair: true},
		{FromKey: "j_walkway_mid", ToKey: "j_walkway_south", Instruction: "เดินตรงตามทางเดินมีหลังคาแกนกลางลงมาทางทิศใต้", Wheelchair: true},
		{FromKey: "j_walkway_south", ToKey: "bldg_surgery_delivery", Instruction: "เลี้ยวเข้าสู่อาคารศัลยกรรม คลอดผ่าตัด", Wheelchair: true},
		{FromKey: "j_walkway_south", ToKey: "bldg_romtham_8f", Instruction: "เดินผ่านลานจอดรถกลางขึ้นไปยังตึกร่มธรรม (ตึก 8 ชั้น)", Wheelchair: true},

		// Mid-South Zone: เภสัชกรรม, กายภาพบำบัด/แพทย์แผนไทย, พระอาจารย์ฝั้น อาจาโร, MICU/PICU, กุมารฯ, ร่มฟ้า, ร่มฉัตร
		{FromKey: "j_walkway_south", ToKey: "bldg_micu1_obgyn", Instruction: "เดินเข้าสู่อาคารผู้ป่วยหนัก (MICU 1) / สูตินรีเวช", Wheelchair: true},
		{FromKey: "j_walkway_south", ToKey: "j_central_south", Instruction: "เดินตามทางเดินหลักลงมาโซนอาคารผู้ป่วยกลางใต้", Wheelchair: true},
		{FromKey: "j_central_south", ToKey: "bldg_ent_sicu", Instruction: "เลี้ยวขวาเข้าสู่อาคารผู้ป่วย ตา หู คอ จมูก / ผู้ป่วยหนักศัลยกรรม", Wheelchair: true},
		{FromKey: "bldg_ent_sicu", ToKey: "bldg_doklamduan", Instruction: "เดินต่อไปยังอาคารดอกลำดวน / อาชีวอนามัย / ห้องสมุด", Wheelchair: true},
		{FromKey: "j_central_south", ToKey: "bldg_picu_nicu2", Instruction: "เข้าสู่อาคารผู้ป่วยหนักเด็ก (PICU / NICU 2)", Wheelchair: true},
		{FromKey: "j_central_south", ToKey: "bldg_pharmacy", Instruction: "เลี้ยวเข้าสู่อาคารเภสัชกรรม", Wheelchair: true},
		{FromKey: "bldg_pharmacy", ToKey: "bldg_med_equip_cssd", Instruction: "เดินต่อไปยังศูนย์เครื่องมือแพทย์ / งานจ่ายกลาง", Wheelchair: true},
		{FromKey: "bldg_pharmacy", ToKey: "bldg_pediatrics_12", Instruction: "เดินลงมาทางทิศใต้เข้าสู่อาคารผู้ป่วยกุมารเวชกรรม 1, 2", Wheelchair: true},
		{FromKey: "bldg_med_equip_cssd", ToKey: "bldg_physio_thai", Instruction: "เดินเชื่อมต่อไปยังอาคารกายภาพบำบัด / แพทย์แผนไทย", Wheelchair: true},
		{FromKey: "bldg_physio_thai", ToKey: "bldg_romfah", Instruction: "เดินลงมาเข้าสู่อาคารร่มฟ้า", Wheelchair: true},
		{FromKey: "bldg_romfah", ToKey: "bldg_romchat", Instruction: "เดินเชื่อมต่อไปยังอาคารร่มฉัตร", Wheelchair: true},
		{FromKey: "j_central_south", ToKey: "bldg_phra_ajan_fan", Instruction: "เข้าสู่อาคารพระอาจารย์ฝั้น อาจาโร", Wheelchair: true},

		// South Zone (ถนนเจริญเมือง): โบสถ์หลวงพ่อองค์ดำ, วิเคราะห์ วิจัย บำบัด, ล้างไต/X-Ray, ไตเทียมเอกชน, อาคารร่มโพธิ์, กระดูก/กายอุปกรณ์
		{FromKey: "j_central_south", ToKey: "j_south_plaza", Instruction: "เดินตรงลงมาทางทิศใต้ผ่านโบสถ์หลวงพ่อองค์ดำสู่ฝั่งถนนเจริญเมือง", Wheelchair: true},
		{FromKey: "j_south_plaza", ToKey: "bldg_boht_ongdam", Instruction: "เข้าสู่บริเวณโบสถ์หลวงพ่อองค์ดำ", Wheelchair: true},
		{FromKey: "j_south_plaza", ToKey: "bldg_analysis_therapy", Instruction: "เข้าสู่อาคารวิเคราะห์ วิจัย บำบัด", Wheelchair: true},
		{FromKey: "j_south_plaza", ToKey: "bldg_capd_xray", Instruction: "เดินไปฝั่งตะวันตกเข้าสู่อาคารล้างไตทางช่องท้อง / เอ็กซ์เรย์", Wheelchair: true},
		{FromKey: "j_south_plaza", ToKey: "bldg_private_dialysis", Instruction: "เข้าสู่อาคารไตเทียมเอกชน ฝั่งถนนเจริญเมือง", Wheelchair: true},
		{FromKey: "j_south_plaza", ToKey: "j_south_parking", Instruction: "เดินผ่านลานจอดรถฝั่งใต้ไปทางทิศตะวันออก", Wheelchair: true},
		{FromKey: "j_south_parking", ToKey: "bldg_rompho", Instruction: "เข้าสู่อาคารร่มโพธิ์", Wheelchair: true},
		{FromKey: "bldg_rompho", ToKey: "bldg_ortho_jaisawang", Instruction: "เดินต่อไปยังอาคารผู้ป่วยศัลยกรรมกระดูก / ใจสว่าง", Wheelchair: true},
		{FromKey: "bldg_ortho_jaisawang", ToKey: "bldg_prosthetics", Instruction: "เดินต่อไปยังอาคารกายอุปกรณ์", Wheelchair: true},
		{FromKey: "j_south_parking", ToKey: "bldg_physio_thai", Instruction: "เดินขึ้นเหนือจากลานจอดรถใต้สู่อาคารกายภาพบำบัด / แพทย์แผนไทย", Wheelchair: true},
	}

	return initialNodes, initialEdges
}

// SeedInitialBuildings populates Sakon Nakhon Hospital's official buildings, covered walkway junctions,
// and walkable edges ONLY when the `map_nodes` table is completely empty (count == 0).
func SeedInitialBuildings() error {
	if DB == nil {
		return errors.New("database connection is not initialized")
	}

	var count int64
	if err := DB.Model(&models.MapNode{}).Count(&count).Error; err != nil {
		return fmt.Errorf("failed to count map_nodes: %w", err)
	}

	if count > 0 {
		log.Printf("map_nodes already contains %d record(s), skipping initial building seed", count)
		return nil
	}

	return InsertInitialHospitalSeed(DB)
}

// InsertInitialHospitalSeed inserts the official hospital nodes and edges inside a single transaction.
func InsertInitialHospitalSeed(db *gorm.DB) error {
	initialNodes, initialEdges := initialHospitalSeedData()

	err := db.Transaction(func(tx *gorm.DB) error {
		keyToID := make(map[string]uint, len(initialNodes))

		for _, spec := range initialNodes {
			nodeType := "junction"
			if spec.IsBuilding {
				nodeType = "building"
			}
			var createdID uint
			if err := tx.Raw(`
				INSERT INTO map_nodes (name, is_building, node_type, keywords, indoor_guide, image_url, lat, lng, geom)
				VALUES (?, ?, ?, ?, ?, '', ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326))
				RETURNING id
			`,
				spec.Name,
				spec.IsBuilding,
				nodeType,
				spec.Keywords,
				spec.IndoorGuide,
				spec.Lat,
				spec.Lng,
				spec.Lng, // PostGIS ST_MakePoint(longitude, latitude)
				spec.Lat,
			).Scan(&createdID).Error; err != nil {
				return fmt.Errorf("failed to insert seed node %q: %w", spec.Name, err)
			}
			keyToID[spec.Key] = createdID
		}

		for _, edge := range initialEdges {
			fromID, okFrom := keyToID[edge.FromKey]
			toID, okTo := keyToID[edge.ToKey]
			if !okFrom || !okTo {
				continue
			}

			if err := tx.Exec(`
				INSERT INTO map_edges (from_node, to_node, distance_m, instruction, is_wheelchair_friendly, is_active, geom)
				SELECT
					a.id,
					b.id,
					ST_Distance(a.geom::geography, b.geom::geography),
					?,
					?,
					true,
					ST_MakeLine(a.geom, b.geom)
				FROM map_nodes AS a, map_nodes AS b
				WHERE a.id = ? AND b.id = ?
			`, edge.Instruction, edge.Wheelchair, fromID, toID).Error; err != nil {
				return fmt.Errorf("failed to insert seed edge %s -> %s: %w", edge.FromKey, edge.ToKey, err)
			}
		}

		return nil
	})
	if err != nil {
		return err
	}

	log.Printf("Seeded initial Sakon Nakhon Hospital map data (%d nodes, %d edges)", len(initialNodes), len(initialEdges))
	return nil
}

// MigrateAndSeedAdminTables safely adds new columns to map_edges, AutoMigrates the new
// non-PostGIS tables (categories, departments, service_points, announcements) without touching
// existing PostGIS tables, and seeds initial data when each table is empty.
func MigrateAndSeedAdminTables() error {
	if DB == nil {
		return errors.New("database connection is not initialized")
	}

	// 1. Non-destructive column additions on map_nodes, map_edges, and survey_tracks
	alterStatements := []string{
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS version_id INTEGER`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS name_en TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS node_type VARCHAR(40) NOT NULL DEFAULT 'junction'`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS floor VARCHAR(40) NOT NULL DEFAULT ''`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS building_node_id INTEGER REFERENCES map_nodes(id) ON DELETE SET NULL`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS source_node_id INTEGER NULL`,
		`ALTER TABLE map_nodes DROP COLUMN IF EXISTS building_code`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS badge_label VARCHAR(50) NOT NULL DEFAULT ''`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS floor_range VARCHAR(50) NOT NULL DEFAULT ''`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS service_status VARCHAR(120) NOT NULL DEFAULT 'open'`,
		`ALTER TABLE map_nodes ALTER COLUMN service_status TYPE VARCHAR(120)`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS status_color TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS category_id INTEGER`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true`,
		`ALTER TABLE map_nodes ADD COLUMN IF NOT EXISTS image_urls JSONB NOT NULL DEFAULT '[]'::jsonb`,
		`UPDATE map_nodes SET image_urls = jsonb_build_array(image_url) WHERE COALESCE(TRIM(image_url), '') <> '' AND (image_urls IS NULL OR image_urls = '[]'::jsonb)`,
		`ALTER TABLE map_edges ADD COLUMN IF NOT EXISTS version_id INTEGER`,
		`ALTER TABLE map_edges ADD COLUMN IF NOT EXISTS is_covered BOOLEAN DEFAULT FALSE`,
		`ALTER TABLE map_edges ADD COLUMN IF NOT EXISTS is_indoor_passthrough BOOLEAN DEFAULT FALSE`,
		`ALTER TABLE map_edges ADD COLUMN IF NOT EXISTS closure_reason TEXT DEFAULT ''`,
		`ALTER TABLE survey_tracks ADD COLUMN IF NOT EXISTS zone VARCHAR(120) DEFAULT ''`,
		`ALTER TABLE survey_tracks ADD COLUMN IF NOT EXISTS status VARCHAR(30) NOT NULL DEFAULT 'in_progress'`,
		`ALTER TABLE survey_tracks ADD COLUMN IF NOT EXISTS color_hex VARCHAR(20) DEFAULT ''`,
		`CREATE INDEX IF NOT EXISTS idx_map_nodes_version_id ON map_nodes (version_id)`,
		`CREATE INDEX IF NOT EXISTS idx_map_nodes_version_building ON map_nodes (version_id, is_building)`,
		`CREATE INDEX IF NOT EXISTS idx_map_nodes_category_id ON map_nodes (category_id)`,
		`CREATE INDEX IF NOT EXISTS idx_map_nodes_building_node_id ON map_nodes (building_node_id)`,
		`CREATE INDEX IF NOT EXISTS idx_map_nodes_source_node_id ON map_nodes (source_node_id)`,
		`CREATE INDEX IF NOT EXISTS idx_map_edges_version_id ON map_edges (version_id)`,
		`CREATE INDEX IF NOT EXISTS idx_map_edges_from_node ON map_edges (from_node)`,
		`CREATE INDEX IF NOT EXISTS idx_map_edges_to_node ON map_edges (to_node)`,
		`CREATE INDEX IF NOT EXISTS idx_map_edges_version_active ON map_edges (version_id, is_active)`,
	}
	for _, stmt := range alterStatements {
		if err := DB.Exec(stmt).Error; err != nil {
			return fmt.Errorf("failed to alter map tables: %w", err)
		}
	}

	// 2. GORM AutoMigrate for new relational tables (never AutoMigrate PostGIS map_nodes/map_edges)
	if err := DB.AutoMigrate(
		&models.AdminSession{},
		&models.MapVersion{},
		&models.Category{},
		&models.Department{},
		&models.ServicePoint{},
		&models.Announcement{},
		&models.AuditLog{},
		&models.AnalyticsEvent{},
		&models.SearchEvent{},
		&models.UserFeedback{},
	); err != nil {
		return fmt.Errorf("failed to auto-migrate admin tables: %w", err)
	}

	if err := DB.Exec(`CREATE INDEX IF NOT EXISTS idx_analytics_events_created_type ON analytics_events (created_at, event_type)`).Error; err != nil {
		return fmt.Errorf("failed to create analytics composite index: %w", err)
	}

	if err := DB.Exec(`CREATE INDEX IF NOT EXISTS idx_search_events_created_type ON search_events (created_at, event_type)`).Error; err != nil {
		return fmt.Errorf("failed to create search_events composite index: %w", err)
	}

	if err := DB.Exec(`CREATE INDEX IF NOT EXISTS idx_user_feedbacks_created_status ON user_feedbacks (created_at DESC, status)`).Error; err != nil {
		return fmt.Errorf("failed to create user_feedbacks composite index: %w", err)
	}

	// Ensure optional announcement attachment & scheduling columns exist safely on existing databases
	announcementMigrations := []string{
		`ALTER TABLE announcements ADD COLUMN IF NOT EXISTS images JSONB NOT NULL DEFAULT '[]'::jsonb`,
		`ALTER TABLE announcements ADD COLUMN IF NOT EXISTS target_building_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE announcements ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ NULL`,
		`ALTER TABLE announcements ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NULL`,
		`CREATE INDEX IF NOT EXISTS idx_announcements_expires_at ON announcements(expires_at) WHERE expires_at IS NOT NULL`,
		`UPDATE announcements SET images = '[]'::jsonb WHERE images IS NULL`,
	}
	for _, stmt := range announcementMigrations {
		if err := DB.Exec(stmt).Error; err != nil {
			return fmt.Errorf("failed to alter announcements table: %w", err)
		}
	}

	// 2.5 Seed default Live Map Version (v1) and bind all existing unversioned nodes/edges to it
	var versionCount int64
	if err := DB.Model(&models.MapVersion{}).Count(&versionCount).Error; err == nil && versionCount == 0 {
		defaultVersion := models.MapVersion{
			Name:        "เวอร์ชันใช้งานจริง (v1)",
			Description: "เวอร์ชันแผนที่เริ่มต้นของโรงพยาบาลสกลนคร (จุด, เส้นเชื่อม และโมเดล 3D ตั้งต้น)",
			IsLive:      true,
		}
		if err := DB.Create(&defaultVersion).Error; err != nil {
			return fmt.Errorf("failed to create default map version: %w", err)
		}
		log.Printf("Created default live map version #%d (%s)", defaultVersion.ID, defaultVersion.Name)
	}

	// Ensure at least one version is marked is_live = true
	var liveVersion models.MapVersion
	if err := DB.Where("is_live = ?", true).Order("id ASC").First(&liveVersion).Error; err != nil {
		if err2 := DB.Order("id ASC").First(&liveVersion).Error; err2 == nil && liveVersion.ID > 0 {
			_ = DB.Model(&models.MapVersion{}).Where("id = ?", liveVersion.ID).Update("is_live", true).Error
			liveVersion.IsLive = true
		}
	}
	if liveVersion.ID > 0 {
		if err := DB.Exec(`UPDATE map_nodes SET version_id = ? WHERE version_id IS NULL OR version_id = 0`, liveVersion.ID).Error; err != nil {
			return fmt.Errorf("failed to backfill map_nodes.version_id: %w", err)
		}
		if err := DB.Exec(`UPDATE map_edges SET version_id = ? WHERE version_id IS NULL OR version_id = 0`, liveVersion.ID).Error; err != nil {
			return fmt.Errorf("failed to backfill map_edges.version_id: %w", err)
		}
		// Copy legacy 3D overrides JSON into versioned file inside private data/map3d directory if present
		legacy3D := "data/map3d/custom_3d_overrides.json"
		versioned3D := fmt.Sprintf("data/map3d/custom_3d_overrides_v%d.json", liveVersion.ID)
		if _, err := os.Stat(versioned3D); os.IsNotExist(err) {
			if raw, readErr := os.ReadFile(legacy3D); readErr == nil && len(raw) > 0 {
				_ = os.MkdirAll("data/map3d", 0o755)
				_ = os.WriteFile(versioned3D, raw, 0o644)
			}
		}
	}

	// 3. Seed Categories if empty
	var catCount int64
	if err := DB.Model(&models.Category{}).Count(&catCount).Error; err == nil && catCount == 0 {
		defaultCategories := []models.Category{
			{Name: "ฉุกเฉิน / OPD", Slug: "er_opd", ColorHex: "#A61B29", BadgeBg: "#FFE4E6", SortOrder: 1, ShowInLegend: true},
			{Name: "ตึก 8 ชั้น / เฉพาะทาง", Slug: "specialty", ColorHex: "#EAB308", BadgeBg: "#FEF9C3", SortOrder: 2, ShowInLegend: true},
			{Name: "ตรวจ / รังสี / กายภาพ", Slug: "diagnostic", ColorHex: "#1F8A70", BadgeBg: "#DBEAFE", SortOrder: 3, ShowInLegend: true},
			{Name: "เด็ก / สูติฯ (ตึกร่มเย็น)", Slug: "maternal_child", ColorHex: "#881337", BadgeBg: "#FCE7F3", SortOrder: 4, ShowInLegend: true},
			{Name: "ศูนย์หัวใจเพื่อแผ่นดิน", Slug: "heart_center", ColorHex: "#4A83B4", BadgeBg: "#DBEAFE", SortOrder: 5, ShowInLegend: true},
			{Name: "อาคารบริการและสนับสนุน", Slug: "support", ColorHex: "#6D4C41", BadgeBg: "#F1F5F9", SortOrder: 6, ShowInLegend: false},
		}
		if err := DB.Create(&defaultCategories).Error; err != nil {
			log.Printf("Warning: failed to seed categories: %v", err)
		} else {
			log.Printf("Seeded %d default categories", len(defaultCategories))
		}
	}

	// Helper to find an existing building node ID by substring match
	findBuildingID := func(keyword string) *uint {
		var node models.MapNode
		if err := DB.Where("is_building = true AND name ILIKE ?", "%"+keyword+"%").Order("id ASC").First(&node).Error; err == nil && node.ID > 0 {
			id := node.ID
			return &id
		}
		return nil
	}

	// 4. Seed Departments if empty (aligned with existing public building guides)
	var deptCount int64
	if err := DB.Model(&models.Department{}).Count(&deptCount).Error; err == nil && deptCount == 0 {
		type deptSeed struct {
			MatchBuilding  string
			Name           string
			Floor          string
			OperatingHours string
			Phone          string
			Keywords       string
		}
		seeds := []deptSeed{
			{"อุบัติเหตุฉุกเฉิน", "ห้องอุบัติเหตุฉุกเฉิน (ER)", "ชั้น 1", "ตลอด 24 ชั่วโมง", "1669 / 042-176-000", "ER, ฉุกเฉิน, อุบัติเหตุ, คัดกรอง"},
			{"อุบัติเหตุฉุกเฉิน", "ห้องตรวจผู้ป่วยนอกทั่วไป (OPD)", "ชั้น 1", "จ.-ศ. 08:30 - 16:30 น.", "042-176-000", "OPD, ผู้ป่วยนอก, ยื่นบัตร, ประกันสังคม"},
			{"อุบัติเหตุฉุกเฉิน", "คลินิกโรคผิวหนัง", "ชั้น 2", "จ.-ศ. 08:30 - 16:30 น.", "042-176-000", "ผิวหนัง, Dermatology"},
			{"อุบัติเหตุฉุกเฉิน", "คลินิกสูติ-นรีเวชกรรม", "ชั้น 3", "จ.-ศ. 08:30 - 16:30 น.", "042-176-000", "สูติ, นรีเวช, ฝากครรภ์"},
			{"อุบัติเหตุฉุกเฉิน", "คลินิกตา และ หู คอ จมูก (ENT)", "ชั้น 4", "จ.-ศ. 08:30 - 16:30 น.", "042-176-000", "ตา, จักษุ, หู คอ จมูก, ENT"},
			{"ร่มเย็น", "หอผู้ป่วยวิกฤตทารกแรกเกิด (NICU 1, 2)", "ชั้น 1", "ตลอด 24 ชั่วโมง", "042-176-000", "NICU, ทารกแรกเกิด"},
			{"ร่มเย็น", "หอผู้ป่วยวิกฤตเด็ก (PICU)", "ชั้น 2", "ตลอด 24 ชั่วโมง", "042-176-000", "PICU, เด็กวิกฤต"},
			{"ร่มเย็น", "หอผู้ป่วยกุมารเวชกรรม 2 และ 3", "ชั้น 4-5", "ตลอด 24 ชั่วโมง", "042-176-000", "กุมารเวชกรรม, หอผู้ป่วยเด็ก"},
			{"ร่มเย็น", "หอผู้ป่วยพิเศษ (Special Ward)", "ชั้น 10", "ตลอด 24 ชั่วโมง", "042-176-000", "ห้องพิเศษ, Special Ward"},
			{"ร่มธรรม", "ห้องยาผู้ป่วยใน", "ชั้น G", "ตลอด 24 ชั่วโมง", "042-176-000", "ห้องยา, จ่ายยาผู้ป่วยใน"},
			{"ร่มธรรม", "หอผู้ป่วยอายุรกรรม / MICU / Stroke", "ชั้น 1-4", "ตลอด 24 ชั่วโมง", "042-176-000", "MICU, Stroke, อายุรกรรม, IPD"},
			{"ร่มธรรม", "หอผู้ป่วยศัลยกรรม และ Trauma", "ชั้น 5-7", "ตลอด 24 ชั่วโมง", "042-176-000", "ศัลยกรรม, Trauma"},
			{"หัวใจเพื่อแผ่นดิน", "จุดชำระเงิน (การเงิน) และจุดรับยาผู้ป่วยนอก", "ชั้น 1", "จ.-ศ. 08:00 - 16:30 น.", "042-176-000", "การเงิน, ชำระเงิน, รับยา ชั้น 1"},
			{"หัวใจเพื่อแผ่นดิน", "ศูนย์โรคหัวใจ คลินิกนอกเวลา (SMC) และฟอกไต", "ชั้น 2-3", "จ.-ศ. 08:30 - 20:00 น.", "042-176-000", "หัวใจ, SMC, คลินิกนอกเวลา, ฟอกไต"},
			{"หัวใจเพื่อแผ่นดิน", "ห้องผ่าตัดหัวใจ (OR) และ CICU", "ชั้น 4", "ตลอด 24 ชั่วโมง", "042-176-000", "CICU, ผ่าตัดหัวใจ, OR"},
			{"รังสีรักษา", "ศูนย์ตรวจ MRI และ CT Scan", "ชั้น 1", "จ.-ศ. 08:30 - 16:30 น.", "042-176-000", "MRI, CT Scan, เอกซเรย์คอมพิวเตอร์"},
			{"รังสีรักษา", "หน่วยรังสีรักษาและเวชศาสตร์นิวเคลียร์", "ชั้น 2-4", "จ.-ศ. 08:30 - 16:30 น.", "042-176-000", "รังสีรักษา, ฉายแสง"},
			{"ศัลยกรรม คลอดผ่าตัด", "ห้องผ่าตัดกลาง (OR) และห้องคลอด", "ชั้น 1-3", "ตลอด 24 ชั่วโมง", "042-176-000", "ผ่าตัด, ห้องคลอด, OR"},
			{"วิเคราะห์ วิจัย บำบัด", "ห้องปฏิบัติการตรวจวิเคราะห์และเจาะเลือด (Lab)", "ชั้น 1-2", "จ.-ศ. 07:00 - 16:30 น.", "042-176-000", "เจาะเลือด, แล็บ, Lab, ตรวจเลือด"},
			{"ล้างไตทางช่องท้อง", "หน่วยล้างไตทางช่องท้อง (CAPD) และเอ็กซ์เรย์", "ชั้น 1-2", "จ.-ศ. 08:30 - 16:30 น.", "042-176-000", "CAPD, ล้างไต, X-Ray"},
			{"กายภาพบำบัด", "คลินิกกายภาพบำบัดและแพทย์แผนไทย", "ชั้น 1-2", "จ.-ศ. 08:30 - 16:30 น.", "042-176-000", "กายภาพบำบัด, แพทย์แผนไทย, เวชศาสตร์ฟื้นฟู"},
		}
		toInsert := make([]models.Department, 0, len(seeds))
		for _, s := range seeds {
			if nodeID := findBuildingID(s.MatchBuilding); nodeID != nil {
				toInsert = append(toInsert, models.Department{
					NodeID:         *nodeID,
					Name:           s.Name,
					Floor:          s.Floor,
					OperatingHours: s.OperatingHours,
					Phone:          s.Phone,
					Keywords:       s.Keywords,
				})
			}
		}
		if len(toInsert) > 0 {
			if err := DB.Create(&toInsert).Error; err != nil {
				log.Printf("Warning: failed to seed departments: %v", err)
			} else {
				log.Printf("Seeded %d default departments", len(toInsert))
			}
		}
	}

	// 5. Seed Service Points if empty (matches existing ServiceDirectory.tsx data)
	var spCount int64
	if err := DB.Model(&models.ServicePoint{}).Count(&spCount).Error; err == nil && spCount == 0 {
		erNodeID := findBuildingID("อุบัติเหตุฉุกเฉิน")
		defaultServices := []models.ServicePoint{
			{
				NodeID:      erNodeID,
				Type:        "emergency",
				Name:        "สายด่วนเจ็บป่วยฉุกเฉิน 1669",
				Description: "ให้บริการตลอด 24 ชั่วโมง สำหรับผู้ป่วยฉุกเฉินวิกฤตและอุบัติเหตุ",
				Phone:       "1669",
				IsActive:    true,
			},
			{
				NodeID:      erNodeID,
				Type:        "info",
				Name:        "ประชาสัมพันธ์ รพ.สกลนคร",
				Description: "สอบถามข้อมูลอาคาร แผนกบริการ สิทธิการรักษา และเยี่ยมผู้ป่วย",
				Phone:       "042-176-000",
				IsActive:    true,
			},
			{
				NodeID:      erNodeID,
				Type:        "opd",
				Name:        "ห้องตรวจผู้ป่วยนอก (OPD)",
				Description: "วันจันทร์ – ศุกร์ เวลา 08:30 – 16:30 น. (ยื่นบัตรตั้งแต่ 06:30 น.)",
				Phone:       "042-176-000",
				IsActive:    true,
			},
			{
				NodeID:      erNodeID,
				Type:        "wheelchair",
				Name:        "จุดบริการรถเข็นและผู้สูงอายุ",
				Description: "สามารถติดต่อขอรับบริการรถเข็นได้ที่จุดคัดกรองหน้าอาคารผู้ป่วยนอกและตึกอุบัติเหตุฉุกเฉิน",
				Phone:       "042-176-000",
				IsActive:    true,
			},
		}
		if err := DB.Create(&defaultServices).Error; err != nil {
			log.Printf("Warning: failed to seed service points: %v", err)
		} else {
			log.Printf("Seeded %d default service points", len(defaultServices))
		}
	}

	// 6. Seed Default Announcement if empty
	var annCount int64
	if err := DB.Model(&models.Announcement{}).Count(&annCount).Error; err == nil && annCount == 0 {
		defaultAnnouncements := []models.Announcement{
			{
				Title:    "ยินดีต้อนรับสู่ระบบนำทางโรงพยาบาลสกลนคร",
				Message:  "ผู้รับบริการสามารถค้นหาชื่อตึกหรือชื่อแผนกเพื่อนำทางเดินเท้าแบบ 3D และใช้ทางเชื่อมมีหลังคาได้ตลอดเส้นทาง",
				Level:    "info",
				IsActive: true,
			},
		}
		if err := DB.Create(&defaultAnnouncements).Error; err != nil {
			log.Printf("Warning: failed to seed announcements: %v", err)
		} else {
			log.Printf("Seeded %d default announcements", len(defaultAnnouncements))
		}
	}

	// 6.5 Create system_migrations table so one-time seed/relocation migrations never overwrite admin edits on restart
	if err := DB.Exec(`
		CREATE TABLE IF NOT EXISTS system_migrations (
			key TEXT PRIMARY KEY,
			applied_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
		);
	`).Error; err != nil {
		return fmt.Errorf("failed to create system_migrations table: %w", err)
	}

	runOnceMigration := func(key string, fn func() error) error {
		var exists int64
		if err := DB.Raw(`SELECT COUNT(*) FROM system_migrations WHERE key = ?`, key).Scan(&exists).Error; err != nil {
			return err
		}
		if exists > 0 {
			return nil
		}
		if err := fn(); err != nil {
			return err
		}
		if err := DB.Exec(`INSERT INTO system_migrations (key) VALUES (?) ON CONFLICT (key) DO NOTHING`, key).Error; err != nil {
			return err
		}
		log.Printf("Applied one-time migration: %s", key)
		return nil
	}

	// 7. One-time backfill for existing buildings (building_code, badge_label, floor_range, service_status, category_id)
	if err := runOnceMigration("backfill_building_metadata_v1", backfillBuildingMetadata); err != nil {
		log.Printf("Warning: failed to backfill building metadata: %v", err)
	}

	// 8. One-time hospital building name updates, department relocations to ตึก 10 ชั้น (ตึกร่มเย็น), and public notice
	if err := runOnceMigration("apply_latest_hospital_relocations_v1", applyLatestHospitalRelocations); err != nil {
		log.Printf("Warning: failed to apply hospital relocations: %v", err)
	}

	// 9. Create quick_menu_buttons table (non-destructive) and seed default top shortcut chips when empty
	if err := migrateAndSeedQuickMenuButtons(liveVersion.ID); err != nil {
		log.Printf("Warning: failed to migrate/seed quick menu buttons: %v", err)
	}

	// 10. Create map_legend_items table (non-destructive) and seed default building color legend items when empty
	if err := migrateAndSeedMapLegendItems(); err != nil {
		log.Printf("Warning: failed to migrate/seed map legend items: %v", err)
	}

	// 11. Create node_id_aliases table for stable printed QR resolution across map version publishes
	aliasMigrations := []string{
		`CREATE TABLE IF NOT EXISTS node_id_aliases (
			old_node_id INTEGER PRIMARY KEY,
			current_node_id INTEGER NOT NULL,
			updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE INDEX IF NOT EXISTS idx_node_id_aliases_current_node_id ON node_id_aliases (current_node_id)`,
	}
	for _, stmt := range aliasMigrations {
		if err := DB.Exec(stmt).Error; err != nil {
			log.Printf("Warning: failed to migrate node_id_aliases: %v", err)
		}
	}

	// 12. Enforce single LIVE map version at DB level safely without mutating existing rows or crashing startup
	var liveVersionCount int64
	if err := DB.Model(&models.MapVersion{}).Where("is_live = ?", true).Count(&liveVersionCount).Error; err != nil {
		log.Printf("Warning: failed to count live map_versions before creating unique index: %v", err)
	} else if liveVersionCount <= 1 {
		if idxErr := DB.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_map_versions_single_live ON map_versions (is_live) WHERE is_live = true`).Error; idxErr != nil {
			log.Printf("Warning: failed to create idx_map_versions_single_live: %v", idxErr)
		}
	} else {
		log.Printf("Warning: found %d map_versions with is_live = true; skipping idx_map_versions_single_live creation until resolved", liveVersionCount)
	}

	// 13. Non-destructive integrity constraints on map_nodes and map_edges (guarded so legacy restores never crash startup)
	var badCatCount int64
	if err := DB.Raw(`
		SELECT COUNT(*) FROM map_nodes n
		LEFT JOIN categories c ON c.id = n.category_id
		WHERE n.category_id IS NOT NULL AND c.id IS NULL
	`).Scan(&badCatCount).Error; err != nil {
		log.Printf("Warning: failed to check map_nodes.category_id before adding FK: %v", err)
	} else if badCatCount == 0 {
		if fkErr := DB.Exec(`
			DO $$
			BEGIN
				IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_map_nodes_category_id') THEN
					ALTER TABLE map_nodes
						ADD CONSTRAINT fk_map_nodes_category_id
						FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL;
				END IF;
			END $$;
		`).Error; fkErr != nil {
			log.Printf("Warning: failed to create fk_map_nodes_category_id: %v", fkErr)
		}
	} else {
		log.Printf("Warning: found %d map_nodes with invalid category_id; skipping fk_map_nodes_category_id", badCatCount)
	}

	var selfLoopCount int64
	if err := DB.Raw(`SELECT COUNT(*) FROM map_edges WHERE from_node = to_node`).Scan(&selfLoopCount).Error; err != nil {
		log.Printf("Warning: failed to check map_edges self-loops before adding CHECK: %v", err)
	} else if selfLoopCount == 0 {
		if chkErr := DB.Exec(`
			DO $$
			BEGIN
				IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_map_edges_no_self_loop') THEN
					ALTER TABLE map_edges
						ADD CONSTRAINT chk_map_edges_no_self_loop
						CHECK (from_node <> to_node);
				END IF;
			END $$;
		`).Error; chkErr != nil {
			log.Printf("Warning: failed to create chk_map_edges_no_self_loop: %v", chkErr)
		}
	} else {
		log.Printf("Warning: found %d self-loop map_edges; skipping chk_map_edges_no_self_loop", selfLoopCount)
	}

	var dupEdgeGroups int64
	if err := DB.Raw(`
		SELECT COUNT(*) FROM (
			SELECT version_id, LEAST(from_node, to_node), GREATEST(from_node, to_node)
			FROM map_edges GROUP BY 1, 2, 3 HAVING COUNT(*) > 1
		) t
	`).Scan(&dupEdgeGroups).Error; err != nil {
		log.Printf("Warning: failed to check duplicate undirected map_edges before adding unique index: %v", err)
	} else if dupEdgeGroups == 0 {
		if idxErr := DB.Exec(`
			CREATE UNIQUE INDEX IF NOT EXISTS idx_map_edges_unique_undirected
			ON map_edges (version_id, LEAST(from_node, to_node), GREATEST(from_node, to_node))
		`).Error; idxErr != nil {
			log.Printf("Warning: failed to create idx_map_edges_unique_undirected: %v", idxErr)
		}
	} else {
		log.Printf("Warning: found %d duplicate undirected map_edges group(s); skipping idx_map_edges_unique_undirected", dupEdgeGroups)
	}

	return nil
}

func migrateAndSeedMapLegendItems() error {
	createSQL := `
		CREATE TABLE IF NOT EXISTS map_legend_items (
			id SERIAL PRIMARY KEY,
			label_th TEXT NOT NULL,
			label_en TEXT NOT NULL DEFAULT '',
			color VARCHAR(16) NOT NULL DEFAULT '#0F766E',
			sort_order INT NOT NULL DEFAULT 0,
			is_visible BOOLEAN NOT NULL DEFAULT TRUE,
			created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
		);
		DO $$
		BEGIN
			IF EXISTS (
				SELECT 1 FROM information_schema.columns
				WHERE table_schema = 'public' AND table_name = 'map_legend_items'
				  AND column_name = 'created_at' AND data_type = 'timestamp without time zone'
			) THEN
				ALTER TABLE map_legend_items
					ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at AT TIME ZONE 'Asia/Bangkok',
					ALTER COLUMN updated_at TYPE TIMESTAMPTZ USING updated_at AT TIME ZONE 'Asia/Bangkok';
			END IF;
		END $$;
	`
	if err := DB.Exec(createSQL).Error; err != nil {
		return fmt.Errorf("failed to create map_legend_items table: %w", err)
	}

	var count int64
	if err := DB.Model(&models.MapLegendItem{}).Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return nil
	}

	defaults := []models.MapLegendItem{
		{
			LabelTh:   "ฉุกเฉิน / OPD",
			LabelEn:   "Emergency / OPD",
			Color:     "#A61B29",
			SortOrder: 1,
			IsVisible: true,
		},
		{
			LabelTh:   "ตึก 8 ชั้น / เฉพาะทาง",
			LabelEn:   "8-Floor / Specialty",
			Color:     "#EAB308",
			SortOrder: 2,
			IsVisible: true,
		},
		{
			LabelTh:   "ตรวจ / รังสี / กายภาพ",
			LabelEn:   "Diagnostic / Radiology / Rehab",
			Color:     "#1F8A70",
			SortOrder: 3,
			IsVisible: true,
		},
		{
			LabelTh:   "เด็ก / สูติฯ (ตึกร่มเย็น)",
			LabelEn:   "Pediatrics / OB (Romyen)",
			Color:     "#881337",
			SortOrder: 4,
			IsVisible: true,
		},
		{
			LabelTh:   "ศูนย์หัวใจเพื่อแผ่นดิน",
			LabelEn:   "Heart Center",
			Color:     "#4A83B4",
			SortOrder: 5,
			IsVisible: true,
		},
		{
			LabelTh:   "อาคารบริการและสนับสนุน",
			LabelEn:   "Support & Service Buildings",
			Color:     "#6D4C41",
			SortOrder: 6,
			IsVisible: true,
		},
	}

	if err := DB.Create(&defaults).Error; err != nil {
		return fmt.Errorf("failed to seed map_legend_items: %w", err)
	}
	log.Printf("Seeded %d default map_legend_items", len(defaults))
	return nil
}

func migrateAndSeedQuickMenuButtons(liveVersionID uint) error {
	createSQL := `
		CREATE TABLE IF NOT EXISTS quick_menu_buttons (
			id SERIAL PRIMARY KEY,
			label TEXT NOT NULL,
			label_en TEXT DEFAULT '',
			icon TEXT NOT NULL DEFAULT 'Building2',
			icon_color TEXT NOT NULL DEFAULT '#0f766e',
			building_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
			sort_order INT NOT NULL DEFAULT 0,
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
		);
		DO $$
		BEGIN
			IF EXISTS (
				SELECT 1 FROM information_schema.columns
				WHERE table_schema = 'public' AND table_name = 'quick_menu_buttons'
				  AND column_name = 'created_at' AND data_type = 'timestamp without time zone'
			) THEN
				ALTER TABLE quick_menu_buttons
					ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at AT TIME ZONE 'Asia/Bangkok',
					ALTER COLUMN updated_at TYPE TIMESTAMPTZ USING updated_at AT TIME ZONE 'Asia/Bangkok';
			END IF;
		END $$;
	`
	if err := DB.Exec(createSQL).Error; err != nil {
		return fmt.Errorf("failed to create quick_menu_buttons table: %w", err)
	}

	var count int64
	if err := DB.Model(&models.QuickMenuButton{}).Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return nil
	}

	// Load live buildings (with departments) so we can match initial building_ids automatically
	var liveBuildings []models.MapNode
	query := DB.Preload("Departments").Where("is_building = true").Order("id ASC")
	if liveVersionID > 0 {
		query = query.Where("version_id = ?", liveVersionID)
	}
	_ = query.Find(&liveBuildings).Error

	matchBuildingIDs := func(terms ...string) models.JSONB {
		matched := make([]uint, 0)
		seen := make(map[uint]bool)
		for _, b := range liveBuildings {
			haystack := strings.ToLower(b.Name + " " + b.Keywords + " " + b.BadgeLabel + " " + b.IndoorGuide)
			for _, d := range b.Departments {
				haystack += " " + strings.ToLower(d.Name+" "+d.Keywords)
			}
			for _, term := range terms {
				if strings.Contains(haystack, strings.ToLower(term)) {
					if !seen[b.ID] {
						seen[b.ID] = true
						matched = append(matched, b.ID)
					}
					break
				}
			}
		}
		raw, err := json.Marshal(matched)
		if err != nil {
			return models.JSONB("[]")
		}
		return models.JSONB(raw)
	}

	defaults := []models.QuickMenuButton{
		{
			Label:       "ฉุกเฉิน ER",
			LabelEn:     "Emergency ER",
			Icon:        "HeartPulse",
			IconColor:   "#BE123C",
			BuildingIDs: matchBuildingIDs("ฉุกเฉิน", "er", "อุบัติเหตุ"),
			SortOrder:   1,
			IsActive:    true,
		},
		{
			Label:       "ผู้ป่วยนอก",
			LabelEn:     "Outpatient",
			Icon:        "Stethoscope",
			IconColor:   "#0F766E",
			BuildingIDs: matchBuildingIDs("ผู้ป่วยนอก", "opd"),
			SortOrder:   2,
			IsActive:    true,
		},
		{
			Label:       "รับยา / การเงิน",
			LabelEn:     "Pharmacy / Cashier",
			Icon:        "Pill",
			IconColor:   "#2563EB",
			BuildingIDs: matchBuildingIDs("รับยา", "เภสัช", "การเงิน"),
			SortOrder:   3,
			IsActive:    true,
		},
		{
			Label:       "ตรวจ / รังสี",
			LabelEn:     "Exams / Radiology",
			Icon:        "Activity",
			IconColor:   "#047857",
			BuildingIDs: matchBuildingIDs("รังสี", "เอกซเรย์", "x-ray", "mri", "วิเคราะห์", "ตรวจ"),
			SortOrder:   4,
			IsActive:    true,
		},
		{
			Label:       "เด็ก / สูติฯ",
			LabelEn:     "Pediatrics / OB",
			Icon:        "Baby",
			IconColor:   "#9F1239",
			BuildingIDs: matchBuildingIDs("ร่มเย็น", "กุมาร", "สูติ", "เด็ก"),
			SortOrder:   5,
			IsActive:    true,
		},
	}

	if err := DB.Create(&defaults).Error; err != nil {
		return fmt.Errorf("failed to seed quick_menu_buttons: %w", err)
	}
	log.Printf("Seeded %d default quick_menu_buttons", len(defaults))
	return nil
}

// applyLatestHospitalRelocations idempotently:
//  1. Ensures "อาคารรังสีรักษา" name is clean and "อาคารศูนย์แพทยศาสตรศึกษาชั้นคลินิก โรงพยาบาลสกลนคร" exists.
//  2. Relocates departments & keywords from "อาคารผู้ป่วย ตา หู คอ จมูก / ผู้ป่วยหนักศัลยกรรม" and
//     "อาคารผู้ป่วยกุมารเวชกรรม 1, 2" to "ตึก 10 ชั้น (ตึกร่มเย็น)", marking old buildings as relocated.
//  3. Ensures an active announcement informs visitors of the relocation.
func applyLatestHospitalRelocations() error {
	// 1. Clean "อาคารรังสีรักษา" name (keep MRI in keywords)
	_ = DB.Exec(`
		UPDATE map_nodes
		SET name = 'อาคารรังสีรักษา'
		WHERE is_building = true AND name = 'อาคารรังสีรักษา / ศูนย์ MRI'
	`).Error

	// Resolve category IDs for support / specialty
	var supportCat models.Category
	_ = DB.Where("slug = ?", "support").First(&supportCat).Error
	var supportCatID *uint
	if supportCat.ID > 0 {
		idCopy := supportCat.ID
		supportCatID = &idCopy
	}

	// Process each map version independently
	var versions []models.MapVersion
	if err := DB.Order("id ASC").Find(&versions).Error; err != nil {
		return err
	}

	for _, ver := range versions {
		// 1b. Ensure "อาคารศูนย์แพทยศาสตรศึกษาชั้นคลินิก โรงพยาบาลสกลนคร" exists in this version
		var medEdCount int64
		DB.Model(&models.MapNode{}).
			Where("version_id = ? AND name ILIKE ?", ver.ID, "%ศูนย์แพทยศาสตรศึกษา%").
			Count(&medEdCount)
		if medEdCount == 0 {
			_ = DB.Exec(`
				INSERT INTO map_nodes (version_id, name, is_building, node_type, badge_label, floor_range, service_status, category_id, keywords, indoor_guide, image_url, image_urls, lat, lng, geom)
				VALUES (?, ?, true, 'building', 'ศูนย์แพทย์ฯ', '1 - 4', 'open', ?, ?, ?, '', '[]'::jsonb, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326))
			`,
				ver.ID,
				"อาคารศูนย์แพทยศาสตรศึกษาชั้นคลินิก โรงพยาบาลสกลนคร",
				supportCatID,
				"ศูนย์แพทยศาสตรศึกษาชั้นคลินิก, ศูนย์แพทย์, นักศึกษาแพทย์, ห้องประชุม, ฝั่งสระหนองจอก",
				"ตั้งอยู่ฝั่งทิศตะวันตกเฉียงเหนือ ติดสระหนองจอกและลานจอดรถฝั่งซ้าย",
				17.16483,
				104.15584,
				104.15584,
				17.16483,
			).Error
		}

		// 1c. Ensure "อาคารศูนย์แพทยศาสตรศึกษาชั้นคลินิก" is connected to the walkway graph (via อาคารรังสีรักษา)
		var medEdNode models.MapNode
		if err := DB.Where("version_id = ? AND name ILIKE ?", ver.ID, "%ศูนย์แพทยศาสตรศึกษา%").
			Order("id ASC").First(&medEdNode).Error; err == nil && medEdNode.ID > 0 {
			var existingEdgeCount int64
			DB.Model(&models.MapEdge{}).
				Where("version_id = ? AND (from_node = ? OR to_node = ?)", ver.ID, medEdNode.ID, medEdNode.ID).
				Count(&existingEdgeCount)
			if existingEdgeCount == 0 {
				var radNode models.MapNode
				if err := DB.Where("version_id = ? AND is_building = true AND name ILIKE ?", ver.ID, "%รังสีรักษา%").
					Order("id ASC").First(&radNode).Error; err == nil && radNode.ID > 0 {
					_ = DB.Exec(`
						INSERT INTO map_edges (version_id, from_node, to_node, distance_m, is_active, is_wheelchair_friendly, is_covered, is_indoor_passthrough, instruction, closure_reason, geom)
						SELECT ?, ?, ?,
						       ROUND(ST_Distance(a.geom::geography, b.geom::geography)::numeric, 2),
						       true, true, false, false,
						       'เดินตามถนนด้านทิศเหนือผ่านสระหนองจอก', '',
						       ST_MakeLine(a.geom, b.geom)
						FROM map_nodes a, map_nodes b
						WHERE a.id = ? AND b.id = ?
					`, ver.ID, medEdNode.ID, radNode.ID, medEdNode.ID, radNode.ID).Error
				}
			}
		}

		// 2. Find target "ตึก 10 ชั้น (ตึกร่มเย็น)" in this version
		var romyen models.MapNode
		if err := DB.Where("version_id = ? AND is_building = true AND (name ILIKE ? OR name ILIKE ?)", ver.ID, "%ร่มเย็น%", "%10 ชั้น%").
			Order("id ASC").First(&romyen).Error; err != nil || romyen.ID == 0 {
			continue
		}

		// Find the 2 old buildings in this version
		var oldBuildings []models.MapNode
		DB.Where("version_id = ? AND is_building = true AND (name ILIKE ? OR name ILIKE ? OR name ILIKE ?)",
			ver.ID, "%ตา หู คอ จมูก%", "%ผู้ป่วยหนักศัลยกรรม%", "%กุมารเวชกรรม 1%").
			Order("id ASC").Find(&oldBuildings)

		for _, oldB := range oldBuildings {
			if oldB.ID == romyen.ID {
				continue
			}
			// Move any existing departments from old building to ตึก 10 ชั้น (ตึกร่มเย็น)
			_ = DB.Model(&models.Department{}).
				Where("node_id = ?", oldB.ID).
				Update("node_id", romyen.ID).Error

			// Mark old building as relocated so patients don't walk to the old building
			_ = DB.Exec(`
				UPDATE map_nodes
				SET service_status = 'maintenance',
				    indoor_guide = 'ย้ายบริการไปที่ ตึก 10 ชั้น (ตึกร่มเย็น)',
				    keywords = 'ย้ายบริการไปที่ ตึก 10 ชั้น (ตึกร่มเย็น)'
				WHERE id = ?
			`, oldB.ID).Error
		}

		// Ensure relocated departments exist on ตึก 10 ชั้น (ตึกร่มเย็น)
		relocatedDepts := []struct {
			Name     string
			Floor    string
			Hours    string
			Keywords string
		}{
			{"หอผู้ป่วย ตา หู คอ จมูก (ENT)", "ชั้น 6", "ตลอด 24 ชั่วโมง", "ตา, หู คอ จมูก, ENT, จักษุ, ย้ายจากอาคารเดิม"},
			{"หอผู้ป่วยหนักศัลยกรรม (SICU)", "ชั้น 3", "ตลอด 24 ชั่วโมง", "ผู้ป่วยหนักศัลยกรรม, SICU, ไอซียูศัลยกรรม"},
			{"หอผู้ป่วยกุมารเวชกรรม 1, 2", "ชั้น 4-5", "ตลอด 24 ชั่วโมง", "กุมารเวชกรรม 1, กุมารเวชกรรม 2, หอผู้ป่วยเด็ก, เด็ก"},
		}
		for _, rd := range relocatedDepts {
			var cnt int64
			DB.Model(&models.Department{}).
				Where("node_id = ? AND name = ?", romyen.ID, rd.Name).
				Count(&cnt)
			if cnt == 0 {
				_ = DB.Create(&models.Department{
					NodeID:         romyen.ID,
					Name:           rd.Name,
					Floor:          rd.Floor,
					OperatingHours: rd.Hours,
					Phone:          "042-176-000",
					Keywords:       rd.Keywords,
				}).Error
			}
		}

		// Merge relocated keywords into ตึก 10 ชั้น (ตึกร่มเย็น)
		extraKWs := []string{"ตา", "หู คอ จมูก", "ENT", "ผู้ป่วยหนักศัลยกรรม", "SICU", "กุมารเวชกรรม 1", "กุมารเวชกรรม 2"}
		nextKW := romyen.Keywords
		changedKW := false
		for _, kw := range extraKWs {
			if !strings.Contains(strings.ToLower(nextKW), strings.ToLower(kw)) {
				if strings.TrimSpace(nextKW) == "" {
					nextKW = kw
				} else {
					nextKW = nextKW + ", " + kw
				}
				changedKW = true
			}
		}
		if changedKW {
			_ = DB.Exec(`UPDATE map_nodes SET keywords = ? WHERE id = ?`, nextKW, romyen.ID).Error
		}
	}

	// 3. Ensure active announcement informing visitors about the relocation
	const relocationTitle = "แจ้งย้ายแผนกไปยัง ตึก 10 ชั้น (ตึกร่มเย็น)"
	var annCnt int64
	DB.Model(&models.Announcement{}).Where("title = ?", relocationTitle).Count(&annCnt)
	if annCnt == 0 {
		_ = DB.Create(&models.Announcement{
			Title:    relocationTitle,
			Message:  "แผนกจากอาคารผู้ป่วย ตา หู คอ จมูก / ผู้ป่วยหนักศัลยกรรม และอาคารผู้ป่วยกุมารเวชกรรม 1, 2 ย้ายไปให้บริการที่ ตึก 10 ชั้น (ตึกร่มเย็น) แล้ว",
			Level:    "info",
			IsActive: true,
		}).Error
	}

	return nil
}

// inferBuildingMetadata infers a category slug, default badge label, default floor range,
// and default service status from a building's name and keywords ONLY (excluding indoor_guide
// so phrases like "ใกล้กับอาคารผู้ป่วยกุมารเวชกรรม" do not miscategorize nearby buildings).
// Unmatched buildings intentionally return slug = "" so category_id stays NULL instead of
// being dumped into `specialty` ("ตึก 8 ชั้น / เฉพาะทาง").
func inferBuildingMetadata(name, kw string, catIDBySlug map[string]uint) (matchedSlug, defaultBadge, defaultFloors, defaultStatus string) {
	nameLower := strings.ToLower(name)
	matchText := strings.ToLower(name + " " + kw)

	if strings.Contains(nameLower, "ฉุกเฉิน") || strings.Contains(nameLower, "อุบัติเหตุ") || strings.Contains(nameLower, "er") {
		defaultStatus = "open_24h"
	} else {
		defaultStatus = "open"
	}

	switch {
	case strings.Contains(nameLower, "10 ชั้น") || strings.Contains(nameLower, "ร่มเย็น"):
		matchedSlug = "maternal_child"
		defaultBadge = "10 ชั้น"
		defaultFloors = "1 - 10"
	case strings.Contains(nameLower, "8 ชั้น") || strings.Contains(nameLower, "ร่มธรรม"):
		matchedSlug = "specialty"
		defaultBadge = "8 ชั้น"
		defaultFloors = "G - 7"
	case strings.Contains(nameLower, "หัวใจเพื่อแผ่นดิน"):
		if _, ok := catIDBySlug["heart_center"]; ok {
			matchedSlug = "heart_center"
		}
		defaultBadge = "CICU"
		defaultFloors = "1 - 4"
	case strings.Contains(nameLower, "ฉุกเฉิน") || strings.Contains(nameLower, "อุบัติเหตุ"):
		matchedSlug = "er_opd"
		defaultBadge = "ER / OPD"
		defaultFloors = "1 - 9"
	case strings.Contains(nameLower, "รังสีรักษา") || strings.Contains(nameLower, "mri"):
		matchedSlug = "diagnostic"
		defaultBadge = "MRI"
		defaultFloors = "1 - 4"
	case strings.Contains(nameLower, "วิเคราะห์"):
		matchedSlug = "diagnostic"
		defaultBadge = "LAB"
		defaultFloors = "1 - 2"
	case strings.Contains(nameLower, "ล้างไต") || strings.Contains(nameLower, "เอ็กซ์เรย์"):
		matchedSlug = "diagnostic"
		defaultBadge = "X-Ray"
		defaultFloors = "1 - 2"
	case strings.Contains(nameLower, "กายภาพ"):
		matchedSlug = "diagnostic"
		defaultBadge = "กายภาพ"
		defaultFloors = "1 - 2"
	case strings.Contains(matchText, "เด็ก") || strings.Contains(matchText, "กุมาร") || strings.Contains(matchText, "สูติ") || strings.Contains(matchText, "คลอด"):
		matchedSlug = "maternal_child"
		defaultBadge = "เด็ก / สูติฯ"
	case strings.Contains(matchText, "เภสัช") || strings.Contains(matchText, "ร่มโพธิ์") || strings.Contains(matchText, "จ่ายกลาง") || strings.Contains(matchText, "ร่มฟ้า") || strings.Contains(matchText, "ร่มฉัตร"):
		matchedSlug = "support"
		defaultBadge = "บริการ"
	default:
		matchedSlug = ""
		defaultBadge = "อาคาร"
	}

	return matchedSlug, defaultBadge, defaultFloors, defaultStatus
}

// backfillBuildingMetadata populates default badge_label, floor_range, service_status,
// and category_id for existing building rows without overwriting any values already set by admins.
func backfillBuildingMetadata() error {
	var cats []models.Category
	if err := DB.Order("sort_order ASC, id ASC").Find(&cats).Error; err != nil {
		return err
	}
	catIDBySlug := make(map[string]uint, len(cats))
	for _, c := range cats {
		catIDBySlug[strings.ToLower(strings.TrimSpace(c.Slug))] = c.ID
	}

	var buildings []models.MapNode
	if err := DB.Where("is_building = true").Order("id ASC").Find(&buildings).Error; err != nil {
		return err
	}

	updatedCount := 0
	for _, b := range buildings {
		matchedSlug, defaultBadge, defaultFloors, defaultStatus := inferBuildingMetadata(b.Name, b.Keywords, catIDBySlug)

		nextBadge := strings.TrimSpace(b.BadgeLabel)
		nextFloors := strings.TrimSpace(b.FloorRange)
		nextStatus := strings.TrimSpace(b.ServiceStatus)
		nextCatID := b.CategoryID

		if nextStatus == "" {
			nextStatus = defaultStatus
		}
		if nextBadge == "" && defaultBadge != "" {
			nextBadge = defaultBadge
		}
		if nextFloors == "" && defaultFloors != "" {
			nextFloors = defaultFloors
		}

		if nextCatID == nil && matchedSlug != "" {
			if cid, ok := catIDBySlug[matchedSlug]; ok {
				cCopy := cid
				nextCatID = &cCopy
			}
		}

		changed := nextBadge != b.BadgeLabel ||
			nextFloors != b.FloorRange ||
			nextStatus != b.ServiceStatus ||
			(b.CategoryID == nil && nextCatID != nil)

		if changed {
			if err := DB.Exec(`
				UPDATE map_nodes
				SET badge_label = ?,
				    floor_range = ?,
				    service_status = ?,
				    category_id = ?
				WHERE id = ?
			`, nextBadge, nextFloors, nextStatus, nextCatID, b.ID).Error; err != nil {
				return err
			}
			updatedCount++
		}
	}

	if updatedCount > 0 {
		log.Printf("Backfilled building metadata for %d existing buildings", updatedCount)
	}
	return nil
}

// PruneOldAuditLogs deletes edit history entries older than 7 days while safely preserving
// the latest 3 records per target (entity_type, entity_id) so history never appears empty.
func PruneOldAuditLogs() (int64, error) {
	if DB == nil {
		return 0, errors.New("database connection is not initialized")
	}

	result := DB.Exec(`
		WITH ranked AS (
			SELECT
				id,
				created_at,
				ROW_NUMBER() OVER (
					PARTITION BY entity_type, entity_id
					ORDER BY created_at DESC, id DESC
				) AS rn
			FROM audit_logs
		)
		DELETE FROM audit_logs
		WHERE id IN (
			SELECT id
			FROM ranked
			WHERE created_at < NOW() - INTERVAL '7 days'
			  AND rn > 3
		)
	`)
	if result.Error != nil {
		return 0, fmt.Errorf("failed to prune audit_logs older than 7 days: %w", result.Error)
	}

	if result.RowsAffected > 0 {
		log.Printf("[Retention] Cleaned up %d history entries older than 7 days", result.RowsAffected)
	}
	return result.RowsAffected, nil
}

// PruneStaleAdminSessions deletes expired or revoked admin_sessions older than 7 days.
func PruneStaleAdminSessions() (int64, error) {
	if DB == nil {
		return 0, errors.New("database connection is not initialized")
	}

	result := DB.Exec(`
		DELETE FROM admin_sessions
		WHERE expires_at < NOW() - INTERVAL '7 days'
		   OR (revoked = true AND updated_at < NOW() - INTERVAL '7 days')
	`)
	if result.Error != nil {
		return 0, fmt.Errorf("failed to prune stale admin_sessions: %w", result.Error)
	}
	if result.RowsAffected > 0 {
		log.Printf("[Retention] Cleaned up %d stale admin session(s)", result.RowsAffected)
	}
	return result.RowsAffected, nil
}

// AnalyticsRetentionDays defines how many days raw anonymous analytics events are retained.
const AnalyticsRetentionDays = 180

// SearchEventRetentionDays defines how many days intentional user search events are retained.
const SearchEventRetentionDays = 90

// SearchEventMaxRows defines the hard row cap for the search_events table.
const SearchEventMaxRows = 20000

// AnalyticsRetentionCutoff returns the timestamp before which analytics_events rows are eligible for pruning.
func AnalyticsRetentionCutoff(now time.Time) time.Time {
	return now.UTC().AddDate(0, 0, -AnalyticsRetentionDays)
}

// SearchEventRetentionCutoff returns the timestamp before which search_events rows are eligible for pruning.
func SearchEventRetentionCutoff(now time.Time) time.Time {
	return now.UTC().AddDate(0, 0, -SearchEventRetentionDays)
}

// PruneSearchEvents deletes search_events older than 90 days and trims oldest rows above maxRows.
func PruneSearchEvents(db *gorm.DB, maxRows int, nowOverride ...time.Time) (int64, int64, error) {
	if db == nil {
		return 0, 0, errors.New("database connection is not initialized")
	}
	now := time.Now().UTC()
	if len(nowOverride) > 0 && !nowOverride[0].IsZero() {
		now = nowOverride[0].UTC()
	}
	cutoff := SearchEventRetentionCutoff(now)

	ageRes := db.Exec(`DELETE FROM search_events WHERE created_at < ?`, cutoff)
	if ageRes.Error != nil {
		return 0, 0, fmt.Errorf("failed to prune search_events older than %d days: %w", SearchEventRetentionDays, ageRes.Error)
	}
	deletedByAge := ageRes.RowsAffected

	var deletedByCap int64
	if maxRows > 0 {
		capRes := db.Exec(`
			DELETE FROM search_events
			WHERE id IN (
				SELECT id
				FROM search_events
				ORDER BY created_at DESC, id DESC
				OFFSET ?
			)
		`, maxRows)
		if capRes.Error != nil {
			return deletedByAge, 0, fmt.Errorf("failed to enforce search_events row cap (%d): %w", maxRows, capRes.Error)
		}
		deletedByCap = capRes.RowsAffected
	}

	if deletedByAge > 0 || deletedByCap > 0 {
		log.Printf("[Retention] Cleaned up search_events: %d older than %d days, %d over %d-row cap",
			deletedByAge, SearchEventRetentionDays, deletedByCap, maxRows)
	}
	return deletedByAge, deletedByCap, nil
}

// PruneOldAnalyticsEvents deletes raw analytics_events rows older than 180 days.
func PruneOldAnalyticsEvents(nowOverride ...time.Time) (int64, error) {
	if DB == nil {
		return 0, errors.New("database connection is not initialized")
	}
	now := time.Now().UTC()
	if len(nowOverride) > 0 && !nowOverride[0].IsZero() {
		now = nowOverride[0].UTC()
	}
	cutoff := AnalyticsRetentionCutoff(now)

	result := DB.Exec(`DELETE FROM analytics_events WHERE created_at < ?`, cutoff)
	if result.Error != nil {
		return 0, fmt.Errorf("failed to prune analytics_events older than %d days: %w", AnalyticsRetentionDays, result.Error)
	}
	if result.RowsAffected > 0 {
		log.Printf("[Retention] Cleaned up %d analytics event(s) older than %d days", result.RowsAffected, AnalyticsRetentionDays)
	}
	return result.RowsAffected, nil
}

// StartAnalyticsRetentionWorker runs an initial 180-day analytics pruning pass on startup
// and repeats on the given interval (default 24h) in a non-blocking background goroutine.
func StartAnalyticsRetentionWorker(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 24 * time.Hour
	}

	runOnce := func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[Retention] Recovered from panic during analytics cleanup: %v", r)
			}
		}()
		if _, err := PruneOldAnalyticsEvents(); err != nil {
			log.Printf("[Retention] Warning: analytics cleanup failed: %v", err)
		}
		if _, _, err := PruneSearchEvents(DB, SearchEventMaxRows); err != nil {
			log.Printf("[Retention] Warning: search_events cleanup failed: %v", err)
		}
	}

	go func() {
		log.Printf("[Retention] Analytics retention worker started (analytics: %d days, search_events: %d days / max %d rows, interval: %s)",
			AnalyticsRetentionDays, SearchEventRetentionDays, SearchEventMaxRows, interval)
		runOnce()

		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				log.Println("[Retention] Analytics retention worker stopped cleanly")
				return
			case <-ticker.C:
				runOnce()
			}
		}
	}()
}

// StartAuditRetentionWorker runs an initial 7-day history & stale-session cleanup on startup and schedules
// periodic pruning at the given interval in a background goroutine with panic recovery and clean shutdown.
func StartAuditRetentionWorker(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 6 * time.Hour
	}

	runOnce := func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[Retention] Recovered from panic during retention cleanup: %v", r)
			}
		}()
		if _, err := PruneOldAuditLogs(); err != nil {
			log.Printf("[Retention] Warning: history cleanup failed: %v", err)
		}
		if _, err := PruneStaleAdminSessions(); err != nil {
			log.Printf("[Retention] Warning: stale session cleanup failed: %v", err)
		}
	}

	go func() {
		log.Printf("[Retention] History retention worker started (cutoff: 7 days, preserving latest 3 per target)")
		runOnce()

		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				log.Println("[Retention] History retention worker stopped cleanly")
				return
			case <-ticker.C:
				runOnce()
			}
		}
	}()
}
