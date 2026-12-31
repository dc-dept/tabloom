// 登入、登出、邀請，以及每個人與公司的顯示方式。
import type { FastifyReply } from 'fastify'
import { within } from '../site.ts'
import { CALLBACK, explain, FLOW_SECONDS, SignInError } from './oidc.ts'
import { CHAPTERS, type Chapter, type TourAt } from '../../shared/learn/tour.ts'
import { readBrand, saveBrand, saveDisplay, saveToured } from './brand.ts'
import { BRAND_NAME, LOGO_LENGTH, LOGO_PATTERN, SIZES, THEMES, type Brand, type Display } from '../../shared/account/theme.ts'
import { object, name, secretText } from '../formats.ts'
import type { Context } from '../editing.ts'

const FLOW_COOKIE = 'tabloom_oidc'
// 有這個 cookie 表示是用公司帳號登入，登出時交給登入服務。
const COMPANY_COOKIE = 'tabloom_company'
const LOGOUT = '/api/logout'

export const signInRoutes = ({
  url, ordering, voice, pool, COOKIE, secure, oidc, auth, app, open, platform, sprouts, adminOnly, sessionToken, readCookie, site, remember,
}: Context) => {
  // 設定多個 cookie 時，Fastify 會各自送出。放在子路徑時只送給這個路徑，同一個網域的其他服務收不到。
  const setCookie = (reply: FastifyReply, value: string, maxAge: number, name = COOKIE, path = '/') =>
    reply.header('set-cookie', `${name}=${value}; Path=${within(url, path).pathname}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`)
  const signIn = (reply: FastifyReply, session: { token: string; maxAge: number }) => {
    // 改用密碼登入後，登出時不必再經過登入服務。
    if (oidc) setCookie(reply, '', 0, COMPANY_COOKIE, LOGOUT)
    setCookie(reply, session.token, session.maxAge)
    return auth.user(session.token)
  }

  app.get('/api/me', { config: open }, async (req) => ({ me: req.me, companySignIn: oidc !== null || platform !== null, ordering, voice: voice !== null, brand: await readBrand(pool) }))

  app.put<{ Body: Display }>('/api/me/display', { schema: { body: object({ mode: { type: 'string', enum: ['auto', 'light', 'dark'] }, size: { type: 'integer', enum: SIZES }, density: { type: 'string', enum: ['compact', 'normal', 'roomy'] }, theme: { enum: [null, ...Object.keys(THEMES)] }, festive: { type: 'boolean' } }, ['mode', 'size', 'density', 'theme']) } },
    async (req) => { await saveDisplay(pool, req.me!.id, req.body); return {} })
  app.put<{ Body: { chapter: Chapter | null; at?: TourAt | null } }>('/api/me/toured', { schema: { body: object({ chapter: { anyOf: [{ type: 'string', enum: Object.keys(CHAPTERS) }, { type: 'null' }] },
    at: { anyOf: [object({ chapter: { type: 'string', enum: Object.keys(CHAPTERS) }, n: { type: 'integer', minimum: 0, maximum: 50 } }, ['chapter', 'n']), { type: 'null' }] } }, ['chapter']) } },
    async (req) => { await saveToured(pool, req.me!.id, req.body.chapter, req.body.at ?? null); if (req.body.chapter) sprouts.toured(req.me!.id, req.body.chapter); return {} })

  app.put<{ Body: Brand }>('/api/brand', { preHandler: adminOnly, schema: { body: object({ name: { type: 'string', maxLength: BRAND_NAME }, color: { anyOf: [{ type: 'string', pattern: '^#[0-9a-f]{6}$' }, { type: 'null' }] }, logo: { anyOf: [{ type: 'string', maxLength: LOGO_LENGTH, pattern: LOGO_PATTERN }, { type: 'null' }] } }, ['name', 'color', 'logo']) } },
    async (req) => { await saveBrand(pool, req.body); return {} })

  app.post<{ Body: { email: string; password: string } }>('/api/login',
    { config: open, schema: { body: object({ email: name, password: secretText }, ['email', 'password']) } },
    async (req, reply) => ({ me: await signIn(reply, await auth.login(req.body.email, req.body.password, req.ip)) }))

  app.post(LOGOUT, async (req, reply) => {
    await auth.logout(sessionToken(req)!)
    if (platform) return { next: null }
    setCookie(reply, '', 0)
    return { next: oidc && readCookie(req, COMPANY_COOKIE) ? within(url, `${LOGOUT}/company`).pathname : null }
  })

  if (oidc) {
    const flowCookie = (reply: FastifyReply, value: string, maxAge: number) => setCookie(reply, value, maxAge, FLOW_COOKIE, CALLBACK)
    // 只接受 # 後面的位置，所以不會被帶到別的網站。
    const home = (hash: string) => { const to = new URL(site); to.hash = hash; return to.href }
    const failed = (reply: FastifyReply, e: unknown) => {
      const problem = e instanceof SignInError ? e.problem : 'failed'
      // 使用者只看到簡短說明，原因留給維護的人。
      if (problem === 'unavailable' || problem === 'failed') console.error(`公司帳號登入失敗：${explain(e instanceof SignInError ? e.cause : e)}`)
      return reply.redirect(home(`sign-in/${problem}`))
    }

    app.get<{ Querystring: { to?: string } }>('/api/auth/oidc/login',
      { config: open, schema: { querystring: object({ to: { type: 'string', maxLength: 1500 } }) } },
      async (req, reply) => {
        try {
          const { url: next, cookie } = await oidc.begin(req.query.to ?? '')
          flowCookie(reply, cookie, FLOW_SECONDS)
          return reply.redirect(next)
        } catch (e) {
          return failed(reply, e)
        }
      })

    app.get(`${LOGOUT}/company`, { config: open }, async (req, reply) => {
      const idToken = readCookie(req, COMPANY_COOKIE)
      setCookie(reply, '', 0, COMPANY_COOKIE, LOGOUT)
      try {
        return reply.redirect(await oidc.end(idToken === 'large' ? undefined : idToken) ?? home(''))
      } catch (e) {
        return failed(reply, e)
      }
    })

    app.get<{ Querystring: { code?: string; error?: string } }>(CALLBACK, { config: open }, async (req, reply) => {
      // 從登入服務登出後也會回到這裡。
      if (!req.query.code && !req.query.error) return reply.redirect(home(''))
      flowCookie(reply, '', 0)
      try {
        const { identity, to, idToken } = await oidc.finish(new URL(req.url, url).search, readCookie(req, FLOW_COOKIE))
        // 瀏覽器不接受超過 4 KB 的 cookie；太大時只記住是公司帳號。被拒絕登入的人也要能換帳號。
        setCookie(reply, idToken.length < 3500 ? idToken : 'large', 86_400, COMPANY_COOKIE, LOGOUT)
        const session = await auth.loginWith(identity)
        await remember(session.token, identity)
        setCookie(reply, session.token, session.maxAge)
        return reply.redirect(home(to))
      } catch (e) {
        return failed(reply, e)
      }
    })
  }

  // 邀請碼放在內容而不是網址裡，才不會留在伺服器紀錄。
  app.post<{ Body: { token: string } }>('/api/invite/check', { config: open, schema: { body: object({ token: name }, ['token']) } },
    async (req) => ({ email: await auth.inviteEmail(req.body.token) }))

  app.post<{ Body: { token: string; password: string } }>('/api/invite/accept',
    { config: open, schema: { body: object({ token: name, password: secretText }, ['token', 'password']) } },
    async (req, reply) => ({ me: await signIn(reply, await auth.acceptInvite(req.body.token, req.body.password)) }))
}
