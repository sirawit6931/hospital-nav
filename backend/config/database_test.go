package config

import "testing"

func TestInferBuildingMetadata(t *testing.T) {
	allCats := map[string]uint{
		"er_opd":         1,
		"specialty":      2,
		"diagnostic":     3,
		"maternal_child": 4,
		"heart_center":   5,
		"support":        6,
	}

	cases := []struct {
		name       string
		bldgName   string
		keywords   string
		cats       map[string]uint
		wantSlug   string
		wantBadge  string
		wantFloors string
		wantStatus string
	}{
		{
			name:       "unmatched building stays neutral (NULL category)",
			bldgName:   "โรงพักขยะ",
			keywords:   "",
			cats:       allCats,
			wantSlug:   "",
			wantBadge:  "อาคาร",
			wantStatus: "open",
		},
		{
			name:       "unmatched utility building is not dumped into specialty",
			bldgName:   "งานยานพาหนะ",
			keywords:   "รถพยาบาล, ซ่อมรถ",
			cats:       allCats,
			wantSlug:   "",
			wantBadge:  "อาคาร",
			wantStatus: "open",
		},
		{
			name:       "romtham 8-floor building maps to specialty",
			bldgName:   "ตึกร่มธรรม (ตึก 8 ชั้น)",
			keywords:   "IPD, อายุรกรรม",
			cats:       allCats,
			wantSlug:   "specialty",
			wantBadge:  "8 ชั้น",
			wantFloors: "G - 7",
			wantStatus: "open",
		},
		{
			name:       "pharmacy maps to support without indoor_guide pollution",
			bldgName:   "อาคารเภสัชกรรม",
			keywords:   "อาคารเภสัชกรรม, ห้องยา, จ่ายยา",
			cats:       allCats,
			wantSlug:   "support",
			wantBadge:  "บริการ",
			wantStatus: "open",
		},
		{
			name:       "heart center stays neutral when heart_center category is missing",
			bldgName:   "อาคารหัวใจเพื่อแผ่นดิน",
			keywords:   "ศูนย์หัวใจ",
			cats:       map[string]uint{"specialty": 2},
			wantSlug:   "",
			wantBadge:  "CICU",
			wantFloors: "1 - 4",
			wantStatus: "open",
		},
		{
			name:       "emergency building gets open_24h",
			bldgName:   "อาคารอุบัติเหตุฉุกเฉินและผู้ป่วยนอก",
			keywords:   "ER, OPD",
			cats:       allCats,
			wantSlug:   "er_opd",
			wantBadge:  "ER / OPD",
			wantFloors: "1 - 9",
			wantStatus: "open_24h",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			slug, badge, floors, status := inferBuildingMetadata(tc.bldgName, tc.keywords, tc.cats)
			if slug != tc.wantSlug {
				t.Errorf("slug = %q, want %q", slug, tc.wantSlug)
			}
			if badge != tc.wantBadge {
				t.Errorf("badge = %q, want %q", badge, tc.wantBadge)
			}
			if floors != tc.wantFloors {
				t.Errorf("floors = %q, want %q", floors, tc.wantFloors)
			}
			if status != tc.wantStatus {
				t.Errorf("status = %q, want %q", status, tc.wantStatus)
			}
		})
	}
}
