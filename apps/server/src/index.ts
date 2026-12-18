import { service } from './service'
import { database } from '../../../packages/database'
const db = database(process.env.DATABASE_URL!)
const game = service(db, undefined, {
  capacity: Number(process.env.MAX_PLAYERS ?? 4),
  token: process.env.ADMIN_TOKEN
})
await db.ping()
await game.app.listen({ host: '0.0.0.0', port: 4000 })
async function stop() {
  await game.close()
  await db.close()
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
