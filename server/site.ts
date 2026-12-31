/** 同事打開的首頁，一定以 / 結尾。TABLOOM_URL 有路徑時（https://apps.example.com/tabloom）也在裡面。 */
export function siteOf(url: string): URL {
  const { origin, pathname } = new URL(url)
  return new URL(`${pathname.replace(/\/+$/, '')}/`, origin)
}

/** 這個網站裡的位置；path 是伺服器自己的路由，例如 /api/v1。前面的反向代理會拿掉網站的路徑，所以路由本身不含它。 */
export const within = (url: string, path: string): URL => new URL(path.replace(/^\/+/, ''), siteOf(url))
