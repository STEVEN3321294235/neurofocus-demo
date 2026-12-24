# 連接頭帶 — IEYI 經驗總結（Windows＋MindWave Mobile 2）

> 最後更新：2026-12-24　來源：7 月嘅 commit 紀錄、舊《展覽總手冊》Part 8（2026-11-29 刪咗，仲喺 git 歷史）、組員口述

**重點：頭帶喺 Windows 用過、連到過。** 所以而家唔係由零開始，係**重複返 7 月嗰套步驟**，再加一樣新嘢：將 raw data 存落檔案。

---

## 一、7 月發生過咩事

| 日期 | 發生咩事 | 證據 |
|---|---|---|
| 7/25 | Windows 手提電腦**首次收到真頭帶數據** | commit `66bfdc5c` 至 `5257e9ea` |
| 7/25 | 搜尋 port 嗰陣，COM6 同 COM3 開到但冇數據；**COM5 先係頭帶** | commit `1fbdd11e` |
| 7/25 | COM5 一開始出錯 121／233，即係頭帶未應機，要熄咗再開 | 同上 |
| 7/28–29 | 北京 IEYI 攤位，用 Windows 10 電腦示範真 EEG | 組員口述；GitHub 搵唔到當日截圖或者數據檔 |
| 11/29 | **同一部 Windows 電腦**連唔到，Mac 亦連唔到 | 組員口述、[TALE.md](TALE.md) |

**7 月有乜、冇乜**

| 有 | 冇 |
|---|---|
| 真頭帶嘅專注分（每秒 1 個）即時推動隻船 | raw data 檔案：當時收到就掉咗，冇存低 |
| 搵到同修好 port、訊號、門檻嘅問題 | 連續 15 分鐘或者以上嘅穩定紀錄 |

所以可以講「我哋喺 7 月用真頭帶示範過」，**未可以**講「我哋有真腦電波研究數據」。7/27 酒店嗰次 4 人測試計劃用相機，唔係頭帶。

### 同一部電腦，點解 7 月得、11/29 唔得？

未確定，因為當日冇記低 bridge 視窗寫咩。但可以收窄：

| 可能 | 判斷 | 根據 |
|---|---|---|
| 電腦唔支援 | ❌ 排除 | 同一部電腦 7 月連到 |
| 11 月改 code 改壞咗讀數 | ❌ 排除 | 同一段模擬數據，7 月版同 11 月版讀數完全一樣 |
| **網站等唔切** | ⚠️ 可疑，**已修正** | 舊 bridge 會先喺空 port 等 12 秒先試 COM5，但網站等 18 秒就放棄。模擬入面，頭帶要 8 秒先接通嘅話，第 21 秒先有數，網站已經話「收唔到」。而家先試頭帶個 port，第 9 秒就有數 |
| 頭帶俾 Mac 霸住 | ⚠️ 可疑 | 當日試過 Mac，而頭帶一次只可以連一部機 |
| 電池弱，或者頭帶未應機 | ⚠️ 可疑 | 7 月都試過，要熄開 2–3 次 |
| COM 號碼變咗 | ⚠️ 可疑 | 重新配對之後，號碼可能唔再係 COM5 |

### 喺嗰部電腦跟次序試（約 10 分鐘，唔使開網站）

1. **Mac 同手機藍牙熄咗佢**，喺 Mac 忘記埋呢個頭帶。
2. 頭帶換新 AAA 電，熄機 5 秒，再開。
3. 行 `check_eeg_windows.bat --list`，睇邊個寫 `OUTGOING`。
   - 有：記低號碼，跳去第 5 步。
   - 冇：做第 4 步。
4. Windows 移除頭帶 → 重開機 → 再配對 → 再做第 3 步。
5. 行 `check_eeg_windows.bat COM5`（換做你見到嘅號碼）。寫 `headset not answering` 就熄開頭帶，佢會自己再試，最多 5 次。
6. **影低成個畫面**，得唔得都影，再填落最尾個表。

---

## 二、跟住做（優先用返 IEYI 嗰部 Windows 10 電腦）

**第一次，或者換咗電腦**
1. 下載最新版 GitHub 檔案，解壓。裝 Python 3，再雙擊 `install_eeg_bridge_windows.bat`。
2. 頭帶入**新 AAA 電**，開機。
3. 配對：
   - **Windows 10**：設定 → 裝置 → 藍牙與其他裝置 → 新增藍牙或其他裝置 → 藍牙 → 揀 `MindWave Mobile`。
   - **Windows 11**：設定 → 藍牙與裝置 → 新增裝置。搵唔到就將「藍牙裝置探索」改做**進階**。
   - 問密碼就入 `0000`。

**每次**
1. 電腦插電，**關閉自動睡眠**。關 Teams、OneDrive、Discord。
2. 手機藍牙關咗佢。NeuroSky app 同 bridge 視窗都關咗佢，因為頭帶一次只可以俾一個程式用。
3. 戴頭帶：感應器貼實額頭皮膚，**耳夾夾實耳珠**，撥開頭髮。坐定 30 秒。
4. 雙擊 **`check_eeg_windows.bat`**。佢會錄 60 秒，見到提示先用力眨眼。
5. 三項都 `PASS`，先開始正式錄製，或者雙擊 `start_2a_demo_windows.bat` 開網站（用 Chrome）。

**IEYI 嗰部電腦可以試快啲嘅方法**：喺資料夾開 cmd，行 `check_eeg_windows.bat COM5`。重新配對之後號碼可能會變，唔啱就唔好打 COM5，等佢自己搵。

### 指令

| 想做 | 行呢句 |
|---|---|
| 60 秒測試 | `check_eeg_windows.bat` |
| 睇有咩 port | `check_eeg_windows.bat --list` |
| 錄 15 分鐘 | `check_eeg_windows.bat --minutes 15 --name U1-T2` |
| 錄 90 分鐘 | `check_eeg_windows.bat --minutes 90 --name U1-P1` |

`U1` 係用戶代號，`P1` 係第幾次。**唔好用真名。**

---

## 三、出事點算

| 畫面或者情況 | 即係 | 做乜 |
|---|---|---|
| `headset not answering`（錯 121／233） | port 啱，但頭帶未應機。**7 月就係呢個** | 頭帶熄咗再開，重複 2–3 次；換新電 |
| `opened, but no headset data` | 多數係錯 port。Windows 配對會開兩個 port，只有 Outgoing 嗰個有數據 | 等佢試下一個 |
| `No Bluetooth OUTGOING port` | 配對咗，但 Windows 冇開到數據 port（[NeuroSky](https://support.neurosky.com/kb/mindwave-mobile-2/cant-get-connection-with-mindwave-mobile-2) 話 Windows 10 有時會咁） | 移除裝置 → 重開機 → 再配對；更新藍牙驅動程式 |
| `in use` | 有其他程式霸住 | 關 bridge 視窗同 NeuroSky app |
| `FAIL Contact` | 連到，但貼得唔好 | 抹額頭同感應器，再調位置 |
| 接觸 100，但專注分一直係 0 | 耳夾鬆咗，或者未夠 10–30 秒準備 | 夾實耳珠，坐定等 |
| `contact and bands arrive but raw samples do not` | 頭帶冇送 raw | 影低畫面，寫入研究紀錄 |
| 錄到一半斷線 | 佢會自己重連，缺咗嘅秒數留空，唔會作數 | 睇完場結果有冇 PASS |
| Mac 配對到但冇數據 | 頭帶用舊式藍牙，新版 macOS 經常咁 | 唔好再試 Mac，一律用 Windows |

---

## 四、錄到嘅檔案

存喺 `eeg_data/`，只留喺部電腦，唔會上傳 GitHub。每次錄完自己備份去 USB。

| 檔案 | 入面有乜 | 用嚟做乜 |
|---|---|---|
| `..._raw.csv` | 每秒約 512 個原始數值（頭帶自己嘅單位，唔係 µV） | 證明有原始數據；90 分鐘約 30 MB，**Excel 開唔晒** |
| `..._seconds.csv` | 每秒一行：raw 個數、接觸、專注分、8 個頻段 | 搵專注規律；Excel 開到 |

**狀態**：呢個錄製工具只用模擬頭帶測過，**未喺 Windows 真頭帶行過**。第一次 PASS 之後，喺呢度寫低日期、電腦型號同 COM 號碼。

| 日期 | 電腦 | Windows 版本 | COM | 結果 |
|---|---|---|---|---|
| | | | | |
