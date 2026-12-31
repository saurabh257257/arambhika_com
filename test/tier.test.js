// Premium (SKU starts with P) and general use (everything else).

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import '../public/tier.js'
import { renderProductPage, orderByTier } from '../lib/product-pages.js'
import { renderCategoryPage } from '../lib/category-pages.js'

const tier = globalThis.ArambhikaTier
const item = (code, sku, extra = {}) => ({ ProductCode: code, SKU: sku, Price: '100', Unit: 'Pcs', Availability: 'Now', Image_Link: ['/zimg/1/a.jpg'], ...extra })
const catalog = (products, more = []) => ({ categories: [{ name: 'Tapes', Handle: 'tapes', products }, ...more] })
const template = '<head><!--SEO_HEAD--></head><main><!--PRODUCT_SSR--></main><!--PRODUCT_DATA-->'
const dataOf = (html) => JSON.parse(html.match(/window\.__PRODUCT__=(.*?);window\.__RELATED__=/s)[1])
const relatedOf = (html) => JSON.parse(html.match(/window\.__RELATED__=(.*?);<\/script>/s)[1])

describe('which grade a product is', () => {
  test('an SKU starting with P is premium, in either case; anything else is general use', () => {
    for (const sku of ['PEpoxy2', 'pnpth18', ' PFT001']) assert.equal(tier.isPremium(sku), true, sku)
    for (const sku of ['GDCT001', 'BMS-DALY2', 'CLI5', '', undefined]) assert.equal(tier.isPremium(sku), false, String(sku))
  })

  test('the two grades of one product sit side by side, premium first, and premium leads', () => {
    const list = [item('a', 'DT001'), item('b', 'GAB1'), item('c', 'PZZ9'), item('d', 'PAB1')]
    const got = orderByTier(list.map((product) => ({ product }))).map((x) => x.product.SKU)
    assert.deepEqual(got, ['PAB1', 'GAB1', 'PZZ9', 'DT001'])
  })

  test('a premium item that cannot be bought now does not lead the row', () => {
    const list = [item('a', 'PX1', { Availability: 'Notify' }), item('b', 'GY1')]
    assert.deepEqual(orderByTier(list.map((product) => ({ product }))).map((x) => x.product.SKU), ['GY1', 'PX1'])
  })

  test('the one row of a category shows both grades side by side', () => {
    const prem = (x) => x.startsWith('p')
    assert.deepEqual(tier.firstRow(['p1', 'p2', 'p3', 'g1', 'g2', 'g3'], 4, prem), ['p1', 'p2', 'g1', 'g2'])
    assert.deepEqual(tier.firstRow(['p1', 'g1', 'g2', 'g3', 'g4'], 4, prem), ['p1', 'g1', 'g2', 'g3'])
    assert.deepEqual(tier.firstRow(['p1', 'p2', 'p3', 'p4', 'g1'], 4, prem), ['p1', 'p2', 'p3', 'g1'])
    assert.deepEqual(tier.firstRow(['g1', 'g2', 'g3'], 2, prem), ['g1', 'g2'])
  })

  test('the switch choice is read from the address and filters by grade', () => {
    assert.equal(tier.readTier('?tier=premium'), 'premium')
    assert.equal(tier.readTier('?tier=rubbish'), 'all')
    assert.equal(tier.matches('general', 'premium'), false)
    assert.equal(tier.matches('all', 'premium'), true)
  })
})

describe('the pages show the grade', () => {
  const cat = catalog([item('Duct Tape', 'GFT1', { Price: '60' }), item('Filament Tape', 'PFT1', { Price: '95' }), item('Mask Tape', 'MT1')])

  test('a category page lists premium first, marks it and offers the switch', () => {
    const html = renderCategoryPage('<!--SEO_HEAD--><!--PAGE_MAIN-->', cat, 'tapes')
    assert.match(html, /id="tierSwitch"/)
    assert.match(html, /class="prod-card is-premium" data-tier="premium"/)
    assert.ok(html.indexOf('>Filament Tape<') < html.indexOf('>Duct Tape<'))
  })

  test('a general-use product points to its premium twin and recommends premium first', () => {
    const html = renderProductPage(template, cat, 'duct-tape')
    const p = dataOf(html)
    assert.equal(p.premium, false)
    assert.equal(p.upgrade.name, 'Filament Tape')
    assert.equal(relatedOf(html)[0].name, 'Filament Tape')
    assert.deepEqual(p.picks, [])
  })

  test('a premium product is marked and offers no upgrade', () => {
    const p = dataOf(renderProductPage(template, cat, 'filament-tape'))
    assert.equal(p.premium, true)
    assert.equal(p.upgrade, null)
  })

  test('a category with no premium item shows premium picks from elsewhere', () => {
    const two = catalog([item('Duct Tape', 'GDT1'), item('Mask Tape', 'MT1')], [{ name: 'Epoxy', products: [item('Epoxy Sheet', 'PEP1')] }])
    const p = dataOf(renderProductPage(template, two, 'duct-tape'))
    assert.deepEqual(p.picks.map((x) => x.name), ['Epoxy Sheet'])
  })
})
