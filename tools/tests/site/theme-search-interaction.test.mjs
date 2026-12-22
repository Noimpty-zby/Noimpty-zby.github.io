import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { test } from 'node:test'

const js = readFileSync('themes/noimpty/source/js/noimpty-theme.js', 'utf8')
const code = js.slice(js.indexOf('  const dialog = '), js.indexOf('  /* ---------------- 打击圈'))

async function boot() {
  let focused, chosen
  const control = () => ({
    isConnected: true,
    focus() { focused = this },
    addEventListener(type, listener) { this[type] = listener },
    closest() { return this === input ? this : null }
  })
  const document = control(), dialog = control(), input = control(), close = control(), trigger = control()
  document.activeElement = trigger
  dialog.hidden = true
  input.value = ''
  const results = {}, status = {}, nodes = {
    '#local-search': dialog, '#local-search-input input': input, '.search-dialog__close': close,
    '#local-search-results': results, '#loading-database': status
  }
  const links = [0, 1, 2].map(k => ({
    ...control(), click() { chosen = k }, scrollIntoView() {},
    classList: { toggle(name, active) { links[k].selected = active } }
  }))
  const NOIMPTY_SEARCH = {
    loadCorpus: async () => ['Go 第四章', 'Go a', 'go go a'].map(title => ({ url: '/go/', title, text: 'a <x> & C++' }))
  }
  const context = {
    document, root: { classList: { contains: () => false, add() {}, remove() {} } },
    window: { NOIMPTY_SEARCH, pjax: { refresh(node) { node.refreshed = node.innerHTML } } }, NOIMPTY_SEARCH,
    $: s => nodes[s], $$: () => results.innerHTML ? links : [], closeMenus() {}
  }
  vm.runInNewContext(code + '\nopenSearch();this.highlighter=highlighter', context)
  await new Promise(resolve => setImmediate(resolve))
  const key = (el, key, extra = {}) => el.keydown({ target: el, key, preventDefault() {}, ...extra })
  const query = value => { input.value = value; input.input() }
  return { dialog, input, trigger, close, document, links, key, query, results, highlighter: context.highlighter, focus: () => focused, chosen: () => chosen }
}

test('matching terms cannot rewrite earlier highlight tags or HTML entities', async () => {
  const { query, results, highlighter } = await boot()
  query('go a')
  assert.equal(results.refreshed, results.innerHTML, 'PJAX binds to the newly rendered links')
  assert.match(results.innerHTML, /<div role="listitem"><a href="\/go\/"><b><mark>Go<\/mark> 第四章/)
  assert.doesNotMatch(results.innerHTML, /<a [^>]*role="listitem"|<x>/)
  assert.equal(highlighter(['c++', 'a', '&', 'mark'])('C++ & a <mark>'),
    '<mark>C++</mark> <mark>&amp;</mark> <mark>a</mark> &lt;<mark>mark</mark>&gt;')
  assert.equal(highlighter(['go', 'golang'])('GoLang'), '<mark>GoLang</mark>')
})

test('search arrows wrap from the edges and IME confirmation does not follow a result or close the dialog', async () => {
  const h = await boot()
  h.query('go')
  h.key(h.input, 'ArrowUp')
  assert.equal(h.links[2].selected, true)
  h.key(h.input, 'Enter', { isComposing: true })
  h.key(h.document, 'Escape', { isComposing: true })
  assert.equal(h.chosen(), undefined)
  assert.equal(h.dialog.hidden, false)
  h.key(h.input, 'ArrowDown')
  assert.equal(h.links[0].selected, true)
  h.key(h.input, 'Enter')
  assert.equal(h.chosen(), 0)
})

test('Tab and Shift+Tab stay in the search dialog and Escape restores the invoking control', async () => {
  const h = await boot()
  assert.equal(h.focus(), h.input)
  h.key(h.dialog, 'Tab', { shiftKey: true, target: h.input })
  assert.equal(h.focus(), h.close)
  h.query('go')
  h.key(h.dialog, 'Tab', { shiftKey: true, target: h.input })
  assert.equal(h.focus(), h.links[2])
  h.key(h.dialog, 'Tab', { target: h.links[2] })
  assert.equal(h.focus(), h.input)
  h.key(h.document, 'Escape')
  assert.equal(h.dialog.hidden, true)
  assert.equal(h.focus(), h.trigger)
})

test('keyboard navigation reaches the mobile links, cycles the private menu and restores focus', () => {
  const nav = js.slice(js.indexOf('  const closeMenus ='), js.indexOf('  const dialog ='))
  const handlers = {}
  const document = { addEventListener(type, fn) { handlers[type] = fn } }
  const classes = () => {
    const active = new Set()
    return { add: name => active.add(name), remove: name => active.delete(name), contains: name => active.has(name),
      toggle: (name, on) => on ? active.add(name) : active.delete(name) }
  }
  let focus
  const control = kind => ({
    closest(selector) { return selector === kind ? this : selector === '.nav-more' ? box : null },
    focus() { focus = this }, setAttribute(_, value) { this.expanded = value }
  })
  const root = { classList: classes() }, box = { classList: classes() }
  const toggle = control('.nav-toggle'), button = control('.nav-more__btn'), home = control('a')
  button.parentElement = box
  const links = [control('a'), control('a')]
  const context = {
    document, root,
    $: selector => selector === '.nav-toggle' ? toggle : selector === '.nav > a' ? home : selector === 'a' ? links[0] : button,
    $$: selector => selector === 'a' ? links : selector === '.nav-more.is-open' ? [box] : [toggle, button]
  }
  vm.runInNewContext(nav + '\nthis.closeMenus=closeMenus', context)
  handlers.click({ target: toggle, detail: 0 })
  assert.equal(focus, home)
  assert.equal(toggle.expanded, 'true')
  context.closeMenus(true)
  assert.equal(focus, toggle)
  assert.equal(toggle.expanded, 'false')
  handlers.click({ target: button, detail: 0 })
  assert.equal(focus, links[0])
  handlers.keydown({ target: focus, key: 'ArrowUp', preventDefault() {} })
  assert.equal(focus, links[1])
  handlers.keydown({ target: focus, key: 'ArrowDown', preventDefault() {} })
  assert.equal(focus, links[0])
  context.closeMenus(true)
  assert.equal(focus, button)
  assert.equal(button.expanded, 'false')
})
