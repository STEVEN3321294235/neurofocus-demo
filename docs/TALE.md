# TALE 2026 — NeuroFocus Lab 準備文件

> 根據《TALE Prep.（11/28）》更新　最後更新：2026-11-30（一）01:30 香港時間　相關：[SF_LONG_TERM.md](SF_LONG_TERM.md)・[README](../README.md)
> 出席（11/28 會議）：Ms Wong、Steven、Tsz Yin、Jaslene、Wong Yu（Hayley 旁聽）

---

## 一、To-do（香港時間）

| 日期 | 事項 | 負責 | 完成 |
|---|---|---|---|
| 11/29（日） | 讀熟自己講稿，自行計時 | 全組 | ☐ |
| 11/29（日） | 備份 pilot 所有 CSV、影片、相片 | Steven | ☐ |
| 11/29（日） | 下載簡報素材 [`canva-export/`](../canva-export/) | Steven | ☐ |
| 11/30（一） | 晚上全組網上對稿一次（今日唔做實驗） | 全組 | ☐ |
| 11/30（一） | 按「五、講稿改動」更新第 3、5、7 段 | Steven、Wong Yu | ☐ |
| 12/1（二） | **交影片定稿（MP4）＋投影片定稿** | Steven | ☐ |
| 12/1（二） | 用 Windows 跟 [README › 排解問題](../README.md#3-排解問題) 試通頭帶 | Steven | ☐ |
| 12/2（三） | 回校連片連 PPT 完整綵排一次＋10 分鐘 Q&A 練習 | 全組 | ☐ |
| 12/3（四） | 09:30 試機，10:00 正式開始 | 全組 | ☐ |

---

## 二、TALE 當日流程｜12/3（四）

- 09:30：115B 集合、試機；10:00–12:00：研討會正式開始
- 總共 30 分鐘：20 分鐘 Presentation＋10 分鐘 Q&A

| 時間 | 段落 | 負責 | 形式 |
|---|---|---|---|
| 0:00–1:30 | 1. 開場問題 | Tsz Yin | 現場 |
| 1:30–3:30 | 2. 我哋由邊度開始 | Jaslene | 現場 |
| 3:30–6:00 | 3. 溫習陪伴：前、中、後 | Steven | 現場 |
| 6:00–10:00 | 4. 示範影片 | Steven | 預錄（4 分鐘） |
| 10:00–12:30 | 5. 點樣誠實咁睇結果 | Wong Yu | 現場 |
| 12:30–14:30 | 6. 私隱同我哋嘅分別 | Jaslene | 現場 |
| 14:30–17:00 | 7. 下一步 | Wong Yu | 現場 |
| 17:00–19:00 | 8. 總結 | Tsz Yin | 現場 |
| 19:00–20:00 | 緩衝（轉場、播片預留） | — | — |

Q&A 分工：技術 → Steven｜數據及試行 → Wong Yu｜整體方向 → Tsz Yin｜設計及私隱 → Jaslene
應答原則：先一句直答，再補一個具體例子；被追問先講技術細節；未測試過就誠實講 "We haven't tested that yet"，切勿亂估。

---

## 三、項目主旨與現況

**Core：NeuroFocus Lab 係一個溫習陪伴工具，幫中學生用自己嘅數據，搵出最易專心嘅環境同條件，慢慢建立良好溫習習慣。**

### 「溫習陪伴模式」框架

| 階段 | 功能內容 | 現時進度（11/29） |
|---|---|---|
| 溫習前 | 環境小實驗：揀一條問題（手機喺枱 vs 收起／有歌詞 vs 冇歌詞／有音樂 vs 安靜／自訂 A vs B），做兩次 90 秒顏色文字題，約 5 分鐘得出個人結果 | ✅ 已完成 |
| 溫習中 | 持續量度：每段溫 15 分鐘（可改），只顯示計時＋訊號燈，撳 M 記事件，每段後自評 | ✅ 已完成（新） |
| 溫習中 | 專注持續下跌時溫和提示＋30 秒深呼吸 | 🟡 舊版訓練模式有；Lab 未接駁 |
| 溫習中 | 唔戴頭帶：計時器＋自評 | 🟡 未開發 |
| 溫習後 | 長期紀錄、進步趨勢、個人化「溫習－休息」時間表 | 🟡 紀錄有；時間表留待創科展 |

### 進度總覽

✅ 已完成
- 完整測試（約 5 分鐘）：訊號檢查 → 練習 20 秒 → 靜坐 30 秒 → 情況一 90 秒 → 轉換 30 秒 → 情況二 90 秒
- **持續量度（溫習）**：每段 15 分鐘、轉換 5 分鐘（可改）；腦電波＋自評；撳 M 記事件；每 10 秒自動儲存，當機後可以由斷開位置繼續；保持螢幕開住；視窗被遮住都唔會失數
- **四種比較**：手機、歌詞、音樂、自訂 A／B
- 1 分鐘快速體驗：專心 20 秒 vs 望手機 20 秒（唔計入正式數據，專作展覽示範）
- 公平設計：固定 120 題題庫；次序隨機分配，每種比較各自 2:2 平衡；測試期間關閉呼吸提示免干擾
- 數據處理：直接讀取原始腦電波 8 個頻段；良好訊號少過 ⅔ 時間就唔計腦電波；匯出 3 個 CSV＋A4 PDF＋PNG 圖片
- **EEG 後備（可開關）**：頭帶冇數據時自動轉用模擬腦電波，結果頁會註明
- 結果頁：一句淺白結論，並列比較各項指標並標明是否一致；全站中英文分開
- 新版代碼已合併 `main`（要上 Vercel 網址確認已更新）

⏳ 未完成
- 真頭帶配真人試行：11/29 pilot 用 MacBook，MindWave 2 連唔到，要改用 Windows
- 溫習中提示＋呼吸（Lab 版）、唔戴頭帶計時＋自評
- 個人化時間表、兩星期後重測

**TALE 呈現策略**：集中介紹已完成嘅「溫習前」小實驗同「溫習中」持續量度；提示、呼吸同時間表定位為下一步，坦誠交代進度。

### 四項共識
- ☐ 採用「溫習陪伴模式」作整體項目框架
- ☐ TALE 簡報主角為「溫習前」小實驗（加上新完成嘅持續量度）
- ☐ 如實交代進度，講清邊啲做好、邊啲未做
- ☐ 示範環節播預錄影片，唔做即場操作

---

## 四、Pilot 11/29（日）結果

| 測試 | 問題 | 每段長度 | 自評 A → B（真數據） | 腦電波 |
|---|---|---|---|---|
| Test 1 | 手機喺枱 → 收起 | 15 分鐘 | **6 → 8** | 冇量度到：EEG 後備，模擬數據 |
| Test 2 | 有歌詞音樂 → 冇歌詞／專注音樂 | 15 分鐘 | **3 → 5** | 冇量度到：EEG 後備，模擬數據 |

- 每個測試 1 位參加者；兩次都係「冇干擾嗰段」自評較高，方向同假設一致。
- 失敗原因：MindWave Mobile 2 用舊式藍牙 Classic SPP，喺 macOS 配對到但收唔到數據 → **之後一律用 Windows**。
- 可以用嘅材料：自評、觀察筆記、參加者戴頭帶嘅相片同影片。
- Test 2 預測（研究者估計，**未經量度**）：有歌詞約 60、冇歌詞約 71 → 只可以放喺「假設」嗰版。
- 截圖入面嘅腦電波數字係隨機模擬出嚟，**唔可以當發現講**。

### 簡報素材

| 檔案 | 用途 |
|---|---|
| [`canva-export/charts/ratings-test1.png`](../canva-export/charts/ratings-test1.png) | Test 1 結果（真自評） |
| [`canva-export/charts/ratings-test2.png`](../canva-export/charts/ratings-test2.png) | Test 2 結果（真自評） |
| [`canva-export/charts/prediction-test2.png`](../canva-export/charts/prediction-test2.png) | 只放「假設」嗰版 |
| [`canva-export/test1-phone/`](../canva-export/test1-phone/) | 結果頁、圖表、PDF、CSV（EEG 後備，已標示） |
| [`canva-export/test2-lyrics/`](../canva-export/test2-lyrics/) | 同上，Test 2 |

有用到呢啲圖嘅投影片，一定要保留「EEG mode · fallback（simulated）」同「Prediction」字眼。

---

## 五、與 Ms Wong 嘅理解差異＆回應

| 項目 | Ms Wong 嘅理解／顧慮 | 我哋現時做法（11/29 更新） | 溝通重點 |
|---|---|---|---|
| 方向 | 擔心我哋放棄「協助溫習」 | 冇放棄：小實驗即「溫習前」，持續量度即「溫習中」 | 強調小實驗係框架嘅第一步 |
| 重點 | 著重溫習中監測、提醒及長期習慣 | 溫習中持續量度已完成；提醒同習慣分階段開發 | 接納整體框架，分階段開發 |
| 頭帶 | 唔使長期戴，配合計時同深呼吸 | 持續量度只戴 15 分鐘；計時＋自評（唔戴頭帶）未開發 | 列入創科展開發目標 |
| 時間 | 舊圖寫測試需時 4 分鐘／15 分鐘 | 答題 90 秒 × 2（約 5 分鐘）；溫習每段 15 分鐘 | 主動交代兩種量度方式 |
| 市場定位 | 可強調「填補學生市場空白」 | 內地曾有公司賣頭帶畀學校監察學生 | 改強調「學生自主使用」，避講「空白」 |
| 示範影片 | 可能期望見到真人畫面 | 網站錄影＋pilot 真人片段 | 真人片段已有（11/29） |
| 真人試行 | 關心係咪已經做咗 | 11/29 做咗 pilot，但頭帶連唔到 Mac，只有自評數據 | 照實講，交代改用 Windows |

### 預計提問及回應策略

**Q1. 點解唔直接做「溫習中」監測？**
- 一句答：要搵出學生喺咩環境最專心，監測先有意義，所以由「溫習前」入手；而家「溫習中」持續量度都已經做好。
- 詳解：單點頭帶唔適合連續戴幾粒鐘（唔舒服，眨眼又干擾訊號），所以每段只戴 15 分鐘。
- 折衷方案：簡報加一段舊版訓練模式嘅「分心提示＋呼吸」示範，並講明屬舊版功能。

**Q2. 點解學生會持續用？**
- 一句答：每次結果會畀一個具體小建議，兩星期後重測同一題，可以親眼見到變化。
- 詳解：有現成題庫唔使自己諗；每次只用 5 分鐘；紀錄累積方便追蹤進步。
- 折衷方案：坦承長遠黏著度仍待驗證，創科展透過第二輪試行測試。

**Q3. 學生唔知要問咩問題點算？**
- 一句答：系統內置預設比較，第一條就係大家最關心嘅手機問題。
- 詳解：而家有手機、歌詞、音樂、自訂 A／B；次序由系統安排。
- 折衷方案：之後加「推薦問題」標籤，按問卷結果優先推薦熱門題目。

**Q4. 長遠有冇效？**
- 一句答：暫時未有數據，呢個正係下一步要驗證嘅嘢。
- 詳解：創科展前做約 40 人實驗，再加兩星期後重測。
- 折衷方案：TALE 只講「點樣驗證」，唔好聲稱「已經有效」。

**Q5. 真人試行做咗未？**
- 一句答：11/29 做咗第一次 pilot，兩個 15 分鐘測試。
- 詳解：頭帶連唔到 MacBook，系統轉用模擬腦電波完成流程，所以只計自評：手機 6→8、歌詞 3→5。
- 折衷方案：講稿第 5 段用 C 版，交代改用 Windows 同約 40 人計劃。

**Q6. 影片淨係錄網站夠唔夠？**
- 一句答：夠，重點係展示測試流程同結果頁；而且加埋 pilot 真人片段。
- 詳解：預錄保證質素，避開即場網絡或頭帶失靈。
- 折衷方案：如老師想見更多真人畫面，可以加長 pilot 片段。

**Q7. 20 分鐘點分配？**
- 一句答：現場講 15 分鐘＋播片 4 分鐘＋1 分鐘緩衝。
- 詳解：4 位組員每人現場講約 2.5 至 5 分鐘。
- 折衷方案：如超時，可以刪減第 7 段，重點併入總結。

**Q8. 可唔可以講「填補學生市場空白」？**
- 一句答：我哋會聚焦講「中學生自主使用」嘅分別。
- 詳解：內地曾有學校用腦電波頭帶監察學生被叫停，評判可能知情，講「空白」易被挑戰。
- 折衷方案：改講「協助學生自主溫習嘅產品仍然非常少」。

---

## 六、英文講稿（11/29 更新）

語速設定約每分鐘 120 字，已預留緩衝。

### 1. 開場問題｜Tsz Yin（1:30）
重點：提問吸睛、介紹團隊、帶出主題

Good morning, everyone! Before we start, a quick question. Think about the last time you sat down to study for two hours. How much of that time were you really focused?

Be honest. For most of us, it's a lot less than two hours. Our phone buzzes. A song gets stuck in our head. We "just check one thing." And the tricky part is, we usually don't notice we've drifted until much later.

We're four Form 5 students from Shun Tak Fraternal Association Cheng Yu Tung Secondary School in Hong Kong. I'm Mag, and with me are Jaslene, Steven and Wong Yu. Exams are getting closer for us, so this problem feels very real.

Today, we'd like to show you NeuroFocus Lab. It's a study companion that helps students find out when they focus best, using a low-cost brainwave headband and a short test. But first, let's go back to where it all started.

### 2. 我哋由邊度開始｜Jaslene（2:00）
重點：上年嘅遊戲 → 評審 3 條尖銳問題 → 今年轉型

Last year, our project was also called NeuroFocus, and honestly, it was a game. You wore a headband and steered a 3D sailboat with your focus. When your mind wandered, the boat slowed down.

We showed it in competitions, and at an invention exhibition in Beijing this summer. A lot of people enjoyed trying it. But we kept hearing the same three questions: What problem does it actually solve? Where does the focus number come from? And do you have any real data? Those were fair questions, and we didn't have good answers.

So we went back and asked ourselves three things. Who is this really for? Students like us, especially before exams. What do students actually want to know? Not "what's my score," but "what should I change about the way I study?" And how do we keep it honest?

Our old version used a focus score from the headband company, and we couldn't explain how it was worked out. So this year, we read the raw brainwave data ourselves, and we always check it against how the student actually did and how they felt. That's how our game turned into a lab. Steven will explain the idea.

### 3. 溫習陪伴：前、中、後｜Steven（2:30）
重點：溫習前／中／後框架，兩種量度方式，最後清楚交代進度

NeuroFocus Lab works like a study companion. It helps at three moments: before you study, while you study, and after you study.

Before you study, you run a small experiment on yourself. You pick a question, like "Does having my phone on the desk make it harder to focus?" Right now you can compare your phone on the desk or put away, music with or without lyrics, music or quiet, or set your own A and B.

Then you do the same short test twice, once in each situation. Each round is a 90-second color-word test. You see a word like "RED" printed in blue, and you tap the color, not the word. It sounds easy, but your brain has to work a bit harder, which makes it a good way to measure focus. The whole thing takes about five minutes. At the end, you get an answer in plain words, like: "Without your phone nearby, you got more right and answered faster."

While you study, there is a second way to measure. You simply study for fifteen minutes in each situation, while the headband records your brainwaves, and then you rate how focused you felt. The screen only shows a timer and a small signal light, so it doesn't distract you.

After you study, your results build up over time, so you can see your own pattern and, later on, get a study-and-break routine that fits you.

To be clear: the "before" test and the fifteen-minute study measurement are fully built. The breathing break comes from our older version, and the rest is what we're building next. Now, let me show you how it works.

### 4. 示範影片｜Steven（預錄 4:00）
播片代替即場操作，避免技術失靈。內容見「七、示範影片方案」。

### 5. 點樣誠實咁睇結果｜Wong Yu（2:30）
重點：三重指標、嚴格訊號門檻、只與自己比較、pilot 照實講

So how do we know the result means something? We use three measures, not one. First, how you did on the test: how many you got right, and how fast. Second, your brainwaves: both the headband's own focus score and our own measure from the raw data. Third, how focused you felt, on a scale from 1 to 10.

If all three point the same way, we tell you. If they don't, we tell you that too, and suggest trying again. We never hide a result just because it doesn't look good.

We're also strict about the signal. The headband has only one sensor, on your forehead, so blinking or frowning can mess up the reading. If fewer than 60 of the 90 seconds have a good signal, we don't count the brainwave part at all. For a fifteen-minute study session, it's two thirds of the time.

And we only compare you with yourself. Everyone's brainwaves are different, so comparing two people's numbers wouldn't mean much.

【C 版：11/29 pilot（使用此版）】
On Sunday we ran our first pilot: two fifteen-minute study tests. The headband didn't connect to our MacBook, so the system switched to simulated brainwaves, and we only count the self-ratings. In both tests, the student felt more focused without the distraction: six to eight with the phone away, three to five without lyrics. That's one person per test, so it proves nothing yet. What it does show is that the full process works, and it told us exactly what to fix: we'll use a Windows laptop for the real headband, and test about forty students before the Science Fair.

### 6. 私隱同我哋嘅分別｜Jaslene（2:00）
重點：內地學校例子、反向設計、對比 Neurable、產品限制

Brainwaves are personal, so privacy matters a lot to us. A few years ago, a primary school in mainland China had students wear brainwave headbands in class so teachers could watch their focus live. People were worried about privacy, and it was stopped.

We went the opposite way. The student decides when to test. The student picks the question. The results belong to the student, and teachers can't see individual results. Students also sign up with a nickname, not their real name.

What about the market? Big companies already sell focus headphones. One of them, the Neurable MW75 Neuro LT, costs about 700 US dollars and is designed to help office workers avoid burnout. That tells us people value focus feedback. But most of these products are expensive and made for adults at work. We use a low-cost headband, we design for students revising for exams, and instead of just giving you a score, we help you run your own small experiment.

We also want to be clear about our limits. This is a study tool, not a medical device. It doesn't diagnose anything, and one test only describes you on that day.

### 7. 下一步｜Wong Yu（2:30）
重點：「前、中、後」路線圖、創科展計劃、「習慣循環」

So what's next? We're building toward the full study companion.

Before studying: we've started opening up the question bank. Lyrics, music and your own A and B are already built. Next come a quiet room versus background noise, and a tidy desk versus a messy one.

While studying: a gentle reminder and a 30-second breathing break when focus keeps dropping. And for days without the headband, a timer plus a quick self-rating.

After studying: tracking your focus over weeks, and suggesting a study-and-break rhythm that fits you, not just the same 25 minutes for everyone.

The key idea is a habit loop. Your result gives you one small change to try, like "put your phone in another room." You try it for two weeks. Then you test the same question again and see if the difference is still there. That way, a habit is backed by your own data.

Before the Science Fair, we'll test about forty students with a Windows laptop and the real headband. And honestly, whether this helps in the long run is something we still need to prove. That's our next big step.

### 8. 總結｜Tsz Yin（2:00）
重點：呼應開場問題，扣緊 TALE 主題（年輕人以科技改善社會）

Let's go back to our first question: how much of your study time are you really focused?

Our generation grew up with phones in our hands. We're told to "just focus" all the time, but no one really shows us how. We think technology can help with that, as long as it respects students.

That's what NeuroFocus Lab tries to do. It's low-cost, so more students can use it. The student stays in control of their own data. And it's honest about what it knows and what it doesn't.

In the end, our goal isn't to make students use our app forever. It's the opposite. We want students to learn what works for them, so they need us less and less over time. Thank you for listening. We'd love to hear your questions.

---

## 七、示範影片方案（4 分鐘）

- 負責：Steven（錄影同步收音，或者後期用 iMovie／CapCut 配音）
- 內容：網站錄影＋11/29 pilot 真人片段（可以只拍手部或背面，唔使露樣）

| 片段 | 時間 | 畫面 | 英文配音稿 |
|---|---|---|---|
| A | 0:00–0:20 | 首頁＋頭帶特寫 | This is NeuroFocus Lab. It runs in a normal web browser, so there's nothing to install. |
| B | 0:20–1:00 | 設定頁：揀比較同量度方式 | First, you choose what to compare, like your phone on the desk or put away, and how to measure: a quick color-word test, or a real study session. |
| C | 1:00–2:00 | 顏色文字題（剪輯／加速） | Here's the five-minute test. It checks the headband signal, then a short practice and thirty seconds of sitting still. Round one is ninety seconds. Then the screen tells me to move my phone. Round two is another ninety seconds. After each round, I rate how focused I felt. |
| D | 2:00–2:50 | 溫習畫面＋pilot 片段（加速） | For real study, each part lasts fifteen minutes. The screen only shows the time and a small signal light. If something happens, like checking the phone, I press M to mark it. |
| E | 2:50–3:40 | 結果頁 | Here's my answer. At the top is my question, then one sentence in plain words. Below that, each measure side by side. Blue is the first situation, gold is the second. It also tells me whether the measures agree. |
| F | 3:40–4:00 | 匯出 PDF／CSV＋完結畫面 | All the data can be downloaded, and it belongs to the student. Back to Wong Yu. |

技術要求
- 電腦：真頭帶片段必須用 **Windows** 手提電腦（Mac 配對到但收唔到數據）
- 錄影設定：Chrome 全螢幕、英文介面、隱藏書籤列、1920×1080；用 Win + G（Game Bar）或者 OBS 錄製
- 加速處理：按正常速度錄，剪片時加速並喺畫面標註「2× speed」
- 頭帶失靈：用 EEG 後備或示範模式（結果頁會自動標示），配音講明 "This is simulated data."
- 交片與播放：12/1（二）晚交 MP4；當日播本機檔案，切勿用 YouTube
- 播片失敗後備：Steven 用 30 秒口頭交代示範重點，直接接去第 5 段

---

## 八、真人試行實驗

### 11/29（日）pilot（已完成）
- 問題：手機放喺枱面／聽有歌詞音樂，會唔會令我更難專注？
- 量度：持續量度，每段 15 分鐘＋轉換 5 分鐘＋每段後自評
- 器材：MacBook＋MindWave Mobile 2 → 連接失敗 → EEG 後備（模擬）
- 結果：見「四、Pilot 11/29 結果」

### 下一次試行（Windows，創科展前約 40 人，詳見 [SF_LONG_TERM.md](SF_LONG_TERM.md)）
實驗目的
1. 驗證測試喺真人及真頭帶下運作順暢
2. 收集真數據
3. 觀察各項指標（答題、腦電波、自評）一致程度
4. 檢視訊號穩定性（有幾多段達 ⅔ 以上良好訊號）

事前準備與現場分工
- 器材：Windows 手提電腦、MindWave 頭帶（新 AAA 電池）、Chrome 開本機網站（`start_2a_demo_windows.bat`）
- EEG 後備：正式數據收集時**關閉**
- 參加者：非組員同學（組員知道實驗目的，唔參與）
- 4 人分工：1 人操作電腦｜1 人計時及收放手機｜1 人記錄異常（或者用 M 鍵）｜1 人接待下一位

單人測試流程（顏色文字題，每人約 5 分鐘）
1. 戴頭帶，等系統顯示連續 5 秒「訊號良好」
2. 練習題 20 秒（唔計分）
3. 靜坐 30 秒
4. 情況一：90 秒顏色文字題 → 自評專注度（1–10 分）
5. 轉換 30 秒：組員將手機帶離房，或者放回枱面
6. 情況二：90 秒顏色文字題 → 自評專注度（1–10 分）
7. 睇結果頁並匯出 CSV
（次序由系統隨機決定，每 4 人自動 2:2 平衡）

成功標準（唔以結果好壞為準）
- 每人約 5 分鐘內完成｜大部分段落訊號達標｜成功匯出 3 個 CSV｜冇技術中斷

匯報原則：只作描述性匯報（例如「40 位之中有 X 位……」）；樣本細時切勿用「證明」、「顯著」。

---

## 九、評判 Q&A 備戰（10 分鐘）

| 負責 | 預計問題 | 回答重點 |
|---|---|---|
| Steven | How do you know the headband measures focus? | We don't rely on it alone. We check it against test performance and self-rating, and only compare a student with themselves. |
| Steven | Isn't the focus score a black box? | It was last year. Now we read the raw brainwave data and calculate our own measure as well. |
| Steven | What if the signal is bad? | If fewer than 60 of the 90 seconds, or two thirds of a study session, have a good signal, we don't count the brainwave part. The test and self-rating still show. |
| Steven | Why a color-word test? Why 90 seconds? | It's a well-known way to test attention. 90 seconds gives about 50 questions, enough to average, and still short enough for students. |
| Steven | Why simulated data in the pilot? | The headband didn't connect to a Mac. We kept going so the process could be tested, labelled it as simulated, and count only the self-ratings. |
| Steven | Does it only work on Windows? | Only the small bridge program depends on the computer. Next we move to Web Serial or BrainFlow, so other computers and headbands work. |
| Steven | Why a cheap single-sensor headband? | Low cost for students. We never trust its score alone and always compare it with self-rating and task performance. |
| Wong Yu | Only one person per test? | It's a pilot to test the process. Before the Science Fair we'll test about forty students, each doing both situations in a balanced order. |
| Wong Yu | Is 60 versus 71 your result? | No, it's our prediction. The next EEG test checks it. |
| Wong Yu | Does it help in the long run? | We haven't proven that yet. That's what our next trial and the two-week re-test are for. |
| Tsz Yin | How do you keep students using it? | Each result gives one small, concrete change. Two weeks later, they re-test the same question. A test only takes five minutes. |
| Tsz Yin | Why not just use a Pomodoro timer? | A timer counts minutes. We look at your actual state, and help you find what affects it. |
| Tsz Yin | Can it be used without the headband? | Yes. The camera mode works without it, and our next step adds a timer plus self-rating for daily study. |
| Jaslene | What if students don't know what to ask? | They don't have to. We give them preset comparisons, starting with the phone question. |
| Jaslene | Are those questions really about focus? | Each question changes one thing in the study environment, and we measure it the same way. We don't allow health-related ones like caffeine or sleep. |
| Jaslene | How is this different from Neurable? | It costs about US$700 and is made for office workers. Ours uses a low-cost headband, is built for students, and is based on personal experiments. |
| Jaslene | What about privacy? | Students use a nickname, only the student sees their results, and they can delete their data at any time. |
| Jaslene | Is this a medical device? Can it detect ADHD? | No. It's a study tool. It doesn't diagnose anything, and we never make medical claims. |
