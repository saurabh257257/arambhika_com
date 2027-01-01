// The administrator's view of all users: who may see it, and what it shows.

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startApp, startFakeMsg91, login } from '../test-helpers/server.js'

const ADMIN = '8886772827'

describe('all users (administrator only)', () => {
  let app, msg91
  before(async () => { msg91 = await startFakeMsg91(); app = await startApp({ msg91 }) })
  after(async () => { await app.stop(); await msg91.close() })

  test('a visitor and an ordinary customer are refused', async () => {
    const anon = app.newClient()
    assert.equal((await anon.get('/api/admin/users')).status, 401)
    const other = await login(app, msg91, '9876500011')
    assert.equal((await other.get('/api/admin/users')).status, 403)
    assert.equal((await other.get(`/api/admin/users/${ADMIN}`)).status, 403)
    assert.equal((await other.get('/api/admin/me')).json.admin, false)
  })

  test('the administrator sees everyone who has logged in, and each one\'s dashboard', async () => {
    const buyer = await login(app, msg91, '9876500012')
    await buyer.post('/api/test-cart', { cart: { x: { name: 'Nickel strip', qty: 5, unit: 'KG' } } })
    await buyer.post('/api/wishlist', { name: 'Copper busbar' })
    const admin = await login(app, msg91, ADMIN)
    assert.equal((await admin.get('/api/admin/me')).json.admin, true)
    const list = (await admin.get('/api/admin/users')).json.users
    const row = list.find((u) => u.mobile === '9876500012')
    assert.deepEqual([row.cart, row.saved, row.logins, row.complete], [1, 1, 1, false])
    assert.ok(row.lastSeen)
    const one = (await admin.get('/api/admin/users/9876500012')).json
    assert.deepEqual(one.cart, [{ name: 'Nickel strip', qty: 5, unit: 'KG' }])
    assert.deepEqual(one.saved, ['Copper busbar'])
    assert.equal((await admin.get('/api/admin/users/9999999999')).status, 404)
  })
})

describe('all users without OTP', () => {
  let app
  before(async () => { app = await startApp() })
  after(async () => { await app.stop() })

  test('the no-OTP test login never opens other people\'s details', async () => {
    const c = app.newClient()
    assert.equal((await c.post('/api/test-auth/verify-otp', { mobile: ADMIN })).status, 200)
    assert.equal((await c.get('/api/admin/users')).status, 403)
  })
})
