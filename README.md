# NeuroFocus

用 MindWave Mobile 2 腦電波頭帶（或者鏡頭／示範）做專注小實驗嘅網站。

| 文件 | 內容 |
|---|---|
| [docs/TALE.md](docs/TALE.md) | TALE 12/3：To-do、流程、第 4 段次序、項目大綱、Pilot（n=3）、英文講稿、Q&A |
| [docs/TALE_PPT_OUTLINE.md](docs/TALE_PPT_OUTLINE.md) | TALE PowerPoint 大綱：29 張投影片、每張時間、素材、Q&A 後備 |
| [docs/SF_LONG_TERM.md](docs/SF_LONG_TERM.md) | 創科展＋長遠：搵出幾時跌專注、跌之前提休息；日程、To-do、規則、試用設計、官方評分對照 |
| [TALE-Pilot-results/](TALE-Pilot-results/) | Pilot 結果：T0、T1、T2、Summary（自評圖、預測圖、結果頁截圖、CSV） |
| [docs/tale/NeuroFocus_Lab.pdf](docs/tale/NeuroFocus_Lab.pdf) | 計劃書 |
| [docs/STUDY_MATERIALS_PRINT.md](docs/STUDY_MATERIALS_PRINT.md) | 溫書模式教材紙本版（自動生成） |
| [docs/supabase_schema.sql](docs/supabase_schema.sql) | 帳戶數據庫結構 |

---

## 1. 點樣開

| 用途 | 做法 |
|---|---|
| **真腦電波（Windows）** | 第一次：裝 Python 3 → 藍牙配對 `MindWave Mobile 2` → 雙擊 `install_eeg_bridge_windows.bat` → 雙擊 `check_eeg_windows.bat` 確認收到 raw data（見「3」）。之後每次：雙擊 **`start_2a_demo_windows.bat`**（會開 bridge＋本機網站＋Chrome `http://localhost:8000/#home`）。 |
| **冇頭帶（任何電腦）** | `python3 serve_local.py`，開 `http://localhost:8000/#home`，揀「鏡頭」或者「示範」。 |
| **Mac** | 只做網站／後備機：`start_demo_mac.command`。⚠️ MindWave Mobile 2 用舊式藍牙 Classic SPP，喺新版 macOS **經常配對到但攞唔到數據**，NeuroSky 亦停咗支援 macOS——**真腦電波一律用 Windows**。 |

- 一律用 **Chrome**（Safari／部分 Firefox 會攔 `ws://127.0.0.1`）。
- 唔好用 `node server.js`：佢唔識 `.mjs`，鏡頭模組會載入失敗。用 `serve_local.py`。
- 網站全部檔案已經自存喺 `vendor/`，冇網絡都行到（登入會用本機帳戶）。

## 2. Lab 實驗流程

首頁「開始實驗」→ Setup：

1. **比較乜嘢**：手機喺枱／收起（預設）、有歌詞／冇歌詞音樂、有音樂／安靜、或者自訂 A／B。
2. **點樣量度**：
   - **顏色文字題**（約 5 分鐘）：練習 → 靜坐 30 秒 → 90 秒答題 → 自評 → 轉換 → 90 秒 → 自評。
   - **持續量度（溫習）**（預設每段 15 分鐘、轉換 5 分鐘，可改）：冇題目，照平時溫書；畫面只得計時同訊號燈。
3. **輸入**：腦電波頭帶／鏡頭（估算，唔係腦電波）／示範（模擬腦電波）。

共通：訊號檢查、靜坐 baseline、兩種次序 2:2 平衡（每種比較、每種量度方式各自一條隊）、每段後自評 1–10。

**持續量度特有**
- 撳 **M** 記低事件；之後 4 秒內撳 1 望手機／2 有人入房／3 其他。
- 每 10 秒自動儲存；當機或者 reload 之後，Setup 會出「繼續」（由斷開嗰秒接落去，缺口會記低，唔補假數據）或者「放棄並下載已收集數據」。
- Screen Wake Lock 保持螢幕開住；視窗被遮住都唔會失數（用頭帶封包本身嘅時間）。
- 腦電波要有 **⅔ 時間**訊號良好先計（15 分鐘 = 600 秒）。

**結果頁**：一句結論＋每項指標嘅對比＋圖（逐秒專注分數；持續量度另有兩段每分鐘平均疊圖）。
匯出：**三個 CSV**（或者一次過下載）、**A4 列印版（另存 PDF）**、**成頁 PNG**、**每張圖 PNG**。

### 數據檔案
| 檔案 | 內容 |
|---|---|
| `…_summary.csv`／`…_study-summary.csv` | 每次測試一行（同一個帳戶、同一種比較） |
| `…_seconds.csv`／`…_study-seconds.csv` | 每秒一行：專注分數、訊號、8 個頻段、自家指數（持續量度另有 page_hidden／backfilled／markers） |
| `…_answers.csv`／`…_study-markers.csv` | 每題一行／每個事件一行 |

檔名尾：`_DEMO` 示範、`_CAMERA` 鏡頭、`_TEST` 快速測試、`_PARTIAL` 放棄咗嘅持續量度。
`condition` 欄嘅 `on` = 情況 A（預計分心，藍色），`off` = 情況 B（金色）；手機以外嘅比較，summary 會有 `condition_a_name`／`condition_b_name`。

## 3. 排解問題

**第一次連頭帶（Windows）：先確認收到 raw data，先開網站**
1. **準備**：Windows 電腦、Python 3、新 AAA 電池。雙擊 `install_eeg_bridge_windows.bat` 裝一次。
2. **關晒其他程式**：頭帶同一時間只可以連一個 app 同一部機。手機藍牙要關，NeuroSky app 同 bridge 視窗都要關。
3. **配對**：開頭帶 → Windows 設定 → 藍牙與裝置 → 新增裝置 → 揀 `MindWave Mobile`。問密碼就入 `0000`。搵唔到，就將「藍牙裝置探索」由預設改做**進階**。
4. **戴好**：感應器貼實額頭皮膚，耳夾夾耳珠，撥開頭髮。
5. **測試**：雙擊 **`check_eeg_windows.bat`**，坐定 60 秒，見到提示就用力眨眼。三項都 `PASS` 就搞掂。

| 測試畫面 | 即係 | 做乜 |
|---|---|---|
| `No Bluetooth OUTGOING port` | 配對咗，但 Windows 冇開到數據 port（[NeuroSky](https://support.neurosky.com/kb/mindwave-mobile-2/cant-get-connection-with-mindwave-mobile-2) 話 Windows 10 有時會咁） | 移除裝置 → 重開機 → 再配對；更新藍牙驅動程式 |
| `headset not answering` | 搵到 port，頭帶冇回應 | 頭帶熄咗再開；換電 |
| `in use` | 有其他程式霸住 | 關 bridge 視窗同 NeuroSky app |
| `opened, but no headset data` | 多數係錯 port | 等佢試下一個；或者 `check_eeg_windows.bat COM5` 指定 |
| `FAIL Contact` | 連到，但貼得唔好 | 抹額頭同感應器，再調位置 |
| `contact and bands arrive but raw samples do not` | 頭帶冇送 raw | 影低畫面，寫入研究紀錄 |

睇 port：喺資料夾開 cmd，行 `check_eeg_windows.bat --list`。錄 15 分鐘：`check_eeg_windows.bat --minutes 15 --name P1`（名用代號，唔用真名）。

**過咗測試先開網站**：雙擊 `start_2a_demo_windows.bat`。要指定 port 就行 `start_eeg_bridge_windows.bat COM5`。網頁連唔到 bridge：網址加 `?bridgeUrl=ws://127.0.0.1:8765`。

**raw data 喺邊**：`eeg_data/` 入面兩個 CSV。`_raw.csv` 係每秒約 512 個原始數值（頭帶自己嘅單位，唔係 µV）；`_seconds.csv` 係每秒一行，有接觸、專注分同 8 個頻段。只留喺部電腦，唔會上傳或者 commit。網站本身唔會存 raw。

**訊號**：bridge 嘅 signal 係 100 = 接觸完美；≥70 良好、30–69 弱、<30 冇接觸。eSense 0 當「冇讀數」，唔當 0 分。

**登入顯示「連唔到帳戶伺服器」**：Supabase 專案可能被暫停（免費版閒置會 pause），去 dashboard 撳 Restore；或者網絡擋咗 `*.supabase.co`。

## 4. 開發者

| 網址參數 | 作用 |
|---|---|
| `?fast=1` | 快速測試：一分鐘當一秒（任何輸入都生效），結果標 `_TEST`，唔計入次序平衡。只喺當次網址有效。 |
| `?labfast=1`／`0` | 舊式排練加速（十分之一，頭帶唔生效），會記住。 |
| `?demo=1`／`0` | FPS meter 同 `EEG_APP.debug`，會記住。 |

測試：
```bash
node scripts/test_lab.mjs        # 邏輯＋Stroop 輸出 golden copy（逐 byte）
node scripts/check_i18n.mjs      # 中英文字檢查
python3 serve_local.py &         # 然後：
node scripts/e2e_tale.mjs study-demo-fast   # 持續量度全流程（含中途 reload）
node scripts/e2e_tale.mjs full-demo         # 顏色文字題
node scripts/fit_shots.cjs out/             # Setup 喺 6 個螢幕尺寸唔使 scroll
```
模擬頭帶（Linux／Mac，加 `--raw` 可以試 `eeg_record.py`）：`python3 tests/fake_headset.py` → `python3 eeg_bridge.py <port>` → `node scripts/e2e_tale.mjs study-eeg-fast`。
**唔好喺收真數據時開模擬頭帶**——佢嘅數據會當真頭帶處理。

### 架構
- 前端：Vanilla JS ES modules、hash router、Three.js；冇 build step。
- 訊號：MindWave Mobile 2 →（藍牙 SPP）→ `eeg_bridge.py` 解析 ThinkGear（attention、signal、8 個頻段 0x83）→ WebSocket `ws://127.0.0.1:8765` → 瀏覽器。**腦電波數據唔上雲。**
- Lab：`pages/lab/`（`labController.js` 流程、`labAnalysis.js` 計算、`labCsv.js` 檔案、`labStore.js` 本機儲存、`labVariables.js` 比較乜嘢、`results.js`／`charts.js` 結果頁）。
- 帳戶：Supabase（`docs/supabase_schema.sql`）；Lab 記錄只存本機瀏覽器。
- 其他模式（訓練、挑戰、溫書）喺首頁「其他模式」；溫書教材紙本版：`docs/STUDY_MATERIALS_PRINT.md`。
- 計劃書同任務原文：`docs/tale/`。
