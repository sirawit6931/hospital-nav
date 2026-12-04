package keywords

import (
	"fmt"
	"log"
	"strings"

	"gorm.io/gorm"

	"hospital-nav-backend/models"
)

type synonymRule struct {
	Triggers []string
	Synonyms []string
}

// medicalSynonyms expands hospital building/department names into common Thai colloquial
// search terms, English terms, and medical abbreviations that patients frequently type.
var medicalSynonyms = []synonymRule{
	{
		Triggers: []string{"ฉุกเฉิน", "อุบัติเหตุ", "er", "emergency", "trauma"},
		Synonyms: []string{"ER", "ฉุกเฉิน", "อุบัติเหตุ", "ห้องฉุกเฉิน", "อุบัติเหตุฉุกเฉิน", "Emergency"},
	},
	{
		Triggers: []string{"ผู้ป่วยนอก", "opd", "ตรวจโรคทั่วไป", "ตรวจทั่วไป", "อายุรกรรม"},
		Synonyms: []string{"OPD", "ผู้ป่วยนอก", "ตรวจโรค", "ตรวจทั่วไป", "พบแพทย์"},
	},
	{
		Triggers: []string{"ทันตกรรม", "ทำฟัน", "ปวดฟัน", "ฟัน", "dental", "dentist"},
		Synonyms: []string{"ทันตกรรม", "ทำฟัน", "ปวดฟัน", "ขูดหินปูน", "ถอนฟัน", "อุดฟัน", "จัดฟัน", "หมอฟัน", "Dental"},
	},
	{
		Triggers: []string{"ปฏิบัติการ", "ชันสูตร", "พยาธิ", "เจาะเลือด", "ตรวจเลือด", "lab", "laboratory"},
		Synonyms: []string{"เจาะเลือด", "ตรวจเลือด", "ตรวจปัสสาวะ", "Lab", "แล็บ", "ห้องแล็บ", "ห้องปฏิบัติการ", "ชันสูตร"},
	},
	{
		Triggers: []string{"ไตเทียม", "ฟอกไต", "ล้างไต", "hemodialysis", "dialysis", "โรคไต"},
		Synonyms: []string{"ล้างไต", "ฟอกไต", "ไตเทียม", "โรคไต", "Dialysis"},
	},
	{
		Triggers: []string{"การเงิน", "ชำระเงิน", "จ่ายเงิน", "แคชเชียร์", "cashier", "billing", "finance"},
		Synonyms: []string{"จ่ายเงิน", "ชำระเงิน", "คิดเงิน", "การเงิน", "ใบเสร็จ", "Cashier"},
	},
	{
		Triggers: []string{"เวชระเบียน", "ทำบัตร", "บัตรผู้ป่วย", "คัดกรอง", "ประชาสัมพันธ์", "สิทธิ", "ประกันสังคม", "บัตรทอง", "registration", "medical record"},
		Synonyms: []string{"ทำบัตร", "บัตรใหม่", "บัตรทอง", "30 บาท", "ประกันสังคม", "สิทธิการรักษา", "ใบรับรองแพทย์", "ขอประวัติ", "เวชระเบียน", "คัดกรอง", "ประชาสัมพันธ์"},
	},
	{
		Triggers: []string{"จักษุ", "คลินิกตา", "โรคตา", "ตรวจตา", "ตา และ", "ตา,", "eye", "ophthalmology"},
		Synonyms: []string{"ตรวจตา", "วัดสายตา", "ตา", "จักษุ", "หมอตา", "ต้อกระจก", "Eye"},
	},
	{
		Triggers: []string{"หู คอ จมูก", "โสต ศอ นาสิก", "ent", "otolaryngology"},
		Synonyms: []string{"หู คอ จมูก", "ENT", "ปวดหู", "เจ็บคอ", "ไซนัส", "โสต ศอ นาสิก"},
	},
	{
		Triggers: []string{"แพทย์แผนไทย", "แผนไทย", "แพทย์ทางเลือก", "นวด", "ฝังเข็ม", "สมุนไพร", "thai traditional", "acupuncture"},
		Synonyms: []string{"นวด", "นวดแผนไทย", "ฝังเข็ม", "ประคบสมุนไพร", "อบสมุนไพร", "แพทย์แผนไทย", "แพทย์ทางเลือก"},
	},
	{
		Triggers: []string{"สูติ", "นรีเวช", "ฝากครรภ์", "คลอด", "ห้องคลอด", "ob-gyn", "obgyn", "obstetric", "gynecology", "maternity"},
		Synonyms: []string{"ฝากครรภ์", "คลอด", "ห้องคลอด", "ตรวจภายใน", "สูติ-นรีเวช", "สูตินรีเวช", "OB-GYN", "แม่และเด็ก"},
	},
	{
		Triggers: []string{"วัคซีน", "vaccine", "immunization", "สร้างเสริมภูมิคุ้มกัน", "คลินิกเด็กดี"},
		Synonyms: []string{"ฉีดวัคซีน", "วัคซีน", "Vaccine"},
	},
	{
		Triggers: []string{"ทำแผล", "ฉีดยา", "หัตถการ", "ล้างแผล", "dressing", "treatment"},
		Synonyms: []string{"ทำแผล", "ล้างแผล", "ตัดไหม", "ฉีดยา", "หัตถการ"},
	},
	{
		Triggers: []string{"รังสี", "เอกซเรย์", "เอ็กซ์เรย์", "x-ray", "xray", "ct", "mri", "อัลตราซาวด์", "ultrasound", "radiology", "imaging"},
		Synonyms: []string{"เอกซเรย์", "เอ็กซ์เรย์", "X-Ray", "CT Scan", "MRI", "อัลตราซาวด์", "รังสีวินิจฉัย"},
	},
	{
		Triggers: []string{"ห้องยา", "จ่ายยา", "รับยา", "เภสัช", "pharmacy", "drug"},
		Synonyms: []string{"ห้องยา", "รับยา", "จ่ายยา", "เภสัชกรรม", "Pharmacy"},
	},
	{
		Triggers: []string{"กายภาพ", "ฟื้นฟู", "rehab", "physical therapy", "physiotherapy"},
		Synonyms: []string{"กายภาพบำบัด", "กายภาพ", "PT", "เวชกรรมฟื้นฟู", "ปวดหลัง", "ปวดเข่า"},
	},
	{
		Triggers: []string{"กุมาร", "คลินิกเด็ก", "โรคเด็ก", "pediatric", "child"},
		Synonyms: []string{"คลินิกเด็ก", "หมอเด็ก", "กุมารเวชกรรม", "Pediatrics"},
	},
	{
		Triggers: []string{"ศัลยกรรม", "ผ่าตัด", "surgery", "operating"},
		Synonyms: []string{"ผ่าตัด", "ห้องผ่าตัด", "ศัลยกรรม", "OR", "Surgery"},
	},
	{
		Triggers: []string{"กระดูก", "ออร์โธ", "ortho", "orthopedic"},
		Synonyms: []string{"กระดูกและข้อ", "ปวดข้อ", "กระดูกหัก", "ออร์โธปิดิกส์", "Ortho"},
	},
	{
		Triggers: []string{"หัวใจ", "cardio", "cardiology", "ekg", "ecg"},
		Synonyms: []string{"โรคหัวใจ", "ตรวจหัวใจ", "คลื่นไฟฟ้าหัวใจ", "EKG", "ECG", "Cardiology"},
	},
	{
		Triggers: []string{"ผิวหนัง", "dermatology", "skin"},
		Synonyms: []string{"โรคผิวหนัง", "ผิวหนัง", "ผื่นแพ้", "Skin"},
	},
	{
		Triggers: []string{"จิตเวช", "สุขภาพจิต", "psychiatr", "mental"},
		Synonyms: []string{"จิตเวช", "สุขภาพจิต", "ปรึกษาสุขภาพจิต", "Psychiatry"},
	},
	{
		Triggers: []string{"ผู้ป่วยใน", "หอผู้ป่วย", "ipd", "ward", "ห้องพิเศษ"},
		Synonyms: []string{"IPD", "ผู้ป่วยใน", "หอผู้ป่วย", "เยี่ยมไข้", "Ward"},
	},
	{
		Triggers: []string{"ห้องพิเศษ", "vip", "private"},
		Synonyms: []string{"ห้องพิเศษ", "VIP", "เยี่ยมไข้"},
	},
	{
		Triggers: []string{"icu", "ไอซียู", "วิกฤต", "ccu", "nicu", "micu", "sicu"},
		Synonyms: []string{"ICU", "ไอซียู", "ผู้ป่วยวิกฤต"},
	},
	{
		Triggers: []string{"ตรวจสุขภาพ", "checkup", "check-up", "ใบรับรองแพทย์", "อาชีวเวชกรรม"},
		Synonyms: []string{"ตรวจสุขภาพ", "ใบรับรองแพทย์", "ตรวจร่างกาย", "Checkup"},
	},
	{
		Triggers: []string{"เบาหวาน", "ความดัน", "เรื้อรัง", "ncd"},
		Synonyms: []string{"เบาหวาน", "ความดัน", "โรคเรื้อรัง", "NCD"},
	},
	{
		Triggers: []string{"คลังเลือด", "ธนาคารเลือด", "บริจาคเลือด", "blood bank"},
		Synonyms: []string{"บริจาคเลือด", "ธนาคารเลือด", "คลังเลือด", "Blood Bank"},
	},
	{
		Triggers: []string{"มะเร็ง", "เคมีบำบัด", "คีโม", "oncology", "chemo"},
		Synonyms: []string{"มะเร็ง", "เคมีบำบัด", "คีโม", "Oncology"},
	},
	{
		Triggers: []string{"จอดรถ", "parking"},
		Synonyms: []string{"ที่จอดรถ", "จอดรถ", "Parking"},
	},
	{
		Triggers: []string{"อาหาร", "โรงอาหาร", "canteen", "food", "กาแฟ", "cafe"},
		Synonyms: []string{"โรงอาหาร", "ศูนย์อาหาร", "ร้านอาหาร", "ร้านกาแฟ", "Canteen"},
	},
}

type keywordBuilder struct {
	seen  map[string]struct{}
	items []string
}

func newKeywordBuilder() *keywordBuilder {
	return &keywordBuilder{
		seen:  make(map[string]struct{}),
		items: make([]string, 0, 16),
	}
}

func (b *keywordBuilder) add(raw string) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return
	}
	key := strings.ToLower(trimmed)
	if _, exists := b.seen[key]; exists {
		return
	}
	b.seen[key] = struct{}{}
	b.items = append(b.items, trimmed)
}

func (b *keywordBuilder) addList(csv string) {
	for _, part := range strings.Split(csv, ",") {
		b.add(part)
	}
}

// isWordChar checks if byte is an ASCII letter or digit for short ASCII trigger boundary matching.
func isASCIIAlphaNum(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
}

// matchesTrigger matches Thai substrings directly and short ASCII triggers (<= 3 chars, like "er", "ct", "ent")
// on ASCII word boundaries so "center" doesn't falsely trigger "er" or "ent".
func matchesTrigger(lowerHaystack, lowerTrigger string) bool {
	if lowerTrigger == "" {
		return false
	}
	isPureASCII := true
	for i := 0; i < len(lowerTrigger); i++ {
		if lowerTrigger[i] >= 128 {
			isPureASCII = false
			break
		}
	}
	if !isPureASCII || len(lowerTrigger) > 3 {
		return strings.Contains(lowerHaystack, lowerTrigger)
	}

	// Short ASCII trigger: require non-alphanumeric boundaries on both sides.
	start := 0
	for {
		idx := strings.Index(lowerHaystack[start:], lowerTrigger)
		if idx < 0 {
			return false
		}
		absIdx := start + idx
		leftOK := absIdx == 0 || !isASCIIAlphaNum(lowerHaystack[absIdx-1])
		rightPos := absIdx + len(lowerTrigger)
		rightOK := rightPos >= len(lowerHaystack) || !isASCIIAlphaNum(lowerHaystack[rightPos])
		if leftOK && rightOK {
			return true
		}
		start = absIdx + 1
	}
}

func (b *keywordBuilder) expandSynonyms(sourceText string) {
	lower := strings.ToLower(sourceText)
	if strings.TrimSpace(lower) == "" {
		return
	}
	for _, rule := range medicalSynonyms {
		matched := false
		for _, trig := range rule.Triggers {
			if matchesTrigger(lower, strings.ToLower(trig)) {
				matched = true
				break
			}
		}
		if matched {
			for _, syn := range rule.Synonyms {
				b.add(syn)
			}
		}
	}
}

func (b *keywordBuilder) String() string {
	return strings.Join(b.items, ", ")
}

// GenerateDepartmentKeywords computes automatic keywords for a single department.
func GenerateDepartmentKeywords(dept models.Department) string {
	kb := newKeywordBuilder()
	kb.add(dept.Name)
	if f := strings.TrimSpace(dept.Floor); f != "" {
		kb.add(f)
	}
	kb.expandSynonyms(dept.Name)
	return kb.String()
}

// GenerateNodeKeywords computes automatic keywords for a MapNode.
// For buildings: combines name, name_en, badge_label, category name,
// all attached department names, and medical synonyms.
// For non-building nodes: combines name, name_en, floor, linked building info/keywords, and synonyms.
func GenerateNodeKeywords(
	node models.MapNode,
	categoryName string,
	depts []models.Department,
	linkedBuilding *models.MapNode,
) string {
	kb := newKeywordBuilder()
	var synonymSource strings.Builder

	appendSource := func(s string) {
		s = strings.TrimSpace(s)
		if s != "" {
			synonymSource.WriteString(" ")
			synonymSource.WriteString(s)
		}
	}

	if node.IsBuilding {
		kb.add(node.Name)
		kb.add(node.NameEn)
		kb.add(node.BadgeLabel)
		kb.add(categoryName)

		appendSource(node.Name)
		appendSource(node.NameEn)
		appendSource(node.BadgeLabel)
		appendSource(categoryName)

		for _, d := range depts {
			kb.add(d.Name)
			appendSource(d.Name)
		}

		kb.expandSynonyms(synonymSource.String())
		return kb.String()
	}

	// Non-building node (entrance, elevator, stairs, indoor_walkway, junction)
	kb.add(node.Name)
	kb.add(node.NameEn)
	kb.add(node.Floor)
	appendSource(node.Name)
	appendSource(node.NameEn)

	if linkedBuilding != nil {
		kb.add(linkedBuilding.Name)
		kb.add(linkedBuilding.NameEn)
		kb.add(linkedBuilding.BadgeLabel)
		kb.addList(linkedBuilding.Keywords)
	}

	kb.expandSynonyms(synonymSource.String())
	return kb.String()
}

// SyncBuildingKeywords recalculates and persists keywords for a building node
// and any child nodes linked to it via building_node_id.
func SyncBuildingKeywords(db *gorm.DB, buildingID uint) error {
	if db == nil || buildingID == 0 {
		return nil
	}
	var node models.MapNode
	if err := db.First(&node, buildingID).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil
		}
		return err
	}

	var categoryName string
	if node.CategoryID != nil && *node.CategoryID > 0 {
		var cat models.Category
		if err := db.First(&cat, *node.CategoryID).Error; err == nil {
			categoryName = cat.Name
		}
	}

	var depts []models.Department
	if err := db.Where("node_id = ?", buildingID).Order("floor ASC, name ASC, id ASC").Find(&depts).Error; err != nil {
		return err
	}

	newKeywords := GenerateNodeKeywords(node, categoryName, depts, nil)
	if node.Keywords != newKeywords {
		if err := db.Model(&models.MapNode{}).Where("id = ?", buildingID).Update("keywords", newKeywords).Error; err != nil {
			return err
		}
		node.Keywords = newKeywords
	}

	// Also refresh any non-building child nodes linked to this building.
	var children []models.MapNode
	if err := db.Where("building_node_id = ?", buildingID).Find(&children).Error; err != nil {
		return err
	}
	for _, child := range children {
		childKeywords := GenerateNodeKeywords(child, "", nil, &node)
		if child.Keywords != childKeywords {
			if err := db.Model(&models.MapNode{}).Where("id = ?", child.ID).Update("keywords", childKeywords).Error; err != nil {
				return err
			}
		}
	}

	return nil
}

// SyncNodeKeywords recalculates and persists keywords for any node (building or non-building).
func SyncNodeKeywords(db *gorm.DB, nodeID uint) (string, error) {
	if db == nil || nodeID == 0 {
		return "", nil
	}
	var node models.MapNode
	if err := db.First(&node, nodeID).Error; err != nil {
		return "", err
	}

	if node.IsBuilding {
		if err := SyncBuildingKeywords(db, nodeID); err != nil {
			return "", err
		}
		var refreshed models.MapNode
		if err := db.Select("keywords").First(&refreshed, nodeID).Error; err != nil {
			return "", err
		}
		return refreshed.Keywords, nil
	}

	var linkedBuilding *models.MapNode
	if node.BuildingNodeID != nil && *node.BuildingNodeID > 0 {
		var b models.MapNode
		if err := db.First(&b, *node.BuildingNodeID).Error; err == nil {
			linkedBuilding = &b
		}
	}

	newKeywords := GenerateNodeKeywords(node, "", nil, linkedBuilding)
	if node.Keywords != newKeywords {
		if err := db.Model(&models.MapNode{}).Where("id = ?", nodeID).Update("keywords", newKeywords).Error; err != nil {
			return "", err
		}
	}
	return newKeywords, nil
}

// SyncAllKeywords recalculates and updates keywords for every department and map node in the DB.
// Safe to run on startup so existing records are migrated to the automatic keyword system.
func SyncAllKeywords(db *gorm.DB) error {
	if db == nil {
		return fmt.Errorf("database is not initialized")
	}

	// 1. Sync all departments first.
	var allDepts []models.Department
	if err := db.Order("id ASC").Find(&allDepts).Error; err != nil {
		return err
	}
	deptsByNode := make(map[uint][]models.Department)
	deptUpdated := 0
	for _, d := range allDepts {
		kw := GenerateDepartmentKeywords(d)
		if d.Keywords != kw {
			if err := db.Model(&models.Department{}).Where("id = ?", d.ID).Update("keywords", kw).Error; err != nil {
				return err
			}
			d.Keywords = kw
			deptUpdated++
		}
		deptsByNode[d.NodeID] = append(deptsByNode[d.NodeID], d)
	}

	// 2. Load categories map.
	var allCats []models.Category
	_ = db.Find(&allCats).Error
	catNames := make(map[uint]string, len(allCats))
	for _, c := range allCats {
		catNames[c.ID] = c.Name
	}

	// 3. Sync all building nodes.
	var buildings []models.MapNode
	if err := db.Where("is_building = ?", true).Order("id ASC").Find(&buildings).Error; err != nil {
		return err
	}
	buildingByID := make(map[uint]models.MapNode, len(buildings))
	nodeUpdated := 0
	for _, b := range buildings {
		catName := ""
		if b.CategoryID != nil {
			catName = catNames[*b.CategoryID]
		}
		kw := GenerateNodeKeywords(b, catName, deptsByNode[b.ID], nil)
		if b.Keywords != kw {
			if err := db.Model(&models.MapNode{}).Where("id = ?", b.ID).Update("keywords", kw).Error; err != nil {
				return err
			}
			b.Keywords = kw
			nodeUpdated++
		}
		buildingByID[b.ID] = b
	}

	// 4. Sync all non-building nodes.
	var otherNodes []models.MapNode
	if err := db.Where("is_building = ?", false).Order("id ASC").Find(&otherNodes).Error; err != nil {
		return err
	}
	for _, n := range otherNodes {
		var linked *models.MapNode
		if n.BuildingNodeID != nil && *n.BuildingNodeID > 0 {
			if b, ok := buildingByID[*n.BuildingNodeID]; ok {
				bCopy := b
				linked = &bCopy
			}
		}
		kw := GenerateNodeKeywords(n, "", nil, linked)
		if n.Keywords != kw {
			if err := db.Model(&models.MapNode{}).Where("id = ?", n.ID).Update("keywords", kw).Error; err != nil {
				return err
			}
			nodeUpdated++
		}
	}

	log.Printf("Auto-keywords sync complete: updated %d/%d departments and %d/%d map nodes",
		deptUpdated, len(allDepts), nodeUpdated, len(buildings)+len(otherNodes))
	return nil
}
