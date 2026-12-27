"""Build the offline holiday snapshot. See docs/school-holidays.md for scope and attribution."""

import argparse
import csv
import io
import json
import zipfile
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
from urllib.request import urlopen

OUTPUT = Path(__file__).resolve().parents[1] / "src" / "data" / "school-holidays.json"
REVISION = "a42b397470b265d3f588fe4d8ec59db04e1e9678"
SOURCE = "https://github.com/openpotato/openholidaysapi.data"
DAY = timedelta(days=1)
BEGIN = date(2016, 1, 1)
END = date(2028, 12, 31)

# Eurostat demo_r_pjanaggr3, 2023, all ages and sexes. See docs for group mappings.
POPULATION = {
    "CH": {
        "VD": 830431, "VS": 357282, "GE": 514114, "BE": 1051437, "FR": 334465,
        "SO": 282408, "NE": 176571, "JU": 73865, "BS": 196786, "BL": 294417,
        "AG": 711232, "ZH": 1579967, "GL": 41471, "SH": 85214, "AR": 55759,
        "AI": 16416, "SG": 525967, "GR": 202538, "TG": 289650, "LU": 424851,
        "UR": 37317, "SZ": 164920, "OW": 38700, "NW": 44420, "ZG": 131164, "TI": 354023,
    },
    "DE": {
        "BW": 11167721, "BY": 13105221, "BE": 3632853, "BB": 2545159, "HB": 695758,
        "HH": 1832675, "HE": 6236933, "MV": 1576049, "NI": 7982947, "NW": 17964420,
        "RP": 4108555, "SL": 1011891, "SN": 4049967, "ST": 2150239, "SH": 2939283,
        "TH": 2118830,
    },
    "IT": {
        "PI": 4251351, "VA": 123130, "LI": 1507636, "LO": 9976509, "AB": 1272627,
        "MO": 290636, "CM": 5609536, "PU": 3907683, "BA": 537577, "CL": 1846610,
        "SI": 4814016, "SA": 1578146, "TR-BZ": 534147, "TR-TN": 542996, "VE": 4849553,
        "FV": 1194248, "ER": 4437578, "TO": 3661981, "UM": 856407, "MA": 1484298, "LA": 5720536,
    },
    "NL": {"NO": 6339333, "MI": 7326257, "ZU": 4145701},
    "BE": {"NL": 6787969, "FR": 4875015, "DE": 79812},
    "FR": {"ZA": 17158678, "ZB": 30063931, "ZC": 18587720},
    "AT": {
        "1": 301250, "3": 1718373, "9": 1982097, "2": 568984, "6": 1265198,
        "4": 1522825, "5": 568346, "7": 771304, "8": 406395,
    },
}

# Calendar supplements in MMDD-MMDD pairs, inclusive. See docs for sources.
# Replace holiday starts for the year and keep the previous Christmas's tail.
SUPPLEMENT = """
2016 CH-AG 0409-0424 0716-0807 1001-1016 1223-0108
2016 CH-AI 0205-0214 0402-0417 0702-0815 1008-1023 1224-0108
2016 CH-AR 0130-0207 0409-0424 0709-0814 1008-1023 1224-0103
2016 CH-BE 0409-0424 0702-0814 0924-1016 1224-0108
2016 CH-BL 0206-0221 0319-0403 0702-0814 1001-1016 1224-0102
2016 CH-BS 0206-0221 0324-0402 0702-0814 1001-1016 1224-0103
2016 CH-FR 0206-0214 0325-0410 0709-0824 1015-1030 1224-0108
2016 CH-GE 0213-0221 0324-0403 0702-0828 1022-1030 1224-0108
2016 CH-GL 0130-0207 0407-0424 0702-0814 1008-1023 1224-0108
2016 CH-GR 0227-0306 0416-0501 0701-0821 1008-1023 1224-0108
2016 CH-JU 0213-0221 0325-0410 0702-0815 1001-1016 1224-0108
2016 CH-LU 0130-0214 0325-0410 0709-0821 1001-1016 1224-0108
2016 CH-NE 0227-0306 0325-0410 0702-0814 1001-1016 1224-0108
2016 CH-NW 0130-0214 0325-0410 0709-0821 1001-1016 1224-0108
2016 CH-OW 0130-0214 0325-0410 0709-0821 1001-1016 1224-0108
2016 CH-SG 0410-0424 0710-0814 1002-1023 1225-0108
2016 CH-SH 0130-0214 0416-0501 0709-0814 1001-1023 1224-0102
2016 CH-SO 0208-0219 0411-0422 0711-0812 1003-1021 1226-0106
2016 CH-SZ 0227-0306 0430-0515 0709-0821 1001-1016 1224-0108
2016 CH-TG 0130-0207 0325-0410 0709-0814 1008-1023 1224-0102
2016 CH-TI 0206-0214 0325-0403 0618-0828 1029-1106 1224-0108
2016 CH-UR 0227-0306 0423-0508 0702-0815 1008-1023 1224-0108
2016 CH-VD 0220-0228 0325-0410 0702-0821 1015-1030 1223-0108
2016 CH-VS 0206-0214 0325-0403 0625-0817 1022-1106 1224-0108
2016 CH-ZG 0206-0221 0416-0501 0709-0821 1008-1023 1222-0104
2016 CH-ZH 0423-0508 0716-0821 1008-1023 1224-0108
2017 CH-AG 0408-0423 0722-0813 0930-1015 1223-0107
2017 CH-AI 0224-0305 0408-0423 0701-0813 1007-1022 1223-0107
2017 CH-AR 0128-0205 0408-0423 0708-0813 0930-1022 1223-0103
2017 CH-BE 0408-0423 0708-0813 0923-1015 1223-0107
2017 CH-BL 0225-0312 0408-0423 0701-0813 0930-1015 1223-0103
2017 CH-BS 0225-0312 0413-0423 0701-0813 0930-1014 1223-0106
2017 CH-FR 0225-0305 0408-0423 0708-0823 1014-1029 1223-0107
2017 CH-GE 0211-0219 0413-0423 0630-0827 1023-1027 1225-0105
2017 CH-GL 0128-0205 0406-0423 0701-0813 1007-1022 1223-0107
2017 CH-GR 0225-0305 0415-0430 0701-0820 1007-1022 1223-0107
2017 CH-JU 0213-0217 0403-0417 0703-0818 1009-1020 1225-0105
2017 CH-LU 0218-0305 0414-0430 0708-0820 0930-1015 1223-0107
2017 CH-NE 0225-0305 0401-0417 0701-0813 0930-1015 1221-0107
2017 CH-NW 0218-0305 0414-0430 0708-0820 0930-1015 1223-0107
2017 CH-OW 0218-0305 0414-0430 0708-0820 0930-1015 1223-0107
2017 CH-SG 0409-0423 0709-0813 1001-1022 1224-0107
2017 CH-SH 0128-0212 0415-0430 0708-0813 0930-1022 1223-0102
2017 CH-SO 0206-0217 0410-0421 0710-0811 1002-1020 1225-0105
2017 CH-SZ 0225-0305 0429-0514 0708-0820 0930-1015 1223-0107
2017 CH-TG 0128-0205 0401-0417 0708-0813 1007-1022 1223-0107
2017 CH-TI 0225-0305 0414-0423 0615-0827 1028-1105 1223-0107
2017 CH-UR 0218-0305 0429-0514 0701-0820 1007-1022 1223-0107
2017 CH-VD 0218-0226 0408-0423 0701-0820 1007-1022 1223-0107
2017 CH-VS 0225-0305 0414-0423 0624-0815 1021-1105 1223-0107
2017 CH-ZG 0204-0219 0415-0430 0708-0820 1007-1022 1223-0107
2017 CH-ZH 0415-0430 0715-0820 1007-1022 1223-0107
2018 CH-AG 0409-0420 0723-0810 1001-1012 1224-0104
2018 CH-AI 0209-0218 0407-0422 0630-0812 1006-1021 1222-0106
2018 CH-AR 0127-0204 0407-0422 0707-0812 0929-1021 1222-0106
2018 CH-BE 0407-0422 0707-0812 0922-1014 1222-0106
2018 CH-BL 0210-0225 0324-0408 0630-0812 0929-1014 1222-0102
2018 CH-BS 0210-0224 0324-0407 0630-0811 0929-1013 1222-0105
2018 CH-FR 0210-0218 0330-0415 0707-0822 1013-1028 1222-0106
2018 CH-GE 0210-0218 0329-0408 0630-0826 1022-1028 1224-0106
2018 CH-GL 0127-0204 0330-0415 0630-0812 1006-1021 1222-0106
2018 CH-GR 0224-0304 0414-0429 0630-0812 1006-1021 1222-0106
2018 CH-JU 0212-0216 0330-0413 0709-0817
2018 CH-LU 0203-0218 0330-0415 0707-0819 0929-1014 1222-0106
2018 CH-NE 0224-0304 0330-0415 0707-0819 1006-1021 1222-0106
2018 CH-NW 0203-0218 0330-0415 0707-0819 0929-1014 1222-0106
2018 CH-OW 0203-0218 0330-0415 0707-0819 0929-1014 1222-0106
2018 CH-SG 0408-0422 0708-0812 0930-1021 1223-0106
2018 CH-SH 0127-0211 0414-0501 0707-0812 0929-1021 1222-0102
2018 CH-SO 0205-0216 0409-0420 0709-0810 1001-1019 1224-0104
2018 CH-SZ 0224-0304 0428-0513 0707-0819 0929-1014 1222-0106
2018 CH-TG 0127-0204 0330-0415 0707-0812 1006-1021 1222-0106
2018 CH-TI 0210-0218 0330-0408 0616-0902 1027-1104 1222-0106
2018 CH-UR 0303-0311 0428-0513 0707-0819 1006-1021 1222-0106
2018 CH-VD 0217-0225 0330-0415 0707-0826 1013-1028 1222-0106
2018 CH-VS 0210-0218 0330-0408 0623-0819 1020-1104 1222-0106
2018 CH-ZG 0203-0218 0414-0429 0707-0819 1006-1021 1222-0106
2018 CH-ZH 0212-0223 0423-0504 0716-0817 1008-1019 1224-0104
2019 CH-AG 0413-0428 0720-0811 0928-1013 1221-0105
2019 CH-AI 0301-0310 0406-0422 0629-0811 1005-1020 1221-0105
2019 CH-AR 0406-0422 0706-0811 0928-1020 1221-0105
2019 CH-BE 0406-0422 0706-0811 0921-1013 1221-0105
2019 CH-BL 0302-0317 0413-0428 0629-0811 0928-1013 1221-0105
2019 CH-BS 0302-0316 0413-0427 0629-0810 0928-1012 1221-0104
2019 CH-FR 0302-0310 0413-0428 0706-0828 1019-1103 1221-0105
2019 CH-GE 0216-0224 0418-0428 0629-0825 1019-1027 1221-0105
2019 CH-GL 0126-0203 0404-0422 0629-0811 1005-1020 1221-0105
2019 CH-GR 0225-0301 0415-0426 0701-0816 1007-1018 1223-0103
2019 CH-JU 0216-0224 0413-0428 0706-0818 1005-1020 1221-0105
2019 CH-LU 0223-0310 0419-0505 0706-0818 0928-1013 1221-0105
2019 CH-NE 0223-0303 0413-0428 0706-0818 1005-1020 1221-0105
2019 CH-NW 0223-0310 0419-0505 0706-0818 0928-1013 1221-0105
2019 CH-OW 0223-0310 0419-0505 0706-0818 0928-1013 1221-0105
2019 CH-SG 0407-0421 0707-0811 0929-1020 1222-0105
2019 CH-SH 0126-0210 0413-0428 0706-0811 0928-1020 1224-0105
2019 CH-SO 0204-0215 0408-0422 0708-0809 0930-1018 1223-0103
2019 CH-SZ 0223-0303 0427-0512 0706-0818 0928-1013 1224-0106
2019 CH-TG 0126-0203 0406-0422 0706-0811 1005-1020 1221-0105
2019 CH-TI 0302-0310 0419-0428 0615-0901 1026-1103 1221-0106
2019 CH-UR 0223-0310 0419-0505 0706-0818 1005-1020 1221-0106
2019 CH-VD 0223-0303 0413-0428 0706-0825 1012-1027 1221-0105
2019 CH-VS 0302-0310 0419-0428 0620-0818 1024-1103 1221-0105
2019 CH-ZG 0202-0217 0413-0428 0706-0818 1005-1020 1221-0105
2019 CH-ZH 0211-0222 0422-0503 0715-0816 1007-1018 1223-0103
2016 NL-NO 0101-0103 0227-0306 0430-0508 0716-0828 1015-1023 1224-0108
2016 NL-MI 0101-0103 0220-0228 0430-0508 0709-0821 1015-1023 1224-0108
2016 NL-ZU 0101-0103 0220-0228 0430-0508 0723-0904 1022-1030 1224-0108
2017 NL-NO 0218-0226 0422-0430 0722-0903 1021-1029 1223-0107
2017 NL-MI 0225-0305 0422-0430 0708-0820 1014-1022 1223-0107
2017 NL-ZU 0225-0305 0422-0430 0715-0827 1014-1022 1223-0107
2018 NL-NO 0224-0304 0428-0506 0721-0902 1020-1028 1222-0106
2018 NL-MI 0224-0304 0428-0506 0714-0826 1020-1028 1222-0106
2018 NL-ZU 0217-0225 0428-0506 0707-0819 1013-1021 1222-0106
2019 NL-NO 0216-0224 0427-0505 0713-0825 1019-1027 1221-0105
2019 NL-MI 0223-0303 0427-0505 0720-0901 1019-1027 1221-0105
2019 NL-ZU 0223-0303 0427-0505 0706-0818 1012-1020 1221-0105
2026 IT-AB 0610-0915 1207-1207 1223-0106
2026 IT-BA 0611-0915 1223-0106
2026 IT-CL 0609-0914 1102-1102 1207-1207 1223-0106
2026 IT-CM 0607-0914 1102-1102 1207-1207 1223-0106
2026 IT-ER 0607-0914 1102-1102 1224-0106
2026 IT-FV 0610-0913 1207-1207 1224-0106
2026 IT-LA 0609-0914 1223-0106
2026 IT-LI 0612-0913 1207-1207 1223-0106
2026 IT-LO 0609-0913 1223-0106
2026 IT-MA 0607-0913 1223-0106
2026 IT-MO 0610-0913 1223-0106
2026 IT-PI 0611-0913 1207-1207 1223-0106
2026 IT-PU 0610-0916 1207-1207 1223-0106
2026 IT-SA 0609-0915 1102-1102 1207-1207 1223-0106
2026 IT-SI 0610-0914 1102-1102 1207-1207 1223-0107
2026 IT-TO 0611-0914 1224-0106
2026 IT-UM 0610-0913 1102-1102 1207-1207 1223-0106
2026 IT-VA 0611-0909 1102-1102 1207-1207 1224-0106
2026 IT-VE 0607-0909 1030-1102 1207-1207 1224-0106
2026 IT-TR-TN 0611-0909 1102-1102 1207-1208 1223-0106
2026 IT-TR-BZ 0617-0906 1102-1106 1207-1208 1224-0106
2027 IT-AB 0325-0330
2027 IT-BA 0208-0209 0325-0330
2027 IT-CL 0325-0330
2027 IT-CM 0208-0209 0325-0330
2027 IT-ER 0325-0330
2027 IT-FV 0208-0210 0325-0330
2027 IT-LA 0325-0330
2027 IT-LI 0208-0209 0325-0330
2027 IT-LO 0208-0209 0325-0330
2027 IT-MA 0325-0330
2027 IT-MO 0208-0210 0325-0330 0531-0601
2027 IT-PI 0206-0210 0325-0330
2027 IT-PU 0325-0330
2027 IT-SA 0209-0209 0325-0330 0428-0428
2027 IT-SI 0325-0330
2027 IT-TO 0325-0330
2027 IT-UM 0325-0330
2027 IT-VA 0130-0130 0208-0210 0325-0330
2027 IT-VE 0208-0210 0325-0330 0429-0430 0531-0601
2027 IT-TR-TN 0208-0209 0325-0331 0429-0501
2027 IT-TR-BZ 0208-0212 0325-0330
2027 CH-AG 0410-0425 0717-0808 1002-1017 1224-0109
2027 CH-AI 0205-0214 0410-0425 0703-0815 1002-1017 1218-0102
2027 CH-AR 0410-0425 0710-0815 1009-1024 1218-0102
2027 CH-BE 0410-0425 0703-0815 0925-1017 1224-0109
2027 CH-BL 0206-0221 0320-0404 0703-0815 1002-1017 1218-0102
2027 CH-BS 0206-0221 0320-0404 0703-0815 1002-1017 1218-0102
2027 CH-FR 0206-0214 0326-0411 0710-0825 1016-1101 1218-0102
2027 CH-GE 0213-0221 0326-0411 0703-0825 1023-1031 1224-0109
2027 CH-GL 0130-0207 0401-0418 0703-0815 1009-1024 1224-0109
2027 CH-GR 1009-1024 1223-0105
2027 CH-JU 0213-0221 0326-0411 0703-0815 1002-1017 1223-0109
2027 CH-LU 0130-0214 0326-0411 0703-0815 0925-1010 1218-0102
2027 CH-NE 0227-0307 0326-0411 0703-0815 1002-1017 1223-0109
2027 CH-NW 0130-0214 0326-0411 0703-0815 0925-1010 1218-0102
2027 CH-OW 0130-0214 0326-0411 0703-0815 0925-1010 1224-0106
2027 CH-SG 0410-0425 0710-0815 1002-1024 1218-0102
2027 CH-SH 0130-0214 0417-0502 0710-0815 1002-1024 1224-0102
2027 CH-SO 0206-0221 0410-0425 0710-0815 1002-1024 1225-0109
2027 CH-SZ 0227-0307 0501-0516 0710-0815 1002-1017 1225-0106
2027 CH-TG 0130-0207 0326-0411 0710-0815 1009-1024 1218-0102
2027 CH-TI 0206-0214 0326-0404 0617-0829 1030-1107 1224-0109
2027 CH-UR 0227-0307 0501-0517 0703-0815 1002-1017 1224-0109
2027 CH-VD 0206-0214 0326-0411 0703-0822 1009-1024 1224-0109
2027 CH-VS 0206-0214 0326-0404 0626-0818 1014-1024 1223-0109
2027 CH-ZG 0206-0221 0417-0502 0703-0815 1002-1017 1223-0105
2027 CH-ZH 0424-0509 0717-0822 1009-1024 1218-0102
2028 CH-AG 0408-0423 0722-0813 0930-1015 1223-0107
2028 CH-AI 0225-0305 0408-0423 0701-0813
2028 CH-AR 0408-0423 0708-0813 1007-1022 1223-0107
2028 CH-BE 0408-0423 0708-0813 0923-1015 1223-0107
2028 CH-BL 0226-0312 0408-0423 0701-0813 0930-1015 1223-0107
2028 CH-BS 0226-0312 0408-0423 0701-0813 0930-1015 1223-0107
2028 CH-FR 0226-0305 0414-0430 0708-0823 1014-1029 1223-0107
2028 CH-GE 0219-0227 0413-0423 0701-0823 1021-1029 1223-0107
2028 CH-GL 0129-0206 0406-0423 0701-0813 1007-1022 1223-0107
2028 CH-GR 1007-1022 1223-0107
2028 CH-JU 0219-0227 0408-0423 0701-0820 1007-1022 1223-0107
2028 CH-LU 0219-0305 0414-0430 0708-0820 0930-1015 1223-0107
2028 CH-NE 0226-0305 0408-0423 0708-0820 1007-1022 1223-0107
2028 CH-NW 0219-0305 0414-0430 0708-0820 0930-1015 1223-0107
2028 CH-OW 0219-0305 0414-0430 0708-0820 0930-1015 1223-0107
2028 CH-SG 0408-0423 0708-0813 0930-1022 1223-0107
2028 CH-SH 0129-0213 0414-0501 0708-0813 0930-1022 1223-0102
2028 CH-SO 0205-0220 0408-0423 0708-0813 0930-1022 1223-0107
2028 CH-SZ 0226-0305 0429-0514 0708-0813 0930-1015 1223-0101
2028 CH-TG 0129-0206 0401-0417 0708-0813 1007-1022 1223-0107
2028 CH-TI 0226-0305 0414-0423 0615-0829 1028-1105 1223-0107
2028 CH-UR 0219-0305 0429-0514 0701-0820 1007-1022 1223-0107
2028 CH-VD 0212-0220 0414-0430 0701-0820 1014-1029 1223-0107
2028 CH-VS 0226-0305 0414-0423 0624-0816 1019-1029 1223-0107
2028 CH-ZG 0205-0220 0414-0430 0708-0820 1007-1022 1223-0107
2028 CH-ZH 0414-0430 0715-0820 1007-1022 1223-0107
2027 FR-ZA 0213-0228 0410-0425 0507-0507 0703-0901 1023-1107 1218-0102
2027 FR-ZB 0220-0307 0417-0502 0507-0507 0703-0901 1023-1107 1218-0102
2027 FR-ZC 0206-0221 0403-0418 0507-0507 0703-0901 1023-1107 1218-0102
2028 FR-ZA 0219-0305 0422-0508 0525-0528
2028 FR-ZB 0205-0220 0408-0423 0525-0528
2028 FR-ZC 0212-0227 0415-0501 0525-0528
"""


def rows(archive, country, prefix):
    for name in archive.namelist():
        if f"/src/{country.lower()}/" in name and Path(name).name.startswith(prefix) and name.endswith(".csv"):
            with archive.open(name) as file:
                yield from csv.DictReader(io.TextIOWrapper(file, encoding="utf-8-sig"), delimiter=";")


def targets(country, row, austria):
    """Map a source row to our geographic units. Exclude local-only holidays."""
    codes = set(filter(None, row.get("Subdivisions", "").split(",")))
    groups = set(filter(None, row.get("Groups", "").split(",")))
    if not codes and not groups:
        # Ignore the unassigned Italian floating day. All-region Easter rows lack codes too.
        if country == "IT" and row["Type"] == "School" and not row["EndDate"]:
            return set()
        return POPULATION[country]
    if country in {"BE", "NL"}:
        return groups
    if country == "DE" and groups:
        return {"MV"} if "MV-ABS" in groups else set()
    if country == "AT":
        return {austria[code] for code in codes}
    if country == "CH" and row["Type"] == "School":
        if groups in ({"BE-EO"}, {"ZH-BS", "ZH-MS"}):
            return set()
        codes = {c.split("-")[0] for c in codes if c not in {"AI-OB", "GR-MS"}}
    if country == "FR":
        # Before 2020 only administrative regions were specified.
        codes |= {zone for area, zone in [("AR", "ZA"), ("GE", "ZB"), ("IF", "ZC")] if area in codes}
    return codes.intersection(POPULATION[country])


def source_dates(archive):
    school = defaultdict(list)
    public = defaultdict(set)
    austria = {r["ShortName"]: r["IsoCode"].split("-")[1] for r in rows(archive, "AT", "subdivisions")}
    for country in POPULATION:
        for row in rows(archive, country, "holidays."):
            if row["Type"] not in {"School", "Public"} or row.get("TemporalScope") == "HalfDay":
                continue
            if int(row["StartDate"][:4]) > END.year:
                continue
            start = date.fromisoformat(row["StartDate"])
            end = date.fromisoformat(row["EndDate"] or row["StartDate"])
            if end < start:
                raise ValueError(f"Inverted dates in {country} row {row['Id']}")
            if end < BEGIN or start > END:
                continue
            start, end = max(BEGIN, start), min(END, end)
            for area in targets(country, row, austria):
                key = f"{country}-{area}"
                if row["Type"] == "Public":
                    public[key].update(start + DAY * i for i in range((end - start).days + 1))
                else:
                    if key == "NL-ZU" and start == date(2027, 2, 13):
                        end = date(2027, 2, 21)  # Rijksoverheid, not the erroneous March date
                    if key == "BE-FR" and start == date(2027, 7, 3) and start == end:
                        continue  # incomplete summer break
                    school[key].append((start, end))
    return school, public


def add_supplement(school):
    for row in SUPPLEMENT.strip().splitlines():
        year, key, *periods = row.split()
        year = int(year)
        # Preserve upstream summer terms published after this snapshot.
        first_day = date(year, 6, 2) if key.startswith("IT-") and year == 2026 else date(year, 1, 1)
        last_day = date(year, 12, 31)
        if key.startswith("IT-") and year == 2027:
            last_day = date(2027, 6, 4)
        if key.startswith("FR-") and year == 2028:
            last_day = date(2028, 5, 28)
        school[key] = [(s, e) for s, e in school[key] if not first_day <= s <= last_day]
        for period in periods:
            first, last = period.split("-")
            start = date(year, int(first[:2]), int(first[2:]))
            end = date(year + (first > last), int(last[:2]), int(last[2:]))
            school[key].append((start, min(end, END)))


def merge(periods):
    merged = []
    for start, end in sorted(periods):
        if merged and start <= merged[-1][1] + DAY:
            merged[-1][1] = max(end, merged[-1][1])
        else:
            merged.append([start, end])
    return merged


def coverage(key, breaks):
    # Only individual breaks are reported for Graubünden from 2020 and pre-2020 Austria.
    if key == "CH-GR":
        return merge([*breaks, [breaks[0][0], date(2019, 12, 31)]])
    if key.startswith("AT-"):
        return merge([*breaks, [date(2020, 1, 1), breaks[-1][1]]])
    end = breaks[-1][1]
    if key.startswith("IT-"):
        end = max(end, date(2027, 6, 4))  # before first regional end of classes
    if key == "CH-JU":
        return [[breaks[0][0], date(2018, 8, 17)], [date(2019, 2, 16), end]]
    return [[breaks[0][0], end]]


def historical_public(country, area):
    # OpenHolidays starts in 2020. Earlier dates are calculated under the
    # historical rules for each Swiss canton, German state or national calendar.
    import holidays

    calendar = holidays.country_holidays(
        country, subdiv=area if country in {"CH", "DE"} else None,
        years=range(BEGIN.year, 2020), observed=False,
    )
    return {day for day, name in calendar.items() if "Knabenschiessen" not in name}


def build(archive):
    school, public = source_dates(archive)
    add_supplement(school)
    regions = []
    for country, population in POPULATION.items():
        for area, count in sorted(population.items()):
            key = f"{country}-{area}"
            breaks = merge(school[key])
            regions.append({
                "country": country, "id": key, "weight": round(count / sum(population.values()), 8),
                "coverage": coverage(key, breaks), "school": breaks,
                "publicCoverage": [[BEGIN, END]],
                "public": sorted(public[key] | historical_public(country, area)),
            })
    return {
        "meta": {
            "source": SOURCE + "/tree/" + archive.comment.decode(),
            "attribution": "OpenHolidays API, Python Holidays, EDK/IDES, Rijksoverheid, French Ministry of Education, RAI Scuola and regional calendars, Eurostat (2023)",
            "license": "https://opendatacommons.org/licenses/odbl/1-0/",
            "provisional": ["CH 2028"],
        },
        "regions": regions,
    }


def validate(snapshot):
    index = {r["id"]: r for r in snapshot["regions"]}
    expected = {f"{c}-{area}" for c, pop in POPULATION.items() for area in pop}
    if set(index) != expected or len(index) != len(snapshot["regions"]):
        raise ValueError("Missing or duplicate calendar region")
    for country in POPULATION:
        if abs(1 - sum(r["weight"] for r in index.values() if r["country"] == country)) > 1e-6:
            raise ValueError(f"Bad weights for {country}")
    for key, r in index.items():
        for field in ("school", "coverage", "publicCoverage"):
            spans = [[date.fromisoformat(d) for d in pair] for pair in r[field]]
            if not spans or spans != merge(spans) or any(s > e for s, e in spans):
                raise ValueError(f"Bad {field} ranges for {key}")
        if sorted(set(r["public"])) != r["public"]:
            raise ValueError(f"Duplicate or unordered public holiday for {key}")
        for year in range(BEGIN.year, END.year + 1):
            if sum(day.startswith(str(year)) for day in r["public"]) < 4:
                raise ValueError(f"Sparse public calendar for {key} in {year}")
        for s, e in r["school"]:
            if not any(a <= s <= e <= b for a, b in r["coverage"]):
                raise ValueError(f"School holiday outside coverage for {key}")
    for key, day, active in [
        ("DE-BW", "2016-03-29", True), ("CH-TI", "2027-03-28", True),
        ("CH-ZH", "2027-05-01", True), ("NL-ZU", "2027-03-10", False),
        ("NL-MI", "2026-05-01", True), ("FR-ZA", "2028-04-27", True),
        ("CH-ZH", "2019-05-01", True), ("NL-NO", "2016-05-01", True),
        ("IT-LO", "2027-03-28", True), ("IT-VE", "2027-04-30", True),
    ]:
        if any(s <= day <= e for s, e in index[key]["school"]) != active:
            raise ValueError(f"Unexpected school status for {key} on {day}")
    for day in ("2017-05-01", "2027-05-01"):
        if day not in index["CH-TI"]["public"] or day in index["CH-BE"]["public"]:
            raise ValueError("Unexpected cantonal May Day status")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="validate the committed data offline")
    parser.add_argument("--revision", default=REVISION, help="OpenHolidays commit or branch")
    args = parser.parse_args()
    if args.check:
        snapshot = json.loads(OUTPUT.read_text(encoding="utf-8"))
    else:
        try:
            import holidays
        except ImportError:
            parser.error("Install the build dependency with python -m pip install holidays==0.83")
        if holidays.__version__ != "0.83":
            parser.error("Rebuilding requires holidays==0.83 for reproducible historical public holidays")
        url = "https://codeload.github.com/openpotato/openholidaysapi.data/zip/" + args.revision
        with urlopen(url, timeout=60) as response, zipfile.ZipFile(io.BytesIO(response.read())) as archive:
            snapshot = json.loads(json.dumps(build(archive), default=date.isoformat))
    validate(snapshot)
    if not args.check:
        OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        # One region per line keeps git diffs local while keeping the payload compact.
        lines = [json.dumps(r, separators=(",", ":")) for r in snapshot["regions"]]
        text = '{"meta":' + json.dumps(snapshot["meta"]) + ',"regions":[\n' + ",\n".join(lines) + "\n]}\n"
        OUTPUT.write_text(text, encoding="utf-8", newline="\n")
    print(f"Validated {len(snapshot['regions'])} regional calendars")


if __name__ == "__main__":
    main()
