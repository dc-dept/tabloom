import { emptyConfig, type Arrangement, type Ask, type FieldKind, type Formula, type Look, type Lookup, type Mark, type Rollup, type RowLimit, type Table, type Tile, type View, type ViewConfig, OPS, type ViewKind } from '../shared/types.ts'
import type { Db } from './db.ts'
import type { Managed } from './limits.ts'

/** 少了條件的提醒會把不相干的資料也算進來，所以不再提醒。 */
const withFilters = (c: ViewConfig, filters: ViewConfig['filters']): ViewConfig =>
  ({ ...c, filters, ...(filters.length < c.filters.length && { remind: undefined }) })

/** 只看 PostgreSQL 的型別分不出來，要另外記下的類型。 */
export type SavedKind = 'formula' | 'lookup' | 'rollup' | 'links' | 'longtext' | 'select' | 'multi' | 'person'

export type SavedField = { kind: Exclude<SavedKind, 'formula' | 'lookup' | 'rollup' | 'links'>; options: string[] } | { kind: 'formula'; options: Formula } | { kind: 'lookup'; options: Lookup } | { kind: 'rollup'; options: Rollup }
  /** via 是存放配對的表格。 */
  /** was 是原本只能挑一筆時那一欄的編號。 */
  | { kind: 'links'; options: { via: string; was?: number } }

/**
 * 某個資料庫在 tabloom 裡的額外設定：欄位的顯示方式與檢視。
 * 存在 tabloom 自己的設定資料庫，不寫進使用者的資料庫。
 */
export class Meta {
  readonly #db: Db
  readonly #database: string
  readonly #user: string
  constructor(db: Db, database: string, user: string) {
    this.#db = db
    this.#database = database
    this.#user = user
  }

  async fields() {
    const { rows } = await this.#db.query<{ table_name: string; field_name: string } & SavedField>(
      'select table_name, field_name, kind, options from tabloom.fields where database_id = $1 order by id', [this.#database])
    const tables = new Map<string, Map<string, SavedField>>()
    for (const r of rows) {
      if (!tables.has(r.table_name)) tables.set(r.table_name, new Map())
      tables.get(r.table_name)!.set(r.field_name, r)
    }
    return tables
  }

  /** 可以挑選的人：這個資料庫的成員。 */
  async people() {
    const { rows } = await this.#db.query<{ email: string }>(
      `select u.email from tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.database_id = $1 and u.active order by u.email`, [this.#database])
    return rows.map((r) => r.email)
  }

  /** 這張表限制了哪些同事。 */
  async limits(table: string) {
    const { rows } = await this.#db.query<Managed & { limit: RowLimit }>(
      `select l.user_id::text as user, u.email, m.username, m.access, l.config as limit
         from tabloom.limits l join tabloom.members m using (database_id, user_id) join tabloom.users u on u.id = l.user_id
        where l.database_id = $1 and l.table_name = $2 and m.access is not null and m.username is not null order by u.email`, [this.#database, table])
    return rows
  }

  async limitsOf(user: string) {
    const { rows } = await this.#db.query<{ name: string; filters: RowLimit['filters'] }>(
      `select table_name as name, config -> 'filters' as filters from tabloom.limits where database_id = $1 and user_id = $2`, [this.#database, user])
    return rows
  }

  /** 目前這個人可以調整的表格與它的編號。 */
  async managed() {
    const { rows } = await this.#db.query<{ name: string; oid: string }>(
      'select table_name as name, table_oid::text as oid from tabloom.managers where database_id = $1 and user_id = $2', [this.#database, this.#user])
    return new Map(rows.map((r) => [r.name, r.oid]))
  }

  async manages(user: string, table: string) {
    return !!(await this.#db.query('select from tabloom.managers where database_id = $1 and user_id = $2 and table_name = $3', [this.#database, user, table])).rowCount
  }

  async addManager(table: string, oid: string | number, user: string) {
    await this.#db.query(`insert into tabloom.managers values ($1, $2, $3, $4)
      on conflict (database_id, table_name) do update set user_id = excluded.user_id, table_oid = excluded.table_oid`, [this.#database, user, table, oid])
  }

  /** 目前這個人在各張表的限制。 */
  async myLimits() {
    const { rows } = await this.#db.query<{ table: string; limit: RowLimit }>(
      'select table_name as table, config as limit from tabloom.limits where database_id = $1 and user_id = $2', [this.#database, this.#user])
    return new Map(rows.map((r) => [r.table, r.limit]))
  }

  async saveLimit(table: string, user: string, limit: RowLimit) {
    await this.#db.query('delete from tabloom.limits where database_id = $1 and user_id = $2 and table_name = $3', [this.#database, user, table])
    if (limit.hidden || limit.filters.length) await this.#db.query('insert into tabloom.limits values ($1, $2, $3, $4)', [this.#database, user, table, limit])
  }

  /** 負責的人已經不是成員時，由管理者負責。 */
  async checks() {
    const { rows } = await this.#db.query<{ table: string } & NonNullable<Table['check']>>(
      `select c.table_name as table, c.every, w.email as who, c.at, b.email as by, w.id = $2 as mine
         from tabloom.checks c join tabloom.databases d on d.id = c.database_id
         join tabloom.users w on w.id = coalesce((select m.user_id from tabloom.members m join tabloom.users u on u.id = m.user_id where m.database_id = d.id and m.user_id = c.user_id and u.active), d.owner_id)
         left join tabloom.users b on b.id = c.by_id
        where c.database_id = $1`, [this.#database, this.#user])
    return rows
  }

  async asks() {
    const { rows } = await this.#db.query<{ table: string } & Ask>(
      `select a.id::text, a.table_name as table, a.field_name as field, a.message, u.email as by
         from tabloom.asks a left join tabloom.users u on u.id = a.user_id where a.database_id = $1`, [this.#database])
    return rows
  }

  /** 能修改這張表的成員。 */
  async checkers(table: string) {
    const { rows } = await this.#db.query<{ id: string; email: string }>(
      `select u.id::text, u.email from tabloom.members m join tabloom.users u on u.id = m.user_id
        where m.database_id = $1 and u.active and m.access is distinct from 'view'
          and not exists (select from tabloom.limits l where l.database_id = m.database_id and l.user_id = m.user_id and l.table_name = $2)
        order by u.email`, [this.#database, table])
    return rows
  }

  /** 自己負責的，設定的當下就算確認過；換人負責時保留上次的確認。 */
  async saveCheck(table: string, every: number, who: string) {
    await this.#db.query(
      `insert into tabloom.checks (database_id, table_name, every, user_id, at, by_id)
       values ($1, $2, $3, $4, case when $4::bigint = $5::bigint then now() end, case when $4::bigint = $5::bigint then $5::bigint end)
       on conflict (database_id, table_name) do update set every = excluded.every, user_id = excluded.user_id`, [this.#database, table, every, who, this.#user])
  }

  async confirm(table: string) {
    return !!(await this.#db.query('update tabloom.checks set at = now(), by_id = $3 where database_id = $1 and table_name = $2', [this.#database, table, this.#user])).rowCount
  }

  async removeCheck(table: string) {
    await this.#db.query('delete from tabloom.checks where database_id = $1 and table_name = $2', [this.#database, table])
  }

  async views(table?: string) {
    const { rows } = await this.#db.query<Omit<View, 'kind'> & { kind: ViewKind | 'base'; table_name: string }>(
      `select id::text, table_name, kind, name, config, (select t.hour from tabloom.teams t where t.view_id = v.id) as teams from tabloom.views v
        where database_id = $1 and ($2::text is null or table_name = $2) order by v.id`, [this.#database, table ?? null])
    return rows
  }

  async saveField(table: string, field: string, kind: FieldKind, options: string[] = []) {
    await this.#db.query('delete from tabloom.fields where database_id = $1 and table_name = $2 and field_name = $3', [this.#database, table, field])
    if (kind === 'longtext' || kind === 'select' || kind === 'multi' || kind === 'person') {
      await this.#db.query('insert into tabloom.fields (database_id, table_name, field_name, kind, options) values ($1, $2, $3, $4, $5)',
        [this.#database, table, field, kind, JSON.stringify(options)])
    }
  }

  async renameField(table: string, from: string, to: string) {
    await this.saveField(table, to, 'text')
    await this.#db.query('update tabloom.fields set field_name = $4 where database_id = $1 and table_name = $2 and field_name = $3', [this.#database, table, from, to])
    await this.rewriteViews(table, from, to)
  }

  async saveComputed(table: string, field: string, saved: Exclude<SavedField, { options: string[] }>) {
    await this.#db.query(`insert into tabloom.fields (database_id, table_name, field_name, kind, options) values ($1, $2, $3, $4, $5)
                          on conflict (database_id, table_name, field_name) do update set kind = excluded.kind, options = excluded.options`,
      [this.#database, table, field, saved.kind, JSON.stringify(saved.options)])
  }

  async forgetTable(table: string) {
    for (const t of ['fields', 'views', 'limits', 'managers', 'checks', 'asks']) {
      await this.#db.query(`delete from tabloom.${t} where database_id = $1 and table_name = $2`, [this.#database, table])
    }
    await this.#eachTile((t) => (t.table === table ? null : t))
  }

  async renameTable(from: string, to: string) {
    await this.forgetTable(to)
    for (const t of ['fields', 'views', 'limits', 'managers', 'checks', 'asks']) {
      await this.#db.query(`update tabloom.${t} set table_name = $3 where database_id = $1 and table_name = $2`, [this.#database, from, to])
    }
    await this.#eachTile((t) => (t.table === from ? { ...t, table: to } : t))
  }

  /** 欄位改名（to 有值）或刪除（to 為 null）後，同步更新檢視裡的引用。 */
  async rewriteViews(table: string, from: string, to: string | null) {
    await this.#db.query(to === null ? 'delete from tabloom.asks where database_id = $1 and table_name = $2 and field_name = $3 and $4::text is null'
      : 'update tabloom.asks set field_name = $4 where database_id = $1 and table_name = $2 and field_name = $3', [this.#database, table, from, to])
    const swap = <T extends { field: string }>(items: T[]) =>
      items.flatMap((i) => (i.field !== from ? [i] : to === null ? [] : [{ ...i, field: to }]))
    const names = (items: string[]) => items.flatMap((f) => (f !== from ? [f] : to === null ? [] : [to]))
    const keys = <T>(items?: Record<string, T>) => items && Object.fromEntries(
      Object.entries(items).flatMap(([f, v]) => (f !== from ? [[f, v]] : to === null ? [] : [[to, v]])))
    await this.#eachView(table, (c) => ({
      ...withFilters(c, swap(c.filters)), sorts: swap(c.sorts),
      hidden: names(c.hidden),
      by: c.by === from ? to ?? undefined : c.by,
      // 外層的欄位刪掉了，就由內層接手。
      group: c.group !== from ? c.group : to ?? (c.subgroup !== from ? c.subgroup : undefined),
      subgroup: c.subgroup === from ? to ?? undefined : c.group === from && to === null ? undefined : c.subgroup,
      order: c.order && names(c.order),
      widths: keys(c.widths),
      totals: keys(c.totals),
      looks: keys(c.looks),
      marks: c.marks && swap(c.marks),
      timeline: c.timeline && Object.fromEntries(Object.entries(c.timeline).flatMap(([k, f]) => (f !== from ? [[k, f]] : to === null ? [] : [[k, to]]))),
      chart: c.chart && {
        ...c.chart, split: c.chart.split === from ? to ?? undefined : c.chart.split,
        total: c.chart.total?.field !== from ? c.chart.total : to === null ? undefined : { ...c.chart.total, field: to },
      },
      form: c.form && { ...c.form, fields: names(c.form.fields), required: names(c.form.required) },
    }))
    await this.#eachTile((t) => {
      if (t.table !== table) return t
      if (t.fields?.includes(from)) { const fields = names(t.fields); return { ...t, fields: fields.length ? fields : undefined } }
      if (t.total?.field !== from && t.during?.field !== from) return t
      return to === null ? null : { ...t, ...(t.total?.field === from && { total: { ...t.total, field: to } }), ...(t.during?.field === from && { during: { ...t.during, field: to } }) }
    })
    // 算式用到的欄位要先改掉算式才能刪除，所以這裡只會是改名。
    for (const [field, saved] of to === null ? [] : (await this.fields()).get(table) ?? []) {
      if (saved.kind === 'lookup' && saved.options.link === from) await this.saveComputed(table, field, { kind: 'lookup', options: { ...saved.options, link: to! } })
      if (saved.kind !== 'formula') continue
      const { first, steps } = saved.options
      await this.saveComputed(table, field, { kind: 'formula', options: { first: first === from ? to! : first, steps: steps.map((s) => (s.field === from ? { ...s, field: to! } : s)) } })
    }
    // 用到這個欄位的限制要先移除才能刪除欄位，所以這裡只會是改名。
    for (const { user, limit } of to === null ? [] : await this.limits(table)) await this.saveLimit(table, user, { ...limit, filters: swap(limit.filters) })
  }

  /** 拆成另一張表之後，表單改問連結的那一欄，搬走的欄位不再問。 */
  async splitForms(table: string, by: string, link: string, moved: string[]) {
    const names = (fields: string[]) => [...new Set(fields.map((f) => (f === by ? link : f)))].filter((f) => f === link || !moved.includes(f))
    await this.#eachView(table, (c) => (c.form ? { ...c, form: { ...c.form, fields: names(c.form.fields), required: names(c.form.required) } } : c))
  }

  /** 換了類型之後，舊的篩選條件、顯示方式與上色多半不再適用，直接移除。 */
  async dropFilters(table: string, field: string) {
    await this.#eachView(table, (c) => ({
      ...withFilters(c, c.filters.filter((f) => f.field !== field)),
      looks: c.looks && Object.fromEntries(Object.entries(c.looks).filter(([f]) => f !== field)),
      marks: c.marks?.filter((m) => m.field !== field),
      chart: c.chart?.total?.field === field ? { ...c.chart, total: undefined } : c.chart,
    }))
  }

  /** 文字改成連結之後，名稱的比對仍然適用，只移除連結沒有的條件。 */
  async keepLinkFilters(table: string, field: string) {
    await this.#eachView(table, (c) => withFilters(c, c.filters.filter((f) => f.field !== field || OPS.link.includes(f.op))))
  }

  /** 「報告」放得下每張表的圖與數字，所以要找過全部的檢視；null 是拿掉。 */
  async #eachTile(change: (tile: Tile) => Tile | null) {
    for (const { id, config } of await this.views()) {
      if (!config.tiles) continue
      const tiles = config.tiles.flatMap((t) => change(t) ?? [])
      if (JSON.stringify(tiles) !== JSON.stringify(config.tiles)) await this.updateView(id, { config: { ...config, tiles } })
    }
  }

  async #eachView(table: string, change: (config: ViewConfig) => ViewConfig) {
    for (const view of await this.views(table)) await this.updateView(view.id, { config: change(view.config) })
  }

  async createView(table: string, kind: ViewKind, name: string, config: ViewConfig): Promise<View> {
    const { rows } = await this.#db.query<View>(
      'insert into tabloom.views (database_id, table_name, kind, name, config) values ($1, $2, $3, $4, $5) returning id::text, kind, name, config',
      [this.#database, table, kind, name, config])
    return rows[0]!
  }

  /** 選項改名後，顏色與上色的條件跟著改。 */
  async renameOptions(table: string, field: string, names: Map<string, string>) {
    const to = (o: string) => names.get(o) ?? o
    await this.#eachView(table, (c) => {
      const colors = c.looks?.[field]?.colors
      return {
        ...c,
        looks: colors ? { ...c.looks, [field]: { ...c.looks![field], colors: Object.fromEntries(Object.entries(colors).map(([o, i]) => [to(o), i])) } } : c.looks,
        marks: c.marks?.map((m) => (m.field === field && m.value !== undefined ? { ...m, value: m.op === 'oneOf' ? m.value.split('、').map(to).join('、') : to(m.value) } : m)),
      }
    })
  }

  /** 欄位的顯示方式；沒有特別設定就不留。 */
  async saveLook(table: string, field: string, look: Look) {
    const looks = (await this.#base(table))?.looks
    const { [field]: _, ...rest } = looks ?? {}
    await this.#saveBase(table, { looks: Object.keys(look).length ? { ...rest, [field]: look } : rest })
  }

  /** 看不到的欄位的條件照舊，因為設定的人不知道它們存在。 */
  async saveMarks(table: string, marks: Mark[], seen: (field: string) => boolean) {
    await this.#saveBase(table, { marks: [...marks, ...((await this.#base(table))?.marks ?? []).filter((m) => !seen(m.field))] })
  }

  async #base(table: string) {
    return (await this.views(table)).find((v) => v.kind === 'base')?.config
  }

  async saveLayout(table: string, layout: Arrangement) {
    await this.#saveBase(table, layout)
  }

  /** 只換掉給的部分，欄寬、顯示方式與上色才不會互相蓋掉。 */
  async #saveBase(table: string, part: Partial<ViewConfig>) {
    await this.#db.query(
      `insert into tabloom.views (database_id, table_name, kind, name, config) values ($1, $2, 'base', '', $3)
       on conflict (database_id, table_name) where kind = 'base' do update set config = views.config || $4`,
      [this.#database, table, { ...emptyConfig(), ...part }, part])
  }

  async updateView(id: string, { name, config }: { name?: string; config?: ViewConfig }): Promise<View | undefined> {
    const { rows } = await this.#db.query<View>(
      `update tabloom.views set name = coalesce($3, name), config = coalesce($4, config)
        where id = $1 and database_id = $2 returning id::text, kind, name, config`, [id, this.#database, name ?? null, config ?? null])
    return rows[0]
  }

  async view(id: string) {
    const { rows } = await this.#db.query<{ table_name: string; config: ViewConfig }>(
      'select table_name, config from tabloom.views where id = $1 and database_id = $2', [id, this.#database])
    return rows[0]
  }

  async deleteView(id: string) {
    await this.#db.query('delete from tabloom.views where id = $1 and database_id = $2', [id, this.#database])
  }
}
