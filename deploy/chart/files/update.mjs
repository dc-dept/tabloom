// 讓 Deployment 跟上映像檔標籤的最新內容。
// 這個 Pod 用同一個標籤啟動，而且每次都重新拉取，所以它自己的 imageID 就是最新版本；不必另外登入映像檔庫。
// 把 imageID 寫進 Pod 範本：沒有變化時什麼都不會發生，有新版本時 Kubernetes 會逐步換上。
import { readFileSync } from 'node:fs'

const dir = '/var/run/secrets/kubernetes.io/serviceaccount'
const token = readFileSync(`${dir}/token`, 'utf8')
const namespace = readFileSync(`${dir}/namespace`, 'utf8')
const { POD, DEPLOYMENT, KUBERNETES_SERVICE_HOST, KUBERNETES_SERVICE_PORT } = process.env
const host = KUBERNETES_SERVICE_HOST.includes(':') ? `[${KUBERNETES_SERVICE_HOST}]` : KUBERNETES_SERVICE_HOST

async function api(path, init = {}) {
  const res = await fetch(`https://${host}:${KUBERNETES_SERVICE_PORT}${path}`, {
    ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/strategic-merge-patch+json' },
  })
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`)
  return res.json()
}

let imageID
for (let i = 0; i < 30 && !imageID; i++) {
  if (i) await new Promise((resolve) => setTimeout(resolve, 1000))
  const pod = await api(`/api/v1/namespaces/${namespace}/pods/${POD}`)
  imageID = pod.status.containerStatuses?.[0]?.imageID
}
if (!imageID) throw new Error('讀不到這個 Pod 的 imageID。')

const path = `/apis/apps/v1/namespaces/${namespace}/deployments/${DEPLOYMENT}`
const { spec } = await api(path)
let current = spec.template.metadata.annotations?.['tabloom/image-id']
if (!current) {
  // 剛安裝時還沒有記錄，看執行中的版本，避免多換一次。
  const selector = Object.entries(spec.selector.matchLabels).map(([k, v]) => `${k}=${v}`).join(',')
  const { items } = await api(`/api/v1/namespaces/${namespace}/pods?labelSelector=${encodeURIComponent(selector)}`)
  if (items.length && items.every((pod) => pod.status.containerStatuses?.[0]?.imageID === imageID)) current = imageID
}
if (current === imageID) {
  console.log('已經是最新版本。')
} else {
  await api(path, { method: 'PATCH', body: JSON.stringify({ spec: { template: { metadata: { annotations: { 'tabloom/image-id': imageID } } } } }) })
  console.log(`更新到 ${imageID}`)
}
