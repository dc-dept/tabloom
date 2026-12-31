import type { About, AboutInput, Asked, DbState, MyOrder, OrderInput, Orders } from './registry.ts'
import type { Database, SslMode } from '../types.ts'

export interface Target { host: string; port: number; database: string; schema: string; ssl: SslMode }
export interface Credentials { username: string; password: string }

export interface DatabaseApi {
  'GET /databases': { gives: Database[] }
  'POST /databases': { sends: { name: string } & Target & Credentials; gives: Database }
  'PATCH /databases/:db': { sends: { name: string } }
  'DELETE /databases/:db': { gives: { leftover: string[] } }
  'GET /questions': { gives: Asked[] }
  'GET /databases/:db/about': { gives: About }
  'PUT /databases/:db/about': { sends: AboutInput }
  'POST /databases/:db/kept': {}
  'PUT /databases/:db/state': { sends: { state: DbState; note: string; objections?: number }; gives: { left: string[] } }
  'PUT /databases/:db/objection': { sends: { note: string } }
  'GET /databases/:db/data': { gives: { tables: string[] } }
  'DELETE /databases/:db/data': { sends: { name: string; tables: string[] }; gives: { leftover: string[] } }
  'PUT /databases/:db/credentials': { sends: Credentials }
  'GET /orders/mine': { gives: MyOrder[] }
  'POST /orders': { sends: OrderInput }
  'DELETE /orders/:id': {}
  'GET /orders': { gives: Orders }
  'POST /orders/:id/approve': { sends: { connection?: Target & Credentials } }
  'POST /orders/:id/refuse': { sends: { reply: string } }
}
