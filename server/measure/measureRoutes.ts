// 數字的算法：看、算、改、個人的說法，以及用同一組題目重測。
import type { Recipe, Scope } from '../../shared/measure/recipe.ts'
import type { Clock } from '../../shared/types.ts'
import { UserError } from '../errors.ts'
import { checkClock, clock, every, id, list, match, name, object, str, type DbRequest } from '../formats.ts'
import type { Context } from '../editing.ts'
import { heard } from './heard.ts'
import type { At } from './store.ts'
import { canSee, checkRecipe, recipeText, UNKNOWN, work } from './work.ts'

const condition = object({ field: name, op: name, value: str, of: name }, ['field', 'op'])
const piece = object({ table: name, total: { type: 'string', enum: ['count', 'sum', 'avg', 'min', 'max', 'distinct'] }, field: name, with: object({ op: { type: 'string', enum: ['times', 'since'] }, field: name }, ['op', 'field']), of: { type: 'object', additionalProperties: name, maxProperties: 3 }, match, filters: list(condition, 20), date: name }, ['table', 'total', 'match', 'filters'])
export const recipe = object({ first: piece, then: object({ op: { type: 'string', enum: ['minus', 'over'] }, piece }, ['op', 'piece']), percent: { type: 'boolean', const: true } }, ['first'])
const day = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }
export const scope = object({ from: day, until: day, filters: list(condition, 20), by: { anyOf: [object({ every }, ['every']), object({ field: name }, ['field'])] } })
const note = { type: 'string', maxLength: 1000 }, said = { type: 'string', maxLength: 300 }, word = { type: 'string', minLength: 1, maxLength: 60 }
export const content = { recipe, unit: { type: 'string', maxLength: 10 }, note, also: list(word, 20) }
const expected = { type: 'string', pattern: '^-?\\d{1,20}(\\.\\d{1,10})?$' }
const one = { params: object({ db: name, id }, ['db', 'id']) }, check = { params: object({ db: name, id, check: id }, ['db', 'id', 'check']) }

/** 畫面上選的是他自己的今天；改算法時用來算週末。 */
const TODAY = (timeZone: string): Clock => ({ today: new Intl.DateTimeFormat('sv', { timeZone }).format(), timeZone })

export const measureRoutes = ({ app, measures, databases, load }: Context) => {
  const at = async (req: DbRequest): Promise<At> => {
    const { target, cat, access } = await load(req), database = (req.params as { db: string }).db, user = req.me!.id
    return { database, user, db: target, cat, access, manager: await databases.isOwner(database, user) }
  }
  const zoneOf = (req: { headers: Record<string, unknown> }) => {
    const zone = req.headers['x-time-zone']
    if (typeof zone !== 'string') return 'Asia/Taipei'
    try { new Intl.DateTimeFormat('en', { timeZone: zone }); return zone } catch { return 'Asia/Taipei' }
  }
  app.get('/api/databases/:db/measures', async (req) => measures.list(await at(req)))
  app.post('/api/databases/:db/measures', { schema: { body: object({ name: word, ...content }, ['name', 'recipe', 'unit', 'note', 'also']) } },
    async (req) => { const { name, ...input } = req.body; return { id: await measures.add(await at(req), name, input) } })
  /** 還沒存的算法先算給他看。 */
  app.post('/api/databases/:db/measures/preview', { schema: { body: object({ recipe, scope, clock }, ['recipe', 'scope', 'clock']) } }, async (req) => {
    checkClock(req.body.clock)
    const { db, cat } = await at(req), { recipe: r, scope: s, clock: c } = req.body as { recipe: Recipe; scope: Scope; clock: Clock }
    if (!canSee(cat, r)) throw new UserError(UNKNOWN, 404)
    checkRecipe(cat, r)
    return { result: await work(db, cat, r, s, c), text: recipeText(cat, r) }
  })
  /** 一句話裡提到的算法。沒提到就是 null。 */
  app.post('/api/databases/:db/measures/ask', { schema: { body: object({ text: { type: 'string', minLength: 1, maxLength: 500 }, clock }, ['text', 'clock']) } }, async (req) => {
    checkClock(req.body.clock)
    const who = await at(req), found = await heard(who.db, who.cat, await measures.list(who), req.body.text, req.body.clock)
    return { heard: found && { ...found, result: await measures.work(who, found.id, found.scope, req.body.clock) } }
  })
  app.put('/api/databases/:db/measures/words', { schema: { body: object({ word, measure: id, filters: list(condition, 20), was: word }, ['word', 'measure', 'filters']) } },
    async (req) => { await measures.say(await at(req), req.body, TODAY(zoneOf(req))); return {} })
  app.post('/api/databases/:db/measures/words/forget', { schema: { body: object({ word }, ['word']) } }, async (req) => { await measures.forget(await at(req), req.body.word); return {} })

  app.get('/api/databases/:db/measures/:id', { schema: one }, async (req) => measures.detail(await at(req), req.params.id, TODAY(zoneOf(req))))
  app.post('/api/databases/:db/measures/:id/work', { schema: { ...one, body: object({ scope, clock }, ['scope', 'clock']) } },
    async (req) => { checkClock(req.body.clock); return measures.work(await at(req), req.params.id, req.body.scope, req.body.clock) })
  app.put('/api/databases/:db/measures/:id', { schema: { ...one, body: object({ base: { type: 'integer', minimum: 1 }, why: said, ...content }, ['base', 'why', 'recipe', 'unit', 'note', 'also']) } },
    async (req) => { const { base, why, ...input } = req.body; return measures.change(await at(req), req.params.id, base, input, { why, zone: zoneOf(req) }) })
  app.patch('/api/databases/:db/measures/:id', { schema: { ...one, body: object({ name: word, owner: { type: 'string', maxLength: 320 } }) } }, async (req) => { await measures.manage(await at(req), req.params.id, req.body); return {} })
  app.delete('/api/databases/:db/measures/:id', { schema: one }, async (req) => { await measures.remove(await at(req), req.params.id); return {} })
  app.post('/api/databases/:db/measures/:id/restore', { schema: one }, async (req) => { await measures.remove(await at(req), req.params.id, true); return {} })
  app.post('/api/databases/:db/measures/:id/compare', { schema: { ...one, body: object({ scope, clock, recipe }, ['scope', 'clock']) } },
    async (req) => { checkClock(req.body.clock); return measures.compare(await at(req), req.params.id, req.body.scope, req.body.clock, req.body.recipe) })
  app.post('/api/databases/:db/measures/:id/decide', { schema: { ...one, body: object({ change: id, ok: { type: 'boolean' }, said }, ['change', 'ok', 'said']) } },
    async (req) => { await measures.decide(await at(req), req.params.id, req.body.change, req.body.ok, req.body.said); return {} })
  app.post('/api/databases/:db/measures/:id/checks', { schema: { ...one, body: object({ scope, expected: { anyOf: [{ type: 'null' }, expected] }, note: said }, ['scope', 'expected', 'note']) } },
    async (req) => { await measures.doubt(await at(req), req.params.id, req.body.scope, req.body.expected, req.body.note, TODAY(zoneOf(req))); return {} })
  app.put('/api/databases/:db/measures/:id/checks/:check', { schema: { ...check, body: object({ expected }, ['expected']) } },
    async (req) => { await measures.keep(await at(req), req.params.id, req.params.check, req.body.expected, TODAY(zoneOf(req))); return {} })
  app.delete('/api/databases/:db/measures/:id/checks/:check', { schema: check }, async (req) => { await measures.drop(await at(req), req.params.id, req.params.check); return {} })
}
