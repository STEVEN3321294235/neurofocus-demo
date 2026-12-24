# NeuroFocus

**我哋幫你休息完，返嚟溫書。** 一個手機 App，入面住咗隻寵物：令你分心嗰部手機，變做叫你返嚟嗰部。

⭐ **先睇：[Proposal](docs/PROPOSAL.md)**，睇呢份就明成個 project。

| | 文件 | 內容 |
|---|---|---|
| **而家** | [docs/PROPOSAL.md](docs/PROPOSAL.md) | 做乜、點樣試、死線、To-do list |
| **補充** | [docs/APP.md](docs/APP.md) | App 同寵物設計：畫面、幾時做乜、搗蛋規矩、分兩步整 |
| | [docs/EXECUTION.md](docs/EXECUTION.md) | 執行手冊：記錄紙、問卷、招募訊息、特別情況、App 檢查清單、大會要求 |
| | [docs/MEASUREMENT.md](docs/MEASUREMENT.md) | 量度 scale、預期效果、限制 |
| | [docs/SF_FIT.md](docs/SF_FIT.md) | 逐條官方評分、使唔使用 EEG |
| | [docs/INNOVATION.md](docs/INNOVATION.md) | 創新、發展空間 |
| | [docs/RESEARCH_LOG.md](docs/RESEARCH_LOG.md) | 研究紀錄，每次試完加一段 |
| | [docs/SF_EVIDENCE.md](docs/SF_EVIDENCE.md) | 研究點講、評審可能問 |
| **遲啲先用** | [docs/EEG_CONNECT.md](docs/EEG_CONNECT.md) | 連接頭帶（Windows） |
| **做完咗** | [docs/TALE.md](docs/TALE.md)、[PowerPoint 大綱](docs/TALE_PPT_OUTLINE.md)、[計劃書](docs/tale/NeuroFocus_Lab.pdf) | TALE（12/3） |
| | [TALE-Pilot-results/](TALE-Pilot-results/) | 11 月 pilot 結果 |
| | [docs/archive/](docs/archive/) | 舊計劃，只作紀錄 |
| **技術** | [溫書教材](docs/STUDY_MATERIALS_PRINT.md)、[數據庫結構](docs/supabase_schema.sql) | 網站用 |

⚠️ **新方向係手機 App（Flutter），未開始寫。** 下面全部係**舊網站**嘅說明：航海遊戲、腦電波實驗。留低做紀錄，唔會搬晒去 App（點處理睇 [APP.md](docs/APP.md) 第七部分）。

---

## 1. 點樣開

| 用途 | 做法 |
|---|---|
| **真腦電波（Windows）** | 第一次：裝 Python 3 → 藍牙配對 `MindWave Mobile 2` → 雙擊 `install_eeg_bridge_windows.bat` → 雙擊 `check_eeg_windows.bat` 確認收到 raw data（[步驟](docs/EEG_CONNECT.md)）。之後每次：雙擊 **`start_2a_demo_windows.bat`**（會開 bridge＋本機網站＋Chrome `http://localhost:8000/#home`）。 |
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

**連頭帶、收 raw data、錯誤對照** → **[docs/EEG_CONNECT.md](docs/EEG_CONNECT.md)**（IEYI 用過嘅步驟）。最短版本：新 AAA 電 → 配對 → 關晒其他用緊頭帶嘅程式 → 雙擊 `check_eeg_windows.bat` → 三項 PASS 先開網站。

**網頁連唔到 bridge**：網址加 `?bridgeUrl=ws://127.0.0.1:8765`。要指定 port：`start_eeg_bridge_windows.bat COM5`。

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
