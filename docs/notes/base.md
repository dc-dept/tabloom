# 連線、速度、部署與測試

改這個功能前先看。寫的是從程式看不出來的事：為什麼這樣做、哪裡容易弄錯。

- 自動檢查怎麼分（`test/split.ts`、`.github/workflows/check.yml`）：伺服器測試三台，每台三份；畫面測試六台，`paths` 兩台各兩份，其他四台各一份。每一份各用一台 PostgreSQL。其他的畫面測試不要兩份擠一台：試過，六輪檢查有三輪因為機器忙、8 秒內等不到畫面而失敗。檔案從資料夾讀出來，新的測試自己會分到其中一份；最久的 `leaks` 與 `paths` 再依測試分成幾份（`ux/part.ts`），所以裡面的每個測試都要能單獨跑。某一台特別久時，照檢查紀錄更新 `TIMES`。PR 只改 `docs/`、`README.md`、`CLAUDE.md` 的 `.md` 時，只跑讀文件的測試，其他的顯示略過，算通過；新增會讀文件的測試，要加進 `split.ts` 的 `DOCS`（`test/split.test.ts` 會提醒）。`changes` 失敗時其他的也會顯示略過，那不算通過。GitHub 同時最多跑 20 台，所有 PR 共用，所以不要再多分；要更快先看哪個測試變慢。
- 自動檢查跑在哪裡：repo 的 Actions 變數 `RUNNER` 寫自家機器的標籤，就改用自家機器；清掉就換回 GitHub 的，都不必改程式。repo 公開時一律用 GitHub 的。**公開時不要把自家機器接上來**：外人的 PR 可以改掉 `check.yml`，這個判斷擋不住。每一份檢查要一台用完即丟的虛擬機（4 核心、16 GB、有 Docker 與 Chrome），因為連接埠是固定的，`deploy/test.sh` 還會重新啟動 Docker、刪除 `/opt/tabloom`，不能和別的東西共用。每月編號（`release.yml`）一個月不到一分鐘，留在 GitHub。
- 版面檢查（`ux/looks.ts`）：用放滿內容的示範資料走過電腦與手機的主要畫面，東西超出畫面、超出方塊、輸入格太窄、主要按鈕要捲動才看得到、列印出選單都會擋下。新增畫面時加進 `VIEWS`；刻意做成左右滑動的地方加進 `slides`；`looks.test.ts` 的 `KNOWN` 是還沒修好的問題，修好就刪掉那一行。CI 另外和 main 比同一組畫面（`compare-looks.ts`），在檢查結果的摘要列出哪些不一樣，前後對照圖在 `looks` 附件，不擋合併。
- 資料對不對（`ux/trust.test.ts`）：在畫面上清掉、貼上、往下填、刪除再復原，兩個人同時改，以及表格、圖表、報告、統計、問問看的合計，都直接查資料庫核對。會動到存檔、復原或計算的修改先看這裡。
- 大量資料的試用環境：`node ux/big.ts` 建立範本（二十張表、24 萬筆虛構資料，約 5 秒），任務是 `ux/try.ts` 裡「大量：」開頭的。
- 正式站（`deploy/`，說明在 [deploy.md](../deploy.md)）：一台 VM，用 `tabloom` 指令管理。備份是整個資料庫伺服器的檔案（`pg_basebackup`），不是匯出 SQL：修改紀錄、救回資料與 `tabloom.managers` 都用 PostgreSQL 內部的表格與欄位編號，匯出再匯入會變。所以搬到外部的 `move` 要另外換編號，新增用到編號的設定時也要改那裡。`deploy/test.sh` 在自動檢查裡實際走過全部流程，還沒在公司的 VM 上安裝過。
- 速度（`load/`）：`load/setup.ts` 經由 API 建立 10 萬筆的設備表與 50 位同事，`npm run load` 模擬大家同時使用並核對改過的內容，`load/one.ts` 看單一操作要多久。標準是 95% 的操作在 1 秒內、沒有錯誤。資料庫唯讀或硬碟滿了時仍然能看，原因寫在 `errors.ts` 的 `explainPgError`。「找所有表格」、縮小的建議、釘選與「要處理的」也在裡面；50 人同時用時，前三項 95% 在 0.11 秒內，「要處理的」看完四張表約 1.2 秒。只能對用完即丟的環境執行。比對文字用 `rows.ts` 的 `hasText`，不要直接用 `ilike`（10 萬筆時慢 7 倍以上）；連結的名稱用 `textMatches` 先找出對方是哪幾筆，不要每一筆各查一次。
- 連線數（`server/budget.ts`）：每位同事各用自己的連線，所以每台資料庫伺服器共用一個上限：它自己允許的六成（隨附的資料庫允許 200 條，也就是 120 條）。滿了的時候，手上已有連線的人先等自己的，才去關別人的。拿連線一律經過 `pool.connect` 或 `pool.query`，不要另外開。
- 連線池（`server/db.ts` 的 `prepare`）：資料庫前面可能有 PgBouncer，每個交易會換一條連線。不能依賴留在連線上的東西（`set`、`with hold` 的 cursor、暫存表格、`pg_advisory_lock`），只用交易內的；真的需要時用 `isPooled` 分開處理。要自己開交易時用 `begin`，才會有時限。
- 資料庫多久整理一次（`deploy/compose.yaml` 的 `autovacuum_vacuum_scale_factor`）：改過的資料還沒整理時，`count(*)` 要讀整張表，十萬筆從 9 ms 變成幾十到幾百 ms。100 人同時使用時，用預設值平均 94% 的操作在 1 秒內，改成 0.01 後是 99%。
- 調整結構一律用 `db.ts` 的 `restructure`：等不到表格兩秒就放棄，否則後面的人會全部一起等。下載的內容由資料庫先存好就提交，網路慢的人不會擋住別人；對方停住 60 秒就中斷。
- 更新或重新啟動 tabloom 時不會有人看到錯誤：Caddy 連不上時最多等 30 秒再送出，tabloom 收到停止的通知後先做完手上的要求。
- 資料庫可能在另一台機器，每問一次都要等網路來回，所以不要在迴圈裡逐筆查詢或寫入；很多筆用 `rows.ts` 的 `getRows`、`writeRows` 與 `insertRows`。
- 連線可能忽然沒有回應又不通知（網路或主機斷線）。`db.ts` 讓每一句最多等 35 秒，放棄後丟掉那條連線；停住的交易由資料庫在兩分鐘後自己還原。
- 試用站放在 Kubernetes（`deploy/chart/`，說明在 [README](../../deploy/chart/README.md)）：Helm chart，在本機的 k3s 測過安裝、公司帳號登入的轉址、測試區重建、更新與壞版本；還沒部署到公司的叢集，等使用者提供公司的範本，部署前先問。公司的值只放內部 repo。`server/config.ts` 新增必要的環境變數時，chart 也要加；選用的由 `extraEnv` 帶入。`deploy/init-db.sh` 在 chart 裡有一份一樣的，要一起改，自動檢查會比對。
- 還原（`deploy/tabloom` 的 `restore`）會清空 `tabloom.sessions`，備份當時的登入不能再用，並在 `tabloom.restored_now` 放還原前的權限（`select tabloom.access_now()` 的結果，沒有就放 null）；別的還原方式也要這樣做，否則收回過的權限會跟著回來。
- `load/backup.sh` 在用完即丟的正式站環境走一次備份與還原，並逐張表比對。
- 還原演練（`deploy/tabloom` 的 `drill`）：每週把最近的備份還原到沒有網路的 PostgreSQL，讀過每一張表，結果寫在 `state/host.json`。`deploy/test.sh` 會實際跑一次。
