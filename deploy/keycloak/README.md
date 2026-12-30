# 公司帳號的登入頁

`tabloom/` 是 Keycloak 26 的登入頁主題，讓按下「用公司帳號登入」之後的畫面和 tabloom 一樣。它只換樣式與用字，頁面的程式沿用 Keycloak 內建的 `keycloak.v2`。

由 Keycloak 的管理員套用。只套在 tabloom 的 client，其他系統的登入頁不會變：

1. 把 `tabloom/` 整個資料夾放到 Keycloak 的 `themes/` 裡（容器版是 `/opt/keycloak/themes/`），重新啟動。
2. 管理介面 → Clients → tabloom → Settings → Login settings → **Login theme** 選 `tabloom`，存檔。**不要**改 Realm settings 裡的 Themes，那會影響所有系統。

要改回原本的樣子，把 Login theme 清空就好。

- Keycloak 升級後，用無痕視窗打開登入頁看一次。
- 顏色照 [docs/design.md](../../docs/design.md)，樣式都在 `tabloom/login/resources/css/tabloom.css`。
- 忘記密碼、記住我要不要出現，由 Keycloak 的設定決定。
- 字體 Archivo 以 SIL OFL 1.1 授權，全文在 `tabloom/login/resources/fonts/OFL.txt`。
