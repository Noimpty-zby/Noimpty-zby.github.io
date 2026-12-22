import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import yaml from 'js-yaml'
import Renderer from '../../markdown-renderer.cjs'

const renderer = new Renderer({
  config: { ...yaml.load(readFileSync('_config.yml', 'utf8')), root: '/' },
  base_dir: process.cwd() + '/', source_dir: process.cwd() + '/source/', execFilterSync() {}
})

test('disabled task checkboxes are labelled by their own formatted text', () => {
  const html = renderer.render({ text: '- [x] **完成**\n- [ ] 检查 `Go`' })
  const labels = [...html.matchAll(/<label>(<input[^>]*>)(.*?)<\/label>/g)]
  assert.equal(labels.length, 2)
  for (const [, input] of labels) assert.match(input, /disabled="".*type="checkbox"/)
  assert.match(labels[0][2], /<strong>完成<\/strong>/)
  assert.match(labels[1][2], /<code>Go<\/code>/)
})

test('article headings do not skip levels and Markdown tables name each column', () => {
  const errors = []
  for (const file of readdirSync('source/_posts').filter(f => f.endsWith('.md'))) {
    const text = readFileSync('source/_posts/' + file, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '')
    // Inspect parsed blocks so headings and pipes in fenced examples are ignored.
    const tokens = renderer.parser.parse(text, {})
    let level = 1
    for (const [i, token] of tokens.entries()) {
      if (token.type === 'heading_open') {
        const next = Number(token.tag.slice(1))
        if (next > level + 1) errors.push(file + ' heading ' + tokens[i + 1].content)
        level = next
      }
      if (token.type === 'th_open' && !tokens[i + 1].content.trim()) errors.push(file + ' empty table header')
    }
  }
  assert.deepEqual(errors, [])
})
