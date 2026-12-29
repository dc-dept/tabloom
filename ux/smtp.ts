import net from 'node:net'

/** 只在測試用的郵件伺服器：收下每一封信，不會真的寄出。 */
export async function fakeMail() {
  const mails: { to: string; data: string }[] = []
  /** 不肯收的地址。 */
  const refused = new Set<string>()
  const server = net.createServer((socket) => {
    let rest = '', to: string[] = [], data: string[] | null = null
    socket.on('error', () => {})
    socket.write('220 test\r\n')
    socket.on('data', (chunk) => {
      const lines = (rest + chunk).split('\r\n')
      rest = lines.pop()!
      for (const line of lines) {
        if (data) {
          if (line !== '.') { data.push(line); continue }
          mails.push({ to: to.join(','), data: data.join('\n') })
          data = null; to = []
          socket.write('250 ok\r\n')
        } else if (/^DATA/i.test(line)) { data = []; socket.write('354 go\r\n') }
        else if (/^RCPT/i.test(line)) {
          const address = /<(.*)>/.exec(line)![1]!
          if (refused.has(address)) { socket.write('550 no\r\n'); continue }
          to.push(address); socket.write('250 ok\r\n')
        } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n')
        else socket.write('250 ok\r\n')
      }
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  /** 信的純文字內容。 */
  const textOf = (data: string) => {
    const part = data.split(/\n--[^\n]+/).find((p) => /content-type: text\/plain/i.test(p)) ?? data
    const [head, ...body] = part.trim().split('\n\n')
    return /base64/i.test(head!) ? Buffer.from(body.join(''), 'base64').toString() : Buffer.from(body.join('\n\n').replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString()
  }
  return { mails, refused, textOf, options: { host: '127.0.0.1', port: (server.address() as net.AddressInfo).port, from: 'tabloom@example.com' }, close: () => new Promise((done) => server.close(done)) }
}
