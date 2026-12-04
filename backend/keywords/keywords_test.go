package keywords

import (
	"strings"
	"testing"

	"hospital-nav-backend/models"
)

func TestGenerateDepartmentKeywordsColloquialSynonyms(t *testing.T) {
	cases := []struct {
		name     string
		expected []string
	}{
		{"คลินิกทันตกรรม", []string{"ทำฟัน", "ปวดฟัน"}},
		{"ห้องปฏิบัติการชันสูตร", []string{"เจาะเลือด", "ตรวจเลือด", "Lab"}},
		{"หน่วยไตเทียม", []string{"ล้างไต", "ฟอกไต"}},
		{"การเงินและเวชระเบียน", []string{"จ่ายเงิน", "ทำบัตร", "บัตรทอง", "ประกันสังคม", "ใบรับรองแพทย์"}},
		{"คลินิกจักษุ", []string{"ตรวจตา"}},
		{"กลุ่มงานแพทย์แผนไทย", []string{"นวด", "ฝังเข็ม"}},
		{"คลินิกสูติ-นรีเวชกรรม", []string{"ฝากครรภ์", "คลอด"}},
		{"คลินิกวัคซีน", []string{"ฉีดวัคซีน"}},
		{"ห้องทำแผลและฉีดยา", []string{"ทำแผล"}},
	}

	for _, tc := range cases {
		got := GenerateDepartmentKeywords(models.Department{Name: tc.name, Floor: "ชั้น 1"})
		for _, want := range tc.expected {
			if !strings.Contains(got, want) {
				t.Errorf("GenerateDepartmentKeywords(%q) = %q; want to contain %q", tc.name, got, want)
			}
		}
	}
}

func TestGenerateNodeKeywordsLinkedBuilding(t *testing.T) {
	bldg := models.MapNode{
		ID:         10,
		Name:       "อาคารอุบัติเหตุฉุกเฉิน",
		BadgeLabel: "ER / OPD",
		IsBuilding: true,
	}
	bldg.Keywords = GenerateNodeKeywords(bldg, "ฉุกเฉิน", []models.Department{
		{Name: "ห้องอุบัติเหตุฉุกเฉิน (ER)", Floor: "ชั้น 1"},
	}, nil)

	entrance := models.MapNode{
		ID:             20,
		Name:           "ประตูทางเข้าด้านหน้า",
		IsBuilding:     false,
		BuildingNodeID: &bldg.ID,
	}
	got := GenerateNodeKeywords(entrance, "", nil, &bldg)
	for _, want := range []string{"ประตูทางเข้าด้านหน้า", "อาคารอุบัติเหตุฉุกเฉิน", "ER", "ฉุกเฉิน"} {
		if !strings.Contains(got, want) {
			t.Errorf("linked node keywords = %q; want to contain %q", got, want)
		}
	}
}
